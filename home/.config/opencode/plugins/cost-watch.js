// cost-watch — server-side cost/cache watchdog writing ~/.local/share/opencode/spend-watch.json.
// Schema + price table + anomaly rules: /tmp/opencode/spend-watch-contract.md.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

const DEFAULT_JSON_PATH = "/home/suwkie/.local/share/opencode/spend-watch.json";
const DEFAULT_SERVICE_PATH = "/home/suwkie/.local/state/opencode/service.json";
const DEFAULT_CAPS = { rolling: 20, weekly: 40, monthly: 100 };
const DEFAULT_MIN_CONTEXT_TOKENS = 20000;
const DEFAULT_MIN_CACHE_SHARE = 0.5;
const DEFAULT_MAX_STEP_COST = 0.02;
const DEFAULT_LIMITS_REFRESH_MS = 120000;
const LIMITS_TIMEOUT_MS = 8000;
const WRITE_THROTTLE_MS = 1000;
const ANOMALY_DEDUPE_MS = 60000;
const MAX_ANOMALIES = 20;
const MAX_TOP_SESSIONS = 10;
const FALLBACK_MODEL = "deepseek-v4.1-flash";

const DEFAULT_PRICES = {
    "deepseek-v4.1-flash": { input: 0.15, output: 0.6, cacheRead: 0.003 },
    "deepseek-v4.1-flash-fast": { input: 0.3, output: 1.2, cacheRead: 0.006 },
    "hy4-flash": { input: 0.07, output: 0.281, cacheRead: 0.003 },
};

function num(value) {
    const n = Number(value);
    return Number.isFinite(n) ? n : 0;
}

function r8(value) {
    return Math.round(num(value) * 1e8) / 1e8;
}

function r6(value) {
    return Math.round(num(value) * 1e6) / 1e6;
}

function localDay(date) {
    const d = date || new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const dd = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${dd}`;
}

function emptyToday() {
    return { steps: 0, cost: 0, input: 0, output: 0, reasoning: 0, cacheRead: 0 };
}

function cacheShareOf(input, cacheRead) {
    const total = input + cacheRead;
    return total > 0 ? cacheRead / total : 0;
}

function buildPrices(overrides) {
    const table = {};
    for (const [name, rates] of Object.entries(DEFAULT_PRICES)) table[name] = { ...rates };
    if (overrides && typeof overrides === "object") {
        for (const [name, rates] of Object.entries(overrides)) {
            if (!rates || typeof rates !== "object") continue;
            const base = table[name] || table[FALLBACK_MODEL];
            table[name] = {
                input: Number.isFinite(Number(rates.input)) ? Number(rates.input) : base.input,
                output: Number.isFinite(Number(rates.output)) ? Number(rates.output) : base.output,
                cacheRead: Number.isFinite(Number(rates.cacheRead)) ? Number(rates.cacheRead) : base.cacheRead,
            };
        }
    }
    return table;
}

function readSessionSummary(session) {
    if (!session || typeof session !== "object") return null;
    let variant = null;
    let model = null;
    const m = session.model;
    if (typeof m === "string") {
        model = m;
    } else if (m && typeof m === "object") {
        model = m.id || m.modelID || null;
        variant = m.variant || null;
    }
    if (!variant && typeof session.variant === "string") variant = session.variant;
    if (!model && typeof session.modelID === "string") model = session.modelID;
    return { variant: variant || "default", model: model || null };
}

export default {
    id: "cost-watch",
    async setup(ctx) {
        const options = ctx.options && typeof ctx.options === "object" ? ctx.options : {};
        const jsonPath = typeof options.jsonPath === "string" && options.jsonPath ? options.jsonPath : DEFAULT_JSON_PATH;
        const servicePath =
            typeof options.servicePath === "string" && options.servicePath ? options.servicePath : DEFAULT_SERVICE_PATH;
        const prices = buildPrices(options.prices);
        const minContextTokens = Number.isFinite(Number(options.minContextTokens))
            ? Number(options.minContextTokens)
            : DEFAULT_MIN_CONTEXT_TOKENS;
        const minCacheShare = Number.isFinite(Number(options.minCacheShare))
            ? Number(options.minCacheShare)
            : DEFAULT_MIN_CACHE_SHARE;
        const maxStepCost = Number.isFinite(Number(options.maxStepCost))
            ? Number(options.maxStepCost)
            : DEFAULT_MAX_STEP_COST;
        const limitsRefreshMs =
            Number.isFinite(Number(options.limitsRefreshMs)) && Number(options.limitsRefreshMs) > 0
                ? Number(options.limitsRefreshMs)
                : DEFAULT_LIMITS_REFRESH_MS;
        const capsOpt = options.caps && typeof options.caps === "object" ? options.caps : {};
        const caps = {
            rolling: Number.isFinite(Number(capsOpt.rolling)) ? Number(capsOpt.rolling) : DEFAULT_CAPS.rolling,
            weekly: Number.isFinite(Number(capsOpt.weekly)) ? Number(capsOpt.weekly) : DEFAULT_CAPS.weekly,
            monthly: Number.isFinite(Number(capsOpt.monthly)) ? Number(capsOpt.monthly) : DEFAULT_CAPS.monthly,
        };

        let day = localDay();
        let today = emptyToday();
        const byVariant = new Map(); // variant -> { variant, steps, cost, input, cacheRead }
        const byModel = new Map(); // model -> { model, steps, cost, input, cacheRead }
        const topSessions = new Map(); // sessionID -> { sessionID, cost, steps, variant }
        let limits = null;
        let anomalies = [];
        let lastStep = null;
        const sessions = new Map(); // sessionID -> { variant, model, resolved }
        const lastAnomaly = new Map(); // sessionID -> timestamp

        const controller = new AbortController();
        let disposed = false;
        let writeTimer = null;
        let limitsTimer = null;
        let activeFetch = null;

        function resetDaily() {
            day = localDay();
            today = emptyToday();
            byVariant.clear();
            byModel.clear();
            topSessions.clear();
        }

        function checkDay() {
            const current = localDay();
            if (current !== day) resetDaily();
        }

        function restore() {
            let parsed;
            try {
                parsed = JSON.parse(readFileSync(jsonPath, "utf8"));
            } catch {
                return;
            }
            if (!parsed || typeof parsed !== "object" || parsed.version !== 1) return;
            if (parsed.limits && typeof parsed.limits === "object") limits = parsed.limits;
            if (Array.isArray(parsed.anomalies)) anomalies = parsed.anomalies.slice(0, MAX_ANOMALIES);
            if (parsed.day !== day) return; // new day: daily totals start fresh, limits/anomalies persist
            if (parsed.today && typeof parsed.today === "object") {
                const t = parsed.today;
                today = {
                    steps: num(t.steps),
                    cost: num(t.cost),
                    input: num(t.input),
                    output: num(t.output),
                    reasoning: num(t.reasoning),
                    cacheRead: num(t.cacheRead),
                };
            }
            if (Array.isArray(parsed.byVariant)) {
                for (const v of parsed.byVariant) {
                    if (!v || typeof v !== "object" || typeof v.variant !== "string") continue;
                    byVariant.set(v.variant, {
                        variant: v.variant,
                        steps: num(v.steps),
                        cost: num(v.cost),
                        input: num(v.input),
                        cacheRead: num(v.cacheRead),
                    });
                }
            }
            if (Array.isArray(parsed.byModel)) {
                for (const m of parsed.byModel) {
                    if (!m || typeof m !== "object" || typeof m.model !== "string") continue;
                    byModel.set(m.model, {
                        model: m.model,
                        steps: num(m.steps),
                        cost: num(m.cost),
                        input: num(m.input),
                        cacheRead: num(m.cacheRead),
                    });
                }
            }
            if (Array.isArray(parsed.topSessions)) {
                for (const s of parsed.topSessions) {
                    if (!s || typeof s !== "object" || typeof s.sessionID !== "string") continue;
                    topSessions.set(s.sessionID, {
                        sessionID: s.sessionID,
                        cost: num(s.cost),
                        steps: num(s.steps),
                        variant: typeof s.variant === "string" ? s.variant : "default",
                    });
                }
            }
            if (parsed.lastStep && typeof parsed.lastStep === "object") lastStep = parsed.lastStep;
        }

        function serialize() {
            checkDay();
            const variantList = [...byVariant.values()]
                .map((v) => ({
                    variant: v.variant,
                    steps: v.steps,
                    cost: r8(v.cost),
                    input: v.input,
                    cacheRead: v.cacheRead,
                }))
                .sort((a, b) => b.cost - a.cost);
            const modelList = [...byModel.values()]
                .map((m) => ({
                    model: m.model,
                    steps: m.steps,
                    cost: r8(m.cost),
                    input: m.input,
                    cacheRead: m.cacheRead,
                }))
                .sort((a, b) => b.cost - a.cost);
            const sessionList = [...topSessions.values()]
                .map((s) => ({
                    sessionID: s.sessionID,
                    cost: r8(s.cost),
                    steps: s.steps,
                    variant: s.variant,
                }))
                .sort((a, b) => b.cost - a.cost)
                .slice(0, MAX_TOP_SESSIONS);
            return {
                version: 1,
                updatedAt: Date.now(),
                day,
                today: {
                    steps: today.steps,
                    cost: r8(today.cost),
                    input: today.input,
                    output: today.output,
                    reasoning: today.reasoning,
                    cacheRead: today.cacheRead,
                    cacheShare: r6(cacheShareOf(today.input, today.cacheRead)),
                },
                byVariant: variantList,
                byModel: modelList,
                topSessions: sessionList,
                caps,
                limits,
                lastStep,
                anomalies: anomalies.slice(0, MAX_ANOMALIES),
            };
        }

        function writeNow() {
            if (writeTimer) {
                clearTimeout(writeTimer);
                writeTimer = null;
            }
            try {
                const payload = JSON.stringify(serialize(), null, 2) + "\n";
                const tmp = jsonPath + ".tmp";
                mkdirSync(dirname(jsonPath), { recursive: true });
                writeFileSync(tmp, payload, "utf8");
                renameSync(tmp, jsonPath);
            } catch (error) {
                console.error("[cost-watch] write failed:", error);
            }
        }

        function scheduleWrite() {
            if (writeTimer) return;
            writeTimer = setTimeout(() => {
                writeTimer = null;
                writeNow();
            }, WRITE_THROTTLE_MS);
            if (writeTimer && typeof writeTimer.unref === "function") writeTimer.unref();
        }

        async function ensureSession(sid) {
            const cached = sessions.get(sid);
            if (cached && cached.resolved) return cached;
            let variant = cached ? cached.variant : null;
            let model = cached ? cached.model : null;
            try {
                if (ctx.session && typeof ctx.session.get === "function") {
                    const session = await ctx.session.get({ sessionID: sid });
                    const parsed = readSessionSummary(session);
                    if (parsed) {
                        variant = parsed.variant;
                        model = parsed.model;
                    }
                }
            } catch (error) {
                console.error("[cost-watch] session get failed:", error && error.message ? error.message : error);
            }
            const info = { variant: variant || "default", model: model || null, resolved: true };
            sessions.set(sid, info);
            return info;
        }

        function addAnomaly(kind, entry) {
            anomalies.unshift(entry);
            if (anomalies.length > MAX_ANOMALIES) anomalies.length = MAX_ANOMALIES;
            console.error(
                `[cost-watch] ${kind} session=${entry.sessionID} cost=$${entry.cost} cacheShare=${entry.cacheShare} input=${entry.input} cacheRead=${entry.cacheRead}`
            );
        }

        async function handleStepEnded(d) {
            const sid = d.sessionID;
            if (!sid) return;
            checkDay();
            const tokens = d.tokens && typeof d.tokens === "object" ? d.tokens : {};
            const cache = tokens.cache && typeof tokens.cache === "object" ? tokens.cache : {};
            const input = num(tokens.input);
            const output = num(tokens.output);
            const reasoning = num(tokens.reasoning);
            const cacheRead = num(cache.read);

            const info = await ensureSession(sid);
            const model = info.model || "unknown";
            const variant = info.variant || "default";
            const price = prices[model] || prices[FALLBACK_MODEL];
            const cost =
                (input * price.input + (output + reasoning) * price.output + cacheRead * price.cacheRead) / 1e6;
            const share = cacheShareOf(input, cacheRead);
            const now = Date.now();

            today.steps += 1;
            today.cost += cost;
            today.input += input;
            today.output += output;
            today.reasoning += reasoning;
            today.cacheRead += cacheRead;

            let v = byVariant.get(variant);
            if (!v) {
                v = { variant, steps: 0, cost: 0, input: 0, cacheRead: 0 };
                byVariant.set(variant, v);
            }
            v.steps += 1;
            v.cost += cost;
            v.input += input;
            v.cacheRead += cacheRead;

            let m = byModel.get(model);
            if (!m) {
                m = { model, steps: 0, cost: 0, input: 0, cacheRead: 0 };
                byModel.set(model, m);
            }
            m.steps += 1;
            m.cost += cost;
            m.input += input;
            m.cacheRead += cacheRead;

            let s = topSessions.get(sid);
            if (!s) {
                s = { sessionID: sid, cost: 0, steps: 0, variant };
                topSessions.set(sid, s);
            }
            s.cost += cost;
            s.steps += 1;
            s.variant = variant;

            lastStep = {
                at: now,
                sessionID: sid,
                variant,
                model,
                cost: r8(cost),
                cacheShare: r6(share),
            };

            let kind = null;
            if (input + cacheRead >= minContextTokens && share < minCacheShare) kind = "cache-bust";
            else if (cost > maxStepCost) kind = "cost-spike";

            let anomalyAdded = false;
            if (kind) {
                const prev = lastAnomaly.get(sid);
                if (prev === undefined || now - prev >= ANOMALY_DEDUPE_MS) {
                    lastAnomaly.set(sid, now);
                    addAnomaly(kind, {
                        at: now,
                        sessionID: sid,
                        kind,
                        cost: r8(cost),
                        cacheShare: r6(share),
                        input,
                        cacheRead,
                    });
                    anomalyAdded = true;
                }
            }

            if (anomalyAdded) writeNow();
            else scheduleWrite();
        }

        function handleModelSelected(d) {
            const sid = d.sessionID;
            if (!sid) return;
            const m = d.model && typeof d.model === "object" ? d.model : {};
            const model = typeof d.model === "string" ? d.model : m.id || m.modelID || null;
            sessions.set(sid, { variant: m.variant || "default", model: model || null, resolved: true });
        }

        function handleDeleted(d) {
            const sid = d.sessionID;
            if (!sid) return;
            sessions.delete(sid);
            lastAnomaly.delete(sid);
        }

        restore();

        try {
            (async () => {
                for await (const event of ctx.event.subscribe({
                    types: ["session.step.ended", "session.model.selected", "session.deleted"],
                    signal: controller.signal,
                })) {
                    try {
                        const type = event && event.type;
                        const d = (event && (event.data || event.properties)) || {};
                        if (type === "session.step.ended") await handleStepEnded(d);
                        else if (type === "session.model.selected") handleModelSelected(d);
                        else if (type === "session.deleted") handleDeleted(d);
                    } catch (error) {
                        console.error("[cost-watch] event error:", error);
                    }
                }
            })().catch((error) => {
                if (!disposed) console.error("[cost-watch] subscribe failed:", error);
            });
        } catch (error) {
            console.error("[cost-watch] subscribe failed:", error);
        }

        async function fetchLimits() {
            if (disposed) return;
            let svc;
            try {
                svc = JSON.parse(readFileSync(servicePath, "utf8"));
            } catch (error) {
                console.error("[cost-watch] limits fetch failed:", error && error.message ? error.message : error);
                return;
            }
            if (!svc || typeof svc.url !== "string" || !svc.url) return;
            const url = svc.url.replace(/\/+$/, "") + "/api/experimental/usage/limits";
            const ac = new AbortController();
            activeFetch = ac;
            const timer = setTimeout(() => ac.abort(), LIMITS_TIMEOUT_MS);
            if (timer && typeof timer.unref === "function") timer.unref();
            try {
                const auth = Buffer.from("opencode:" + (typeof svc.password === "string" ? svc.password : "")).toString(
                    "base64"
                );
                const res = await fetch(url, {
                    method: "GET",
                    headers: { authorization: "Basic " + auth, accept: "application/json" },
                    signal: ac.signal,
                });
                if (!res || !res.ok) throw new Error("HTTP " + (res ? res.status : "no response"));
                const json = await res.json();
                const go = json && json.data && json.data.go ? json.data.go : json && json.go;
                if (!go || typeof go !== "object") throw new Error("missing go limits");
                const next = {};
                for (const key of ["rolling", "weekly", "monthly"]) {
                    const src = go[key];
                    if (!src || typeof src !== "object") throw new Error("missing " + key);
                    next[key] = {
                        percent: num(src.percent),
                        resetsAt: num(src.resetsAt),
                        limited: Boolean(src.limited),
                    };
                }
                next.fetchedAt = Date.now();
                limits = next;
                if (!disposed) writeNow();
            } catch (error) {
                if (!disposed) {
                    console.error("[cost-watch] limits fetch failed:", error && error.message ? error.message : error);
                }
            } finally {
                clearTimeout(timer);
                if (activeFetch === ac) activeFetch = null;
            }
        }

        fetchLimits();
        limitsTimer = setInterval(fetchLimits, limitsRefreshMs);
        if (limitsTimer && typeof limitsTimer.unref === "function") limitsTimer.unref();

        return () => {
            if (disposed) return;
            disposed = true;
            controller.abort();
            if (activeFetch) {
                try {
                    activeFetch.abort();
                } catch {}
                activeFetch = null;
            }
            if (writeTimer) {
                clearTimeout(writeTimer);
                writeTimer = null;
            }
            if (limitsTimer) {
                clearInterval(limitsTimer);
                limitsTimer = null;
            }
            writeNow();
        };
    },
};
