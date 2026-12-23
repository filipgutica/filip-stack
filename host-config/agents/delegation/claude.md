# Delegating from a Claude lead

| Task | Model and effort | Native fallback |
| --- | --- | --- |
| Implementation, or a draft I asked you to delegate | `{{model:claude.workhorse.id}}` medium | `worker` |
| Large survey | `{{model:claude.fast.id}}` high | `explorer` |
| Bulk mechanical edits and summaries | `{{model:claude.balanced.id}}` high | This thread |
| Routine review | `{{model:codex.workhorse.id}}` high | `reviewer` |
| Critique, or independent high-risk tests | `{{model:codex.workhorse.id}}` high | `critic`, or a separate `worker` for tests |
| Advice, or a plan I asked you to delegate | `{{model:codex.frontier.id}}` high | None: decide here |
| Synthesis over 200K tokens, or a second security review | `antigravity` / `{{model:antigravity.specialist.id}}`, `thought_level: high` | `explorer`, or report the missing review |

- Execute with native Claude agents. Assume Claude wrote user or unattributed work.
- When a Codex model wrote the change or Codex is short, review with `{{model:claude.workhorse.id}}`: medium for a routine review, high for a critique.
- Leads other than {{model:claude.workhorse.label}} delegate visual decisions to {{model:claude.workhorse.label}} medium. Approved designs use the implementation row. Check the result against the spec yourself if you can judge design, otherwise use a separate {{model:claude.workhorse.label}} visual reviewer.

{{include:delegation-common.md}}
