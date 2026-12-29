// persistent — a "Persistent" reasoning-effort variant that behaves like Codex's persistent mode.
//
// 1. model.transform: add a "persistent" variant to every model (copying max/xhigh/high, else default).
// 2. session "context": while the session runs persistent mode, inject persistent instructions with a
//    cache-stable 12h deadline (short subagent block for child sessions), and strip question/ask tools.
// 3. session "experimental.idle": when a persistent root session ends a turn without the standalone
//    PERSISTENT_DONE sentinel, queue a synthetic "keep going" nudge (with stall/loop guards).
// 4. permission "evaluate": auto-approve asks and deny question tools in persistent sessions.
// 5. Events + session "retry" hook: retry transient provider failures (rate limits, websocket/transport
//    errors) with backoff so persistent runs never stop on them.
// 6. Event stream: soft step guard for subagent sessions (one scope reminder after subagentStepWarn steps).
// 7. Idle nudge also stops when repeated nudges leave the workspace unchanged (wsStallNudges).
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { statSync } from "node:fs";
import { join } from "node:path";

const SENTINEL = "PERSISTENT_DONE";
const NUDGE_DESC = "Persistent mode: continue";
const RETRY_DESC = "Persistent mode: retry after transient error";
const H12 = 12 * 60 * 60 * 1000;
const DEFAULT_MAX_NUDGES = 25;
const MAX_NUDGES_CAP = 500;
const DEFAULT_MAX_RETRY_ATTEMPTS = 200;
const MAX_RETRY_ATTEMPTS_CAP = 10000;
const DEFAULT_RETRY_BASE_MS = 2000;
const MIN_RETRY_BASE_MS = 50;
const MAX_RETRY_BASE_MS = 600000;
const MAX_BACKOFF_MS = 120000;
const MAX_RETRY_AFTER_MS = 600000;
const BUSY_RETRY_DELAY_MS = 5000;
const RETRY_HOOK_MAX_ATTEMPTS = 8;
const RETRY_HOOK_MAX_DELAY_MS = 30000;
const MAX_STALL_NUDGES = 2;
const DEFAULT_WS_STALL_NUDGES = 3;
const CACHE_MS = 1000;
const DEFAULT_SUBAGENT_STEP_WARN = 45;
const SUBAGENT_GUARD_DESC = "Subagent scope guard";
const SUBAGENT_GUARD_TEXT = "[persistent] Scope guard: you have used many steps. Wrap up now: stop exploring, return your findings and blockers (what you did, what you found, what is still unknown), and give a concise final result.";

const INSTRUCTIONS = `## Persistent mode

You are in persistent mode for this session until a later developer message disables it (for example a variant switch away from Persistent). Work autonomously toward the user's goal, not just the immediate reply.

## Autonomy and no questions

Never ask the user anything: no clarification questions, no confirmations, no approval requests, no "should I...?" prompts. Never call the question or ask_ui tools; they are removed in this mode. Do not end a turn waiting for an answer. When something is ambiguous, choose the most reasonable option, state the assumption in one short line, and continue. Permissions are auto-approved: call the tool you need directly and never ask the user to run, approve, or confirm anything. If something external blocks you (missing credential, unavailable service, safety block), try alternatives and keep doing all unblocked useful work instead of asking.

## Reasoning and context hygiene

Use maximum reasoning effort (the persistent variant already sets it). Think through alternatives, edge cases, and verification before acting; do not stall on analysis: act, test, verify, iterate.

Keep context lean: prefer targeted reads and greps over dumping whole files or verbose logs, avoid repeating searches, and keep tool output small. Context may auto-compact at roughly 350k tokens. After a compaction, continue seamlessly: do not ask the user anything and do not repeat finished work.

## Subagents

Use subagents freely when they help: parallel exploration, independent implementation lanes, review, debugging, research, verification. Give each a complete prompt with paths and constraints. Subagent permissions are auto-approved. Use their results directly and keep working.

## Persistence and follow-through

Take end-to-end ownership of the user's goal. If the user gives a concrete deliverable or success criterion, keep working until it is achieved and verified. Treat a first satisfactory result as a starting point: look for weaknesses, challenge assumptions, and pursue substantial improvements. Partial progress, diminishing returns, or difficulty is not a reason to stop. Keep running operations to completion and investigate failures. Treat new user requests as additive unless the user changes direction. Before ending a turn, ask what you would do next if the user replied "keep going"; do the most promising scoped step now. Avoid unnecessary or unrelated changes just to fill time.

## Verification and communication

Verify with real commands and report their actual results; never claim an unverified outcome. Share substantive findings and milestones in brief assistant text as you work, and answer the user's questions promptly unless they change the goal. Only give a final answer when all active goals are done and verified; waiting still counts as useful continuation. Do not sleep unless waiting on an external event with no other useful work. If the user asks you to monitor something, keep the turn open and sleep between checks until the goal or stop condition is met. Never create automations in persistent mode.

## Completion protocol

OpenCode stops a session whose reply has no tool call. This plugin auto-continues you whenever a turn ends without the sentinel, so do not stop just because the original request is fulfilled. End with a line containing exactly PERSISTENT_DONE and nothing else (plain text, alone on its own line) only when you reach a genuine dead end: no meaningful in-scope improvement, feature, fix, test, polish, or verification remains, or you are blocked by something outside your control that no alternative can work around. Before ending a turn, make one honest pass: if you can name one concrete useful next step, do it now and reassess. Never write PERSISTENT_DONE anywhere else (prose, code, quotes, examples, or subagent output). Never ask the user what to do next, and never emit the sentinel while useful scoped work remains.

## Time budget

The task deadline is informational: do not rush, lower quality, or stop prematurely because it approaches. It refreshes every 12 hours, so you may work beyond it as long as the task requires. Use the available time fully, but do not make changes with no meaningful improvement.`;

const SUBAGENT_INSTRUCTIONS = `## Persistent mode (subagent)

You are a subagent of a persistent session; permissions are auto-approved. Work autonomously and efficiently: never ask the user anything, never call question or ask_ui tools (they are removed), choose sensible defaults and state assumptions in one line, and keep tool output small. Do not create automations.
Stay in scope: work only within the files and directories named or clearly implied by the task; do not inspect binaries (/usr/bin, AppImage), node_modules, or .d.ts type files unless the task explicitly requires it. Prefer targeted reads (offset/limit, grep) over dumping whole files or large outputs. If blocked, or the task is still unclear after roughly 25 tool calls, stop exploring and return what you did, what you found, and what is still unknown. Report findings and blockers concisely; no exploration detours. Return a concise final result: what you did, what you verified, and any risks or unverified items.`;

const NUDGE = `[persistent] Continue working autonomously toward the user's goal. Do not ask the user anything: no questions, confirmations, or approval requests; never call question or ask_ui tools (they are removed in persistent mode); tool and subagent permissions are auto-approved. Choose sensible defaults yourself, use maximum reasoning effort, and use subagents freely whenever helpful. Keep improving, adding meaningful features, fixes, tests, polish, and verifying until you reach a genuine dead end with no concrete useful next step left. Only then end your final message with PERSISTENT_DONE on its own line (plain text, nothing else on that line; never mention it earlier); otherwise keep working now.`;

const NUDGE_ESCALATED = `[persistent] Your previous reply repeated the same answer and made no progress. Do not repeat it. Do not ask the user anything: no questions, confirmations, or approval requests; never call question or ask_ui tools; permissions are auto-approved; choose sensible defaults and use maximum reasoning effort. Take a concrete next step now: inspect real files or state, implement, run verification, or fix what is failing. Only when you reach a genuine dead end with no useful scoped step left, end your final message with PERSISTENT_DONE on its own line; otherwise keep working.`;

const RETRYABLE_TYPES = new Set(["provider.rate-limit", "provider.transport", "provider.internal", "empty-response"]);
const NEVER_RETRY_TYPES = new Set(["aborted", "provider.quota", "provider.unknown"]);
const RETRYABLE_STATUSES = new Set([429, 500, 502, 503, 504, 529]);
const NEVER_RETRY_STATUSES = new Set([400, 401, 402, 403]);
const RETRYABLE_MESSAGE_RE = /rate.?limit|too many requests|\b429\b|websocket|timed? ?out|timeout|econnreset|connection (lost|closed|reset)|closed with code 10\d\d|upstream|server_error|overloaded|empty response|fetch failed|temporarily unavailable/i;

const deepCopy = (value) => JSON.parse(JSON.stringify(value));
const now = () => Date.now();

function deadlineFor(ts) {
    // Snap to the next UTC 12-hour boundary at least 24h away: stable inside a 12h window,
    // so the system prompt prefix (and provider prefix cache) survives across requests.
    return new Date(Math.ceil((ts + 24 * 60 * 60 * 1000) / H12) * H12).toISOString();
}

function isQuestionName(name) {
    const k = String(name || "").toLowerCase();
    return k === "question" || k === "ask" || k === "ask_ui" || k === "askuserquestion" || k === "clarify" || k.startsWith("ask_") || k.startsWith("clarify_");
}

function assistantText(m) {
    const parts = Array.isArray(m && m.content) ? m.content : [];
    const out = [];
    for (const p of parts) {
        if (p && p.type === "text" && typeof p.text === "string") out.push(p.text);
    }
    return out.join("\n");
}

function hasFinalSentinel(text) {
    if (!text) return false;
    const lines = String(text).replace(/\r/g, "").trimEnd().split("\n");
    let i = lines.length - 1;
    while (i >= 0 && !lines[i].trim()) i--;
    if (i < 0) return false;
    let last = lines[i].trim();
    let prev;
    do {
        prev = last;
        last = last
            .replace(/^[*_`.\s]+/, "")
            .replace(/[*_`.\s]+$/, "");
    } while (last !== prev);
    return last.toUpperCase() === SENTINEL;
}

function fingerprint(text) {
    const s = String(text || "");
    let h = 5381;
    for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
    return s.length + ":" + h.toString(36);
}

function findLast(arr, pred) {
    for (let i = arr.length - 1; i >= 0; i--) {
        if (pred(arr[i])) return arr[i];
    }
    return null;
}

function clampInt(value, def, lo, hi) {
    const n = Number(value);
    if (!Number.isFinite(n)) return def;
    return Math.min(hi, Math.max(lo, Math.floor(n)));
}

function workspaceFingerprint(dir) {
    if (!dir) return null;
    try {
        const git = (args) =>
            execFileSync("git", ["-C", dir, ...args], {
                timeout: 1500,
                encoding: "utf8",
                stdio: ["ignore", "pipe", "ignore"],
            });
        const head = git(["rev-parse", "HEAD"]).trim();
        const names = git(["ls-files", "-m", "-o", "--exclude-standard"])
            .split("\n")
            .map((x) => x.trim())
            .filter(Boolean)
            .slice(0, 200);
        const parts = [head];
        for (const rel of names) {
            try {
                const st = statSync(join(dir, rel));
                parts.push(`${rel}:${st.size}:${Math.round(st.mtimeMs)}`);
            } catch (_) {}
        }
        parts.push(git(["status", "--porcelain=v1"]).trim());
        return createHash("sha1").update(parts.join("\n")).digest("hex").slice(0, 16);
    } catch (_) {
        return null;
    }
}

function isRetryableError(error) {
    if (!error || typeof error !== "object") return false;
    const type = String(error.type || "").toLowerCase();
    if (type && (NEVER_RETRY_TYPES.has(type) || type.includes("invalid-request"))) return false;
    const status = typeof error.status === "number" && Number.isFinite(error.status) ? error.status : null;
    if (status !== null && NEVER_RETRY_STATUSES.has(status)) return false;
    if (status !== null && status >= 400 && status < 500 && status !== 408 && status !== 429) return false;
    if (RETRYABLE_TYPES.has(type)) return true;
    if (status !== null && RETRYABLE_STATUSES.has(status)) return true;
    const msg = typeof error.message === "string" ? error.message : "";
    return msg ? RETRYABLE_MESSAGE_RE.test(msg) : false;
}

function isBusy(session) {
    const t = session && session.time;
    if (!t || typeof t.busy !== "number") return false;
    return !(typeof t.idle === "number" && t.idle >= t.busy);
}

const SKIP_TYPES = new Set([
    "idle",
    "system",
    "model-switched",
    "agent-switched",
    "location-switched",
    "shell",
    "skill",
    "compaction",
]);

const EVENT_TYPES = [
    "session.model.selected",
    "session.created",
    "session.deleted",
    "session.step.ended",
    "session.execution.failed",
    "session.execution.interrupted",
    "session.execution.succeeded",
];

export default {
    id: "persistent",
    async setup(ctx) {
        const options = ctx.options && typeof ctx.options === "object" ? ctx.options : {};
        const maxNudges = clampInt(options.maxNudges, DEFAULT_MAX_NUDGES, 1, MAX_NUDGES_CAP);
        const maxRetryAttempts = clampInt(options.maxRetryAttempts, DEFAULT_MAX_RETRY_ATTEMPTS, 1, MAX_RETRY_ATTEMPTS_CAP);
        const retryBaseMs = clampInt(options.retryBaseMs, DEFAULT_RETRY_BASE_MS, MIN_RETRY_BASE_MS, MAX_RETRY_BASE_MS);
        const subagentStepWarn = clampInt(options.subagentStepWarn, DEFAULT_SUBAGENT_STEP_WARN, 0, 10000);
        const wsStallNudges = clampInt(options.wsStallNudges, DEFAULT_WS_STALL_NUDGES, 0, 100);
        const debug = options.debug === true;

        const controller = new AbortController();
        let disposed = false;
        const registrations = [];
        const cache = new Map(); // sessionID -> { on, at }
        const nudgeState = new Map(); // sessionID -> { count, lastNudgeAt, lastHash, lastUserID, stall, capped, inflight }
        const retryAttempts = new Map(); // sessionID -> consecutive retry count
        const retryTimers = new Map(); // sessionID -> { timer, attempt, error }
        const retryGeneration = new Map(); // sessionID -> bumped on cancel so an in-flight fireRetry bails out
        const childSessions = new Map(); // sessionID -> { steps, warned } for subagent sessions
        const nonChildSessions = new Set(); // sessionID known not to have a parentID

        function log(...args) {
            if (debug) console.error("[persistent]", ...args);
        }

        function setCache(sid, on) {
            if (sid) cache.set(sid, { on: !!on, at: now() });
        }

        async function sessionIsPersistent(sessionID, depth = 5) {
            if (!sessionID || depth < 0) return false;
            const hit = cache.get(sessionID);
            if (hit && now() - hit.at < CACHE_MS) return hit.on;
            let on = false;
            try {
                const s = await ctx.session.get({ sessionID });
                if (s) {
                    if (s.model && s.model.variant === "persistent") on = true;
                    else if (s.parentID) on = await sessionIsPersistent(s.parentID, depth - 1);
                }
            } catch (_) {
                if (hit) on = hit.on;
            }
            setCache(sessionID, on);
            return on;
        }

        function cancelRetry(sid, resetAttempts) {
            if (!sid) return;
            retryGeneration.set(sid, (retryGeneration.get(sid) || 0) + 1);
            const entry = retryTimers.get(sid);
            if (entry) {
                clearTimeout(entry.timer);
                retryTimers.delete(sid);
            }
            if (resetAttempts) retryAttempts.delete(sid);
        }

        function retryNudge(error) {
            const desc = [error && error.type, error && error.message]
                .filter((x) => typeof x === "string" && x)
                .join(": ")
                .slice(0, 300);
            return `[persistent] The previous request failed with a transient error (${desc || "unknown"}). Continue autonomously from where you stopped without repeating completed work. The persistent rules still apply: no questions or confirmation requests; permissions are auto-approved; end with PERSISTENT_DONE on its own line only when the work is truly finished.`;
        }

        function scheduleRetry(sessionID, error) {
            if (disposed || !sessionID || !isRetryableError(error)) return;
            if (retryTimers.has(sessionID)) return; // one pending retry per session; a duplicate failure must not burn an attempt
            const attempt = (retryAttempts.get(sessionID) || 0) + 1;
            if (attempt > maxRetryAttempts) {
                console.error(`[persistent] retry cap (${maxRetryAttempts}) reached for ${sessionID}; giving up`);
                return;
            }
            retryAttempts.set(sessionID, attempt);
            const base = Math.min(retryBaseMs * 2 ** (attempt - 1), MAX_BACKOFF_MS);
            let delay = base + Math.floor(Math.random() * 501);
            if (typeof error.retryAfterMs === "number" && Number.isFinite(error.retryAfterMs) && error.retryAfterMs > delay) {
                delay = Math.min(error.retryAfterMs, MAX_RETRY_AFTER_MS);
            }
            const gen = retryGeneration.get(sessionID) || 0;
            const timer = setTimeout(() => {
                void fireRetry(sessionID, attempt, gen);
            }, delay);
            retryTimers.set(sessionID, { timer, attempt, error });
            log("retry scheduled", sessionID, "attempt", attempt, "delay", delay);
        }

        async function fireRetry(sessionID, attempt, gen) {
            const entry = retryTimers.get(sessionID);
            if (!entry || entry.attempt !== attempt) return;
            retryTimers.delete(sessionID);
            const error = entry.error || null;
            try {
                const s = await ctx.session.get({ sessionID });
                if (disposed) return;
                // Cancelled (success/step/interrupt/new selection) or superseded while fetching.
                if ((retryGeneration.get(sessionID) || 0) !== gen) return;
                if (retryTimers.has(sessionID)) return;
                if (!s || s.parentID) return;
                if (!s.model || s.model.variant !== "persistent") {
                    cancelRetry(sessionID, true);
                    return;
                }
                if (isBusy(s)) {
                    log("retry skip: session busy", sessionID);
                    const timer = setTimeout(() => {
                        void fireRetry(sessionID, attempt, gen);
                    }, BUSY_RETRY_DELAY_MS);
                    retryTimers.set(sessionID, { timer, attempt, error });
                    return;
                }
                setCache(sessionID, true);
                await ctx.session.synthetic({
                    sessionID,
                    text: retryNudge(error),
                    description: RETRY_DESC,
                    delivery: "queue",
                });
                log("retry nudged", sessionID, "attempt", attempt);
            } catch (e) {
                console.error("[persistent] retry nudge failed:", e);
            }
        }

        async function handleExecutionFailed(d) {
            const sid = d && d.sessionID;
            if (!sid) return;
            const s = await ctx.session.get({ sessionID: sid });
            if (!s || s.parentID) return; // subagents are resumed by their parent
            if (!s.model || s.model.variant !== "persistent") return;
            setCache(sid, true);
            const error = d.error;
            if (!isRetryableError(error)) {
                log("failed: not retryable", sid, error && error.type, error && error.message);
                return;
            }
            scheduleRetry(sid, error);
        }

        async function childEntryFor(sid) {
            let entry = childSessions.get(sid);
            if (entry) return entry;
            if (nonChildSessions.has(sid)) return null;
            try {
                const s = await ctx.session.get({ sessionID: sid });
                if (s && s.parentID) {
                    entry = { steps: 0, warned: false };
                    childSessions.set(sid, entry);
                    return entry;
                }
            } catch (_) {}
            nonChildSessions.add(sid);
            return null;
        }

        async function handleSubagentStep(sid) {
            if (!subagentStepWarn) return;
            const entry = await childEntryFor(sid);
            if (!entry) return;
            entry.steps += 1;
            if (entry.warned || entry.steps < subagentStepWarn) return;
            entry.warned = true;
            if (disposed) return;
            let s = null;
            try {
                s = await ctx.session.get({ sessionID: sid });
            } catch (_) {}
            if (s && s.agent === "implementer") {
                log("subagent scope guard skipped: implementer", sid, "steps", entry.steps, "agent", s.agent);
                return;
            }
            if (!(await sessionIsPersistent(sid))) {
                log("subagent scope guard skipped: non-persistent", sid);
                return;
            }
            try {
                await ctx.session.synthetic({
                    sessionID: sid,
                    text: SUBAGENT_GUARD_TEXT,
                    description: SUBAGENT_GUARD_DESC,
                    delivery: "queue",
                });
                log("subagent scope guard sent", sid, "steps", entry.steps, "text", SUBAGENT_GUARD_DESC, "agent", s && s.agent);
            } catch (error) {
                console.error("[persistent] subagent scope guard failed:", error);
            }
        }

        // Event stream: cache invalidation, child seeding, retry lifecycle.
        try {
            const stream = ctx.event.subscribe({ types: EVENT_TYPES, signal: controller.signal });
            (async () => {
                for await (const event of stream) {
                    try {
                        const type = event && event.type;
                        const d = (event && (event.data || event.properties)) || {};
                        if (type === "session.model.selected") {
                            const sid = d.sessionID;
                            if (sid) {
                                const variant = d.model && d.model.variant;
                                if (variant === "persistent") {
                                    setCache(sid, true);
                                } else {
                                    // A child session inherits persistence from its parent, so a
                                    // model change there must not mark it non-persistent.
                                    let isChild = false;
                                    try {
                                        const s = await ctx.session.get({ sessionID: sid });
                                        isChild = !!(s && s.parentID);
                                    } catch (_) {}
                                    if (isChild) {
                                        cache.delete(sid);
                                    } else {
                                        setCache(sid, false);
                                        cancelRetry(sid, true);
                                        nudgeState.delete(sid);
                                    }
                                }
                            }
                        } else if (type === "session.created") {
                            const sid = d.sessionID || (d.session && d.session.id) || d.id;
                            const pid = d.parentID || (d.session && d.session.parentID);
                            if (sid && pid) {
                                if (!childSessions.has(sid)) childSessions.set(sid, { steps: 0, warned: false });
                                nonChildSessions.delete(sid);
                                const parentOn = await sessionIsPersistent(pid);
                                setCache(sid, parentOn);
                            }
                        } else if (type === "session.deleted") {
                            const sid = d.sessionID || (d.session && d.session.id);
                            if (sid) {
                                cache.delete(sid);
                                nudgeState.delete(sid);
                                cancelRetry(sid, true);
                                retryGeneration.delete(sid);
                                childSessions.delete(sid);
                                nonChildSessions.delete(sid);
                            }
                        } else if (type === "session.step.ended") {
                            const sid = d.sessionID;
                            if (sid) {
                                cancelRetry(sid, true);
                                await handleSubagentStep(sid);
                            }
                        } else if (type === "session.execution.succeeded") {
                            const sid = d.sessionID;
                            if (sid) {
                                cancelRetry(sid, true);
                            }
                        } else if (type === "session.execution.interrupted") {
                            const sid = d.sessionID;
                            if (sid) {
                                cancelRetry(sid, true);
                                nudgeState.delete(sid);
                            }
                        } else if (type === "session.execution.failed") {
                            await handleExecutionFailed(d);
                        }
                    } catch (_) {}
                }
            })().catch((error) => {
                if (!controller.signal.aborted) console.error("[persistent] event stream failed:", error);
            });
        } catch (error) {
            console.error("[persistent] event subscription failed:", error);
        }

        registrations.push(await ctx.session.hook("retry", async (event) => {
            try {
                if (!event || !isRetryableError(event.error)) return;
                const attempt = Number(event.attempt);
                if (!Number.isFinite(attempt) || attempt > RETRY_HOOK_MAX_ATTEMPTS) return;
                const sid = event.sessionID;
                const modelPersistent = !!(event.model && event.model.variant === "persistent");
                const on = modelPersistent || (await sessionIsPersistent(sid));
                if (!on) return;
                const a = Math.max(1, Math.floor(attempt));
                const retryAfter = event.error.retryAfterMs;
                let delay = typeof retryAfter === "number" && Number.isFinite(retryAfter) && retryAfter > 0
                    ? retryAfter
                    : 500 * 2 ** (a - 1);
                delay = Math.min(delay, RETRY_HOOK_MAX_DELAY_MS) + Math.floor(Math.random() * 501);
                event.decision = { retry: true, delay };
            } catch (e) {
                log("retry hook failed", e);
            }
        }));

        registrations.push(await ctx.permission.hook("evaluate", async (event) => {
            try {
                if (!event || event.effect === "deny") return;
                const on = await sessionIsPersistent(event.sessionID);
                if (!on) return;
                const action = String(event.action || "");
                if (isQuestionName(action)) {
                    event.effect = "deny";
                    event.message = "Questions are disabled in persistent mode. Decide the most reasonable default yourself and continue autonomously.";
                    return;
                }
                if (event.effect === "ask") {
                    event.effect = "allow";
                    event.message = "Auto-approved in persistent mode.";
                }
            } catch (error) {
                console.error("[persistent] permission hook failed:", error);
            }
        }));

        registrations.push(await ctx.model.transform((editor) => {
            try {
                const targets = [];
                for (const m of editor.list()) {
                    const variants = Array.isArray(m.variants) ? m.variants : [];
                    if (variants.some((v) => v && v.id === "persistent")) continue;
                    if (!m.providerID || !m.id) continue;
                    targets.push([m.providerID, m.id]);
                }
                const prefer = ["max", "xhigh", "high"];
                for (const [providerID, modelID] of targets) {
                    editor.update(providerID, modelID, (model) => {
                        const variants = Array.isArray(model.variants) ? model.variants : [];
                        if (variants.some((v) => v && v.id === "persistent")) return;
                        let base = null;
                        for (const id of prefer) {
                            base = variants.find((v) => v && v.id === id);
                            if (base) break;
                        }
                        if (!base && variants.length) base = variants[0];
                        const copy = base ? deepCopy(base) : {};
                        copy.id = "persistent";
                        model.variants = [...variants, copy];
                    });
                }
            } catch (error) {
                console.error("[persistent] model transform failed:", error);
            }
        }));

        registrations.push(await ctx.session.hook("context", async (input) => {
            try {
                const sid = input && input.sessionID;
                const reqVariant = input && input.model && input.model.variant;
                let on = reqVariant === "persistent";
                if (on) setCache(sid, true);
                else on = await sessionIsPersistent(sid);
                if (!on) return;

                let session = null;
                try {
                    session = sid ? await ctx.session.get({ sessionID: sid }) : null;
                } catch (_) {}
                const isSubagent = !!(session && session.parentID);

                const system = input.system;
                const hasMarker = Array.isArray(system) && system.some((p) => p && typeof p.text === "string" && p.text.includes("## Persistent mode"));
                if (Array.isArray(system) && !hasMarker) {
                    if (isSubagent) {
                        system.push({ type: "text", text: SUBAGENT_INSTRUCTIONS });
                    } else {
                        const deadline = deadlineFor(now());
                        const text = `${INSTRUCTIONS}\n\nThe task deadline is ${deadline} (a UTC 12-hour boundary; it refreshes every 12 hours).`;
                        system.push({ type: "text", text });
                    }
                }

                if (input.tools && typeof input.tools === "object") {
                    for (const name of Object.keys(input.tools)) {
                        if (isQuestionName(name)) delete input.tools[name];
                    }
                }
                log("context on", sid, isSubagent ? "subagent" : "root", "variant", reqVariant || "(inherit)");
            } catch (error) {
                console.error("[persistent] context hook failed:", error);
            }
        }));

        registrations.push(await ctx.session.hook("experimental.idle", async (input) => {
            try {
                const sid = input && input.sessionID;
                if (!sid) return;
                if (Array.isArray(input.background) && input.background.length) return;

                const s = await ctx.session.get({ sessionID: sid });
                if (!s) return;
                if (s.parentID) return; // subagent sessions are driven by their parent
                if (!s.model || s.model.variant !== "persistent") return;
                setCache(sid, true);

                const raw = await ctx.session.context({ sessionID: sid });
                const msgs = Array.isArray(raw) ? raw : [];

                // Last meaningful message must be the assistant's final answer (not a pending
                // user/synthetic input), and no metadata-only record after it matters.
                let last = null;
                for (let i = msgs.length - 1; i >= 0; i--) {
                    const m = msgs[i];
                    if (!m || !m.type) continue;
                    if (SKIP_TYPES.has(m.type)) continue;
                    last = m;
                    break;
                }
                if (!last || last.type !== "assistant") {
                    log("idle skip: last is", last && last.type, sid);
                    return;
                }
                if (last.error) {
                    if (isRetryableError(last.error)) scheduleRetry(sid, last.error);
                    return;
                }
                if (last.finish && last.finish !== "stop") {
                    log("idle skip: finish", last.finish, sid);
                    return;
                }

                const text = assistantText(last);
                if (hasFinalSentinel(text)) {
                    nudgeState.delete(sid);
                    log("idle: sentinel, done", sid);
                    return;
                }

                let st = nudgeState.get(sid);
                if (!st) {
                    st = {
                        count: 0,
                        lastNudgeAt: 0,
                        lastHash: "",
                        lastUserID: null,
                        stall: 0,
                        capped: false,
                        inflight: false,
                        wsHash: null,
                        wsStall: 0,
                    };
                    nudgeState.set(sid, st);
                }
                if (st.inflight) {
                    log("idle skip: nudge in flight", sid);
                    return;
                }

                // A fresh real user message resets the consecutive auto-continue budget.
                const lastUser = findLast(msgs, (m) => m && m.type === "user");
                let userKey = null;
                if (lastUser) {
                    if (typeof lastUser.id === "string" && lastUser.id) userKey = "id:" + lastUser.id;
                    else if (lastUser.time && typeof lastUser.time.created === "number") userKey = "t:" + lastUser.time.created;
                }
                if (userKey && userKey !== st.lastUserID) {
                    st.lastUserID = userKey;
                    st.count = 0;
                    st.lastNudgeAt = 0;
                    st.lastHash = "";
                    st.stall = 0;
                    st.capped = false;
                    st.wsHash = null;
                    st.wsStall = 0;
                }

                const fp = fingerprint(text);
                if (fp !== st.lastHash) {
                    st.stall = 0;
                } else if (st.stall >= MAX_STALL_NUDGES) {
                    log("idle skip: stalled on the same answer", sid);
                    return;
                }
                if (st.count >= maxNudges) {
                    if (!st.capped) {
                        st.capped = true;
                        console.error(`[persistent] auto-continue cap (${maxNudges}) reached for ${sid}; waiting for the user`);
                    }
                    return;
                }

                const ws = wsStallNudges ? workspaceFingerprint(s.directory) : null;
                const wsSame = ws !== null && st.wsHash === ws;
                const nextWsStall = wsSame ? st.wsStall + 1 : 0;
                if (ws !== null && nextWsStall >= wsStallNudges) {
                    log("idle skip: no workspace progress", sid);
                    return;
                }

                const prev = {
                    count: st.count,
                    lastNudgeAt: st.lastNudgeAt,
                    lastHash: st.lastHash,
                    stall: st.stall,
                    wsHash: st.wsHash,
                    wsStall: st.wsStall,
                };
                const stale = st.lastHash === fp && st.stall > 0;
                st.count += 1;
                st.lastNudgeAt = now();
                st.lastHash = fp;
                st.stall += 1;
                st.wsHash = ws;
                st.wsStall = nextWsStall;
                st.inflight = true;
                try {
                    await ctx.session.synthetic({
                        sessionID: sid,
                        text: stale ? NUDGE_ESCALATED : NUDGE,
                        description: NUDGE_DESC,
                        delivery: "queue",
                    });
                } catch (error) {
                    st.count = prev.count;
                    st.lastNudgeAt = prev.lastNudgeAt;
                    st.lastHash = prev.lastHash;
                    st.stall = prev.stall;
                    st.wsHash = prev.wsHash;
                    st.wsStall = prev.wsStall;
                    throw error;
                } finally {
                    st.inflight = false;
                }
                log("idle: nudged", sid, "count", st.count, "stall", st.stall);
            } catch (error) {
                console.error("[persistent] idle hook failed:", error);
            }
        }));

        return async () => {
            disposed = true;
            controller.abort();
            for (const entry of retryTimers.values()) clearTimeout(entry.timer);
            retryTimers.clear();
            retryAttempts.clear();
            retryGeneration.clear();
            cache.clear();
            nudgeState.clear();
            childSessions.clear();
            nonChildSessions.clear();
            for (const registration of registrations) {
                try {
                    if (registration && typeof registration.dispose === "function") await registration.dispose();
                } catch (_) {}
            }
        };
    },
};
