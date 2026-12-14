---
name: simplify-pass
description: Simplify the selected code while preserving its behavior, after an independent read-only review. Manual only, so invoke it with `/simplify-pass` or `$simplify-pass`.
disable-model-invocation: true
---

# Simplify Pass

Run only when the user invokes this skill. Simplify the selected code while preserving observable behavior.

## Scope and baseline

Use the supplied target or range, otherwise the current task's changes. If unclear, inspect staged, unstaged and relevant untracked files. Exclude unrelated work. Ask if no target is identifiable.

Read project instructions, affected code, callers and nearby tests. Map public APIs, outputs, side effects, errors, ordering, concurrency and important edge cases. Run a useful focused baseline check before editing when available.

## Independent review

Obtain one independent, read-only assessment through the host, following configured reviewer routing. One reviewer covering all three lenses finds what three specialists find at about a third of the cost. Split files across reviewers only if one context cannot hold the target.

Prefer a read-only role or sandbox where available. A brief alone may lack enforcement. Include the exact scope, project constraints, read-only and no-delegation limits. Request concise findings with file and line, evidence, uncertainties and proposed changes.

1. **Reuse and ownership** — Identify reusable local helpers and patterns, speculative abstractions and the simplest owner.
2. **Direct simplification** — Find redundant state, branches, nesting, indirection, comments and work. Prefer clarity over brevity.
3. **Behavior contract** — Map observable behavior and tests. Identify invariants and risks in validation, errors, type safety, side effects, ordering, timing, security and public interfaces.

Wait for usable assessments of all file groups. Retry failed or missing assessments once with unchanged scope. If still unavailable or delegation is impossible, report the incomplete review and stop before editing.

## Apply and verify

Check proposals against live code and the contract map. Resolve conflicts yourself. Apply only clear simplifications that preserve behavior. Keep one writer in the main thread. Minimize edits, preserve meaningful tests and error handling, and never add abstractions or dependencies solely to cut lines.

Run focused checks, inspect the diff for unintended changes and obtain independent read-only review of substantive final diffs. Fix failed checks or unresolved behavior risks, or report incomplete work. Summarize simplifications, verification and proposals deliberately skipped.
