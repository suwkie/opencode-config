// auto-compact — global auto-compaction for every session and model.
//
// Watches `session.step.ended` events, computes the context size the next request would
// carry (input + output + reasoning + cache read + cache write) and requests a compaction
// once it reaches THRESHOLD (default 350k). A session-level in-flight/interval guard keeps
// it from stacking compaction requests or looping on a failed/ineffective compaction.
import { gunzipSync, gzipSync } from "node:zlib";

const DEFAULT_THRESHOLD = 350000;
const MIN_INTERVAL_MS = 20000;
const COMPACTION_MARKER = "<!-- compaction-boost -->";
const COMPACTION_MIN_TOKENS = 8000;
const COMPACTION_BOOST = `${COMPACTION_MARKER}
## Additional requirements for this checkpoint summary

Where these requirements conflict with a shorter default format, these requirements win. Never drop a fact to save space. The next turn resumes from this checkpoint alone.

Preserve, verbatim where short:
- The user's goal(s), definition of done, and explicit constraints or preferences in the user's own words.
- Active mode rules that would otherwise be lost (e.g. persistent mode: no questions to the user, permissions auto-approved, final completion sentinel PERSISTENT_DONE only as a standalone last line when truly done).
- Exact facts, never paraphrased: file paths, commands, URLs, identifiers, numbers, config keys, error strings.
- Command and test results with pass/fail counts and exact failure snippets.
- What is verified vs unverified.
- Decisions and why; rejected alternatives and dead ends, so the next turn does not repeat them.
- Current state: what changed per file; blockers and open errors; pending background work.
- Next steps in order; assumptions made; remaining user requests.
- Environment and tooling that matters: OS, paths, working directory, key plugins/agents/tools, gotchas found.

Format: dense Markdown, \`##\` headers and bullets. No filler, no politeness, no duplication of history. Length as long as needed for completeness, up to ~2500 words.`;

export default {
    id: "auto-compact",
    async setup(ctx) {
        const options = ctx.options && typeof ctx.options === "object" ? ctx.options : {};
        const optThreshold = Number(options.threshold);
        const threshold = Number.isFinite(optThreshold) && optThreshold > 0 ? optThreshold : DEFAULT_THRESHOLD;
        const controller = new AbortController();
        const state = new Map(); // sessionID -> { inFlight, lastAttemptAt, lastContext, compactions }
        let disposed = false;

        function stats(sid) {
            let st = state.get(sid);
            if (!st) {
                st = { inFlight: false, lastAttemptAt: 0, lastContext: 0, compactions: 0 };
                state.set(sid, st);
            }
            return st;
        }

        function contextSize(tokens) {
            if (!tokens) return 0;
            const cache = tokens.cache || {};
            return (
                (Number(tokens.input) || 0) +
                (Number(tokens.output) || 0) +
                (Number(tokens.reasoning) || 0) +
                (Number(cache.read) || 0) +
                (Number(cache.write) || 0)
            );
        }

        async function maybeCompact(sid, tokens) {
            if (disposed || !sid) return;
            const st = stats(sid);
            const size = contextSize(tokens);
            if (size > 0) st.lastContext = size;
            if (size < threshold) return;
            if (st.inFlight && Date.now() - st.lastAttemptAt < 90000) return;
            if (Date.now() - st.lastAttemptAt < MIN_INTERVAL_MS) return;
            st.inFlight = true;
            st.lastAttemptAt = Date.now();
            st.compactions += 1;
            try {
                await ctx.session.compact({ sessionID: sid, delivery: "steer" });
            } catch (error) {
                st.inFlight = false;
                console.error("[auto-compact] compact request failed:", error);
            }
        }

        try {
            (async () => {
                for await (const event of ctx.event.subscribe({ signal: controller.signal })) {
                    try {
                        const type = event && event.type;
                        const d = (event && (event.data || event.properties)) || {};
                        if (type === "session.step.ended") {
                            await maybeCompact(d.sessionID, d.tokens);
                        } else if (type === "session.compaction.started") {
                            const st = stats(d.sessionID);
                            st.inFlight = true;
                            st.lastAttemptAt = Date.now();
                        } else if (type === "session.compaction.ended") {
                            const st = stats(d.sessionID);
                            st.inFlight = false;
                            st.lastAttemptAt = Date.now();
                        } else if (type === "session.compaction.failed") {
                            const st = stats(d.sessionID);
                            st.inFlight = false;
                            st.lastAttemptAt = Date.now();
                            console.error("[auto-compact] compaction failed for", d.sessionID);
                        } else if (type === "session.deleted") {
                            if (d.sessionID) state.delete(d.sessionID);
                        }
                    } catch (error) {
                        console.error("[auto-compact] event error:", error);
                    }
                }
            })().catch(() => {});
        } catch (error) {
            console.error("[auto-compact] subscribe failed:", error);
        }

        // The compaction prompt lives in the last user message of the compaction request; a
        // system-part addition is ignored there (verified 2026-12-29). So the boost text is
        // appended to that message in the http.request hook instead.
        function lastUserTextSlot(list) {
            if (!Array.isArray(list)) return null;
            for (let i = list.length - 1; i >= 0; i--) {
                const item = list[i];
                if (!item || typeof item !== "object" || item.role !== "user") continue;
                for (const key of ["content", "parts"]) {
                    const value = item[key];
                    if (typeof value === "string") {
                        return {
                            get: () => value,
                            set: (text) => {
                                item[key] = text;
                            },
                        };
                    }
                    if (Array.isArray(value)) {
                        for (let k = value.length - 1; k >= 0; k--) {
                            const part = value[k];
                            if (part && typeof part.text === "string") {
                                return {
                                    get: () => part.text,
                                    set: (text) => {
                                        part.text = text;
                                    },
                                };
                            }
                        }
                    }
                }
            }
            return null;
        }

        async function boostCompactionRequest(event) {
            const request = event && event.request;
            if (!request || typeof request.clone !== "function") return;
            let bytes = Buffer.from(await request.clone().arrayBuffer());
            const encoding = (request.headers.get("content-encoding") || "").toLowerCase();
            if (encoding && !encoding.includes("gzip")) return; // unknown encoding: leave the request untouched
            const gzipped = encoding.includes("gzip");
            if (gzipped) bytes = gunzipSync(bytes);
            const body = JSON.parse(bytes.toString("utf8"));
            const slot = lastUserTextSlot(body.input || body.messages || body.contents);
            if (!slot) return;
            const text = slot.get();
            if (text.includes(COMPACTION_MARKER)) return;
            slot.set(text + "\n\n" + COMPACTION_BOOST);
            let out = Buffer.from(JSON.stringify(body), "utf8");
            const headers = new Headers(request.headers);
            headers.delete("content-length");
            if (gzipped) {
                out = gzipSync(out);
                headers.set("content-encoding", "gzip");
            }
            headers.set("content-length", String(out.length));
            event.request = new Request(request.url, {
                method: request.method,
                headers,
                body: out,
                signal: request.signal || undefined,
            });
        }

        const registrations = [];
        try {
            if (ctx.session && typeof ctx.session.hook === "function") {
                registrations.push(
                    ctx.session.hook("compaction", (event) => {
                        try {
                            if (!event || typeof event !== "object") return;
                            if (event.options && typeof event.options === "object") {
                                if (
                                    typeof event.options.maxTokens !== "number" ||
                                    event.options.maxTokens < COMPACTION_MIN_TOKENS
                                ) {
                                    event.options.maxTokens = COMPACTION_MIN_TOKENS;
                                }
                            }
                        } catch (error) {
                            console.error("[auto-compact] compaction hook failed:", error);
                        }
                    })
                );
                registrations.push(
                    ctx.session.hook("http.request", async (event) => {
                        try {
                            if (!event || event.kind !== "compaction") return;
                            await boostCompactionRequest(event);
                        } catch (error) {
                            console.error("[auto-compact] compaction request boost failed:", error);
                        }
                    })
                );
            }
        } catch (error) {
            console.error("[auto-compact] compaction hook registration failed:", error);
        }

        return () => {
            disposed = true;
            controller.abort();
            state.clear();
            for (const registration of registrations) {
                try {
                    if (registration && typeof registration.then === "function") {
                        registration
                            .then((reg) => reg && typeof reg.dispose === "function" && reg.dispose())
                            .catch(() => {});
                    }
                } catch (error) {
                    console.error("[auto-compact] compaction hook dispose failed:", error);
                }
            }
        };
    },
};
