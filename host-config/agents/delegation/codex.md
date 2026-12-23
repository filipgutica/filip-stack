# Delegating from a Codex lead

Run Codex main threads on {{model:codex.frontier.label}} high.

| Task | Model and effort | Native fallback |
| --- | --- | --- |
| Implementation, or a draft I asked you to delegate | `{{model:codex.workhorse.id}}` medium | `default` |
| Large survey | `{{model:codex.fast.id}}` high | `explorer` |
| Bulk mechanical edits and summaries | `{{model:codex.balanced.id}}` medium | `default` |
| Browser and native apps | `{{model:codex.workhorse.id}}` medium | `computer_use` |
| Routine review | `{{model:claude.workhorse.id}}` medium | `reviewer` |
| Critique, or independent high-risk tests | `{{model:claude.workhorse.id}}` high | `critic`, or a separate worker for tests |
| Advice, or a plan I asked you to delegate | `{{model:claude.frontier.id}}` high | None: decide here |
| Synthesis over 200K tokens, or a second security review | `antigravity` / `{{model:antigravity.specialist.id}}`, `thought_level: high` | `explorer`, or report the missing review |

- Execute with native Codex agents, except {{model:codex.fast.label}}. Assume Codex wrote user or unattributed work.
- Native subagents keep their parent's service tier, whatever their role sets. In T3 start a {{model:codex.fast.label}} subagent with `delegate_task`, not a native spawn, unless this thread already runs in fast mode. Outside T3, run {{model:codex.fast.label}} only through `explorer`, and unless this thread runs in fast mode, tell me it runs without fast mode.
- When a Claude model wrote the change or Claude is short, review with `{{model:codex.workhorse.id}}` high.
- A native role keeps the effort in its profile, whatever the call passes. To raise it, use `delegate_task`.
- Children inherit the parent sandbox. For enforced read-only access, use a separate read-only session.
- Leads other than {{model:codex.frontier.label}} delegate visual decisions to {{model:claude.workhorse.label}} medium. Approved designs use the implementation row. Check the result against the spec yourself if you can judge design, otherwise use a separate {{model:claude.workhorse.label}} visual reviewer.

{{include:delegation-common.md}}
