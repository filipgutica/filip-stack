## Brief

- Give the outcome, inputs, target checkout, relevant access checks and write limits. Pass only the actions this agent needs and the approval source, scope and conditions. Leave out credentials. Name outstanding calls or review rounds so the agent can resume without repeating them. Say how to check the result and what evidence to return.
- Discovery, advice, planning and review are read-only. Delegated planning and adversarial review may use read-only discovery helpers. Other delegates work solo unless you authorize more.
- Unattended children must need no interactive approval. Keep writes and temporary files in the workspace and name allowed outside reads. On a stall or approval prompt, retry once with tighter paths or another target, or report the gap.
- For Antigravity, also give the format and my preferences, and put its inputs in the brief or its workspace, because it prompts for outside reads.
- When one agent should own an outcome through delivery, use `delegate-e2e`. You may hand over a piece of work I already authorized without asking when it clearly benefits. Ask me before handing over the whole task, unless I already asked for that.

## Effort and failure

- Pass the effort on every call, native ones too. Use only medium or high unless I ask for another level. {{model:codex.fast.label}} and {{model:claude.fast.label}} use high or xhigh.
- Use high for {{model:claude.workhorse.label}} on multi-module design, subtle concurrency, security or data invariants.
- When a result fails, first provide any missing way to verify it, then raise medium to high, then move up one tier within the family.
- Use workhorse or above for production code and tests, except bulk mechanical edits such as a rename.

## Limits and fallback

- Run `node {{HOME}}/.agents/scripts/model-usage.mjs` before the first delegation, and again after a quota error. Skip it for visual work, browser and native apps, and {{model:antigravity.specialist.label}}.
- When the target's provider is short, use the other family's model at the same tier, at the table's effort or the closest match. When both are short, use {{model:antigravity.specialist.label}} high for workhorse tasks. For other tiers or unknown usage, keep the target.
- Only the main thread may ask about routine preferences. Ask {{model:codex.frontier.label}} only when the autonomy guidance calls for it. If you’re already that model or it’s short or unavailable, decide directly.
- For consequential tradeoffs (Advisor) or a delegated plan, use the other family’s frontier at high effort. Claude leads ask Codex. Others ask Claude. If short or unavailable, decide or plan here and flag the missing opinion.
- If {{model:antigravity.specialist.label}} wrote any part of a change or reviewed it first, skip the second security review and say so.
- Outside T3, or when a target is unavailable, use the native fallback, then the host default child or this thread. Report fallbacks, lost cross-family independence and, once, a short lead provider.
- In T3, target {{model:codex.fast.label}} with `serviceTier: priority` (fast mode) and other Codex models with `serviceTier: default`.

| Tier | Claude (`claudeAgent`, `effort`) | Codex (`codex`, `reasoningEffort`) |
| --- | --- | --- |
| Frontier | `{{model:claude.frontier.id}}` ({{model:claude.frontier.label}}) | `{{model:codex.frontier.id}}` ({{model:codex.frontier.label}}) |
| Workhorse | `{{model:claude.workhorse.id}}` ({{model:claude.workhorse.label}}) | `{{model:codex.workhorse.id}}` ({{model:codex.workhorse.label}}) |
| Balanced | `{{model:claude.balanced.id}}` ({{model:claude.balanced.label}}) | `{{model:codex.balanced.id}}` ({{model:codex.balanced.label}}) |
| Fast | `{{model:claude.fast.id}}` ({{model:claude.fast.label}}) | `{{model:codex.fast.id}}` ({{model:codex.fast.label}}) |
