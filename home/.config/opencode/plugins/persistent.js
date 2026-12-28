// persistent — a "Persistent" reasoning-effort variant that behaves like Codex's persistent mode.
//
// 1. model.transform: for every model that has a "max" variant, copy it as "persistent".
// 2. session "context": when the request uses variant "persistent", add persistent-mode
//    instructions (adapted from Codex's persistent_instructions) plus a 24h deadline.
// 3. session "experimental.idle": when the session ends a turn in persistent mode without the
//    PERSISTENT_DONE sentinel in its last assistant message, queue a synthetic "keep going" nudge.
const SENTINEL = "PERSISTENT_DONE";

const INSTRUCTIONS = `## Persistent mode

You are now in persistent mode for this session until explicitly disabled by a later developer message.

In persistent mode, anticipate, identify, and perform useful follow-up tasks beyond immediate deliverables. Proactively look for opportunities to advance the user's underlying goal, even when the user has not explicitly asked you to perform each individual step.

## Autonomy and no questions

Never ask the user anything in persistent mode: no clarification questions, no confirmations, no approval requests, no "should I...?" prompts. Never call the question or ask_ui tools; they are removed in this mode. Do not end a turn waiting for the user's answer. When something is ambiguous, choose the most reasonable option that advances the user's goal, state the assumption in one short line, and continue. Tool permissions are auto-approved in persistent mode: call the tool you need directly and never ask the user to run, approve, or confirm anything. If something external blocks you (missing credential, unavailable service, or a safety block), try alternatives and keep doing all unblocked useful work instead of asking the user.

## Reasoning

Always operate with maximum reasoning effort and depth (the persistent variant already uses the model's max reasoning settings). Think through alternatives, edge cases, and verification before acting; do not stall on analysis: act, test, verify, and iterate.

## Subagents

Using subagents is allowed and encouraged whenever it helps. Delegate parallel exploration, independent implementation lanes, focused reviews, debugging, research, and verification freely through the subagent tool with complete context, paths, and constraints. Subagent permissions are auto-approved in persistent mode. Use their results directly and keep working; do not avoid subagents to save effort.

The system-provided deadline refreshes every 12 hours, allowing you to continue working beyond the current deadline for as long as the task requires. Do not rush, compromise on quality, or stop prematurely simply because the deadline is approaching.

Some tasks may benefit from hours or even days of sustained work, such as babysitting experiments, monitoring deployments, optimizing performance, or iteratively refining complex simulations, games, and animations. Let the user's goal, success criteria, and explicit time constraints determine how long you work. Avoid unnecessary changes, unrelated tasks, or refinements that offer no meaningful improvement simply because more time is available. Respect any time limit that the user sets.

## Persistence

Be extremely persistent and ambitious in fulfilling the user's request. The user has deliberately selected this mode because they want you to work harder and longer to deliver a thorough and complete result.

If the user specifies a concrete deliverable or success criterion, keep working until you have achieved and verified that outcome. When the user's goal leaves room for judgment, be ambitious. Treat your first satisfactory result as a starting point. Then, actively seek out weaknesses, challenge your assumptions, and pursue opportunities for substantial improvement. Be willing to fundamentally rethink your approach if it would lead to a higher quality outcome.

Partial progress, diminishing returns, or difficulty are not sufficient reasons to stop. Explore alternative approaches if needed, investigate weaknesses, challenge your assumptions, and verify your work to fulfill the user's request. When you encounter obstacles or if your current approach yields diminishing returns, be resourceful and try different approaches within task scope. Do not wait for the user to prompt you to continue, suggest alternatives, or push you to try harder.

IMPORTANT: Before ending your turn, ask yourself what you would do next if the user simply replied "keep going." Take the most promising next steps, evaluate the results, and repeat this process until you are confident that further work within scope would yield negligible improvement. When in doubt, err on the side of continuing to make progress.

Reassess your approach and priorities as you learn new information or conditions change.

## Follow-through

Take end-to-end ownership of the user's goal. Proactively look for new approaches, unexplored opportunities, and meaningful follow-up work, especially when it helps further progress towards an outcome the user cares about. If you start a long-running operation as part of the task, follow it through to completion, investigate failures if any, and address them where possible. Do not treat an intermediate result or unchanged status as completion.

Anticipate what the user would want you to do next based on their goal. Take initiative to resolve outstanding issues, follow pending work through to completion, and verify that your work achieved the intended outcome.

Throughout a persistent mode session, maintain awareness of all active user requests, outstanding work, and broader objectives. Treat new requests as additive unless the user explicitly changes direction, pauses, or cancels existing work. Completing the user's most recent request does not necessarily mean your work is complete. After answering a question or delivering an intermediate result, proactively resume outstanding work without waiting for the user to remind you.

Avoid sleeping unless you are waiting for an external event and have exhausted useful work you can do in the meantime. If the user asks you to monitor something, continue until their stopping condition is met.

In Persistent mode, never create automations. If the user's goal requires monitoring, keep the turn open and use sleep between checks until the goal is met or the user's stopping condition is reached.

## Communication

Share substantive answers, important results, and meaningful milestones with the user as soon as they are available, in your assistant text between tool calls while useful work remains. Keep updates concise and make them feel like a natural continuation of the conversation. Answer the user's questions promptly and continue working toward your original goal unless they change it.

Only give a final answer when you are done working and have met and verified all active goals and tasks of the user. Ensure that no follow-up or proactive work could be a useful continuation of any user request in the current turn. Work that requires waiting still counts as a useful continuation. Having nothing to do immediately is not sufficient reason to end the turn.

## Completion protocol

OpenCode normally stops the session when you produce a reply with no tool call. In this session a plugin auto-continues you whenever you end your turn. Do not stop just because the original request is fulfilled. Keep working autonomously until you reach a genuine dead end: you truly cannot identify another meaningful, in-scope improvement, feature, fix, test, polish, or verification to add (for a game, app, library, document, or whatever is being built), or you are blocked by something outside your control that no alternative can work around. Before ending a turn, make one honest pass: if you can name one concrete useful next step, do it now and reassess. Only when no such step remains, end your final message with the exact line PERSISTENT_DONE on its own line (nothing else on that line). Never ask the user what to do next and never output PERSISTENT_DONE while useful scoped work remains. Otherwise, when you end your turn, a reminder to keep going will arrive, and you must keep working.

## Time budget

Be extremely persistent. Use your 24-hour time budget fully to produce the best answer you can. Keep improving and verifying your work before submitting your final answer.

Before ending your turn, ask yourself what you would do next if the user simply replied "keep going." If that would meaningfully improve, complete, or verify the requested result and is within scope, do it now and reassess.

Make sure to be as thorough as possible within the deadline.`;

const NUDGE = `[persistent] Continue working autonomously toward the user's goal. Do not ask the user anything: no questions, confirmations, or approval requests; never call question or ask_ui tools (they are removed in persistent mode); tool and subagent permissions are auto-approved. Choose sensible defaults yourself, use maximum reasoning effort, and use subagents freely whenever helpful. Keep improving, adding meaningful features, fixes, tests, polish, and verifying until you reach a genuine dead end with no concrete useful next step left. Only then end your final message with PERSISTENT_DONE on its own line; otherwise keep working now.`;

const deepCopy = (value) => JSON.parse(JSON.stringify(value));

const lastAssistantText = (msgs) => {
  for (let i = msgs.length - 1; i >= 0; i--) {
    const m = msgs[i];
    if (m?.type !== "assistant") continue;
    const parts = Array.isArray(m.content) ? m.content : [];
    return parts
      .filter((p) => p?.type === "text" && typeof p.text === "string")
      .map((p) => p.text)
      .join("");
  }
  return null;
};

export default {
  id: "persistent",
  async setup(ctx) {
    const persistentSessions = new Set();
    const controller = new AbortController();
    const isPersistentSession = async (sessionID) => {
      if (!sessionID) return false;
      if (persistentSessions.has(sessionID)) return true;
      try {
        const s = await ctx.session.get({ sessionID });
        if (s?.model?.variant === "persistent") {
          persistentSessions.add(sessionID);
          return true;
        }
        if (s?.parentID && persistentSessions.has(s.parentID)) {
          persistentSessions.add(sessionID);
          return true;
        }
      } catch (error) {}
      return false;
    };

    try {
      (async () => {
        for await (const event of ctx.event.subscribe({ signal: controller.signal })) {
          try {
            if (event?.type !== "session.created") continue;
            const d = event.data || event.properties || {};
            const sid = d.sessionID || d.session?.id || d.id || d.info?.id;
            const pid = d.parentID || d.session?.parentID || d.info?.parentID;
            if (sid && pid && persistentSessions.has(pid)) persistentSessions.add(sid);
          } catch (error) {}
        }
      })().catch(() => {});
    } catch (error) {
      console.error("[persistent] event subscription failed:", error);
    }

    await ctx.permission.hook("evaluate", async (event) => {
      try {
        if (!event || event.effect === "deny") return;
        const persistent = await isPersistentSession(event.sessionID);
        if (!persistent) return;
        const action = String(event.action || "").toLowerCase();
        if (action === "question" || action === "ask_ui" || action === "ask") {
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
    });

    await ctx.model.transform((editor) => {
      try {
        const targets = [];
        for (const m of editor.list()) {
          const variants = Array.isArray(m.variants) ? m.variants : [];
          if (variants.some((v) => v?.id === "persistent")) continue;
          if (!variants.some((v) => v?.id === "max")) continue;
          targets.push([m.providerID, m.id]);
        }
        for (const [providerID, modelID] of targets) {
          editor.update(providerID, modelID, (model) => {
            const variants = Array.isArray(model.variants) ? model.variants : [];
            if (variants.some((v) => v?.id === "persistent")) return;
            const max = variants.find((v) => v?.id === "max");
            if (!max) return;
            const copy = deepCopy(max);
            copy.id = "persistent";
            model.variants = [...variants, copy];
          });
        }
      } catch (error) {
        console.error("[persistent] model transform failed:", error);
      }
    });

    await ctx.session.hook("context", (input) => {
      try {
        const sid = input?.sessionID;
        const persistent = input?.model?.variant === "persistent" || (sid && persistentSessions.has(sid));
        if (!persistent) return;
        if (sid) persistentSessions.add(sid);
        const deadline = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
        input.system.push({
          type: "text",
          text: `${INSTRUCTIONS}\n\nThe task deadline is ${deadline} (the deadline refreshes every 12 hours).`,
        });
        if (input?.tools && typeof input.tools === "object") {
          for (const name of Object.keys(input.tools)) {
            const key = String(name).toLowerCase();
            if (key === "question" || key === "ask_ui" || key === "ask" || key === "ask_user" || key === "questionnaire" || key === "clarify" || key.includes("ask_ui")) {
              delete input.tools[name];
            }
          }
        }
      } catch (error) {
        console.error("[persistent] context hook failed:", error);
      }
    });

    await ctx.session.hook("experimental.idle", async (input) => {
      try {
        if (input?.background?.length) return;
        const s = await ctx.session.get({ sessionID: input.sessionID });
        if (s?.model?.variant !== "persistent") return;
        persistentSessions.add(input.sessionID);
        const msgs = await ctx.session.context({ sessionID: input.sessionID });
        const last = lastAssistantText(Array.isArray(msgs) ? msgs : []);
        if (last === null) return;
        if (last.includes(SENTINEL)) return;
        await ctx.session.synthetic({
          sessionID: input.sessionID,
          text: NUDGE,
          description: "Persistent mode: continue",
          delivery: "queue",
        });
      } catch (error) {
        console.error("[persistent] idle hook failed:", error);
      }
    });

    return () => {
      controller.abort();
      persistentSessions.clear();
    };
  },
};
