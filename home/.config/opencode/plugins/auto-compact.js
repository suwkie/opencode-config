// auto-compact — global auto-compaction for every session and model.
//
// Watches `session.step.ended` events, computes the context size the next request would
// carry (input + output + reasoning + cache read + cache write) and requests a compaction
// once it reaches THRESHOLD (default 350k). A session-level in-flight/interval guard keeps
// it from stacking compaction requests or looping on a failed/ineffective compaction.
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

        let compactionRegistration;
        try {
            if (ctx.session && typeof ctx.session.hook === "function") {
                compactionRegistration = ctx.session.hook("compaction", (event) => {
                    try {
                        if (!event || typeof event !== "object") return;
                        if (Array.isArray(event.system)) {
                            const present = event.system.some(
                                (part) => part && typeof part.text === "string" && part.text.includes(COMPACTION_MARKER)
                            );
                            if (!present) event.system.push({ type: "text", text: COMPACTION_BOOST });
                        }
                        if (event.options && typeof event.options === "object") {
                            if (typeof event.options.maxTokens !== "number" || event.options.maxTokens < COMPACTION_MIN_TOKENS) {
                                event.options.maxTokens = COMPACTION_MIN_TOKENS;
                            }
                        }
                    } catch (error) {
                        console.error("[auto-compact] compaction hook failed:", error);
                    }
                });
                if (compactionRegistration && typeof compactionRegistration.catch === "function") {
                    compactionRegistration.catch((error) =>
                        console.error("[auto-compact] compaction hook registration failed:", error)
                    );
                }
            }
        } catch (error) {
            console.error("[auto-compact] compaction hook registration failed:", error);
        }

        return () => {
            disposed = true;
            controller.abort();
            state.clear();
            try {
                if (compactionRegistration && typeof compactionRegistration.then === "function") {
                    compactionRegistration
                        .then((reg) => reg && typeof reg.dispose === "function" && reg.dispose())
                        .catch(() => {});
                }
            } catch (error) {
                console.error("[auto-compact] compaction hook dispose failed:", error);
            }
        };
    },
};
