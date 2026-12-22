---
name: full-stop
description: Do the full-send work on a change or pull request, but stop with the PR ready for the user to merge, or with a pass or fail verdict. Never merges. Manual only, so invoke it with `/full-stop` or `$full-stop`.
disable-model-invocation: true
---

# Full Stop

Leave merging to the user. Require `full-send`, `review-loop`, `babysit-pr` and, for a council gate, `council`. Stop and name missing skills.

Read manual-only `../full-send/SKILL.md` directly from this skill's directory. Hosts omit it from listings and the skills CLI installs both side by side. Follow its modes, starting point, steps, proof, routine fixes, limits, gate and escalation rules. For bare `council` or a threshold like `council 9.5`, also follow `../full-send/references/council-gate.md`. Full send's grant and testing permission apply except merging. These overrides take precedence.

## No merging

Always use verdict mode. Never merge, enable auto-merge, queue the PR, push to the default branch, bypass branch protection or delegate those actions.

In fix mode disable auto-merge and dequeue the PR before starting. Recheck before every push. Report changes. In review-only mode report settings without changing the PR. Ask before proceeding if only the user can prevent a merge.

## Pushback

In fix mode, treat disagreement, change requests, issues and questions about the diff as pushback. Before investigating, editing or replying, convert the open PR to draft and confirm auto-merge is off and the PR unqueued. Stop and report merged or closed PRs. If drafting fails, disable auto-merge and warn that merging remains possible.

Keep the draft until pushback resolves and resulting changes are pushed. Then mark ready so checks and bots review the final head before the gate. Report each change. Never change the PR in review-only mode.

## Stop at the gate

Use full send's merge gate for readiness. Your proof and the reviewer, arbiter or council gate must cover the final diff. Recheck behavior changes and meaningful conflict fixes within full send's limits. Each round of user pushback allows one more recheck of the changes it caused. A required council gate must pass before readiness.

Before handoff fetch the default branch. Check the live head, base, checks, reviews and mergeability. Confirm the PR remains open without automatic merging. Report any intervening merge instead. A draft or open pushback requires `FAIL` with draft state.

## Report

Lead with one line:

- `PASS: ready to merge` when the merge gate passes.
- `PASS: ready for human review` when only a required human approval remains.
  Confirm that it is the actual blocker.
- `FAIL: <the single main reason>` otherwise.

Then report what full send's report covers, plus the final head SHA and a
statement that the PR is still open and unmerged. In T3 Code, call
`unwatch_pull_request` before the handoff or a question.
