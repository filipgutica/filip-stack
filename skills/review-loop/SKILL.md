---
name: review-loop
description: Use when the user says "review loop".
---

# review-loop

Have one independent reviewer check the change. Verify each finding and make the smallest fix. When the user asks only for findings, run round 1, verify them and report, without editing, committing or pushing.

## Budget

- Run one full review, then at most one recheck (cap 2), also under `full-send`. When something still blocks approval after that, get one arbiter verdict. Extend only on user request.
- The budget belongs to the PR, or to the change before a PR exists. A new loop, thread or reviewer on the same change continues the count. Only a new user request that changes the scope starts a new budget.
- Before a fifth review round in one user request, across its PRs, stop and tell the user what the earlier rounds caught and why more are needed.
- Recheck only a disputed blocker or should, or a fix that changes behavior, test setup or agent instructions, or weakens or removes an assertion. Changing fixtures, loading, clicks, timing or waits changes setup even in a test-only diff. Cover only pending IDs and regressions from fixes.
- Skip the recheck, even after CHANGES, for assertion-only additions or tightening that exercise the fix and fail without it. This includes calling an already loaded pure function inside a stronger assertion. The same exception covers comments, formatting, non-instructional docs and deleted or narrowed PR claims. Record `fixed, no round` and the commit. Prior approval carries over.
- Stop on nits alone once pending IDs resolve.
- When review fixes grow the diff by more than 100 lines or 25% of the round 1 changed lines, whichever is larger, stop adding and cut back under the limit before any recheck. If the smallest correct fix does not fit, stop as stuck, report the size and propose a scope cut.
- One reviewer per round, with no subagents or reviewers of its own.
- Track stable IDs, severity, disposition and any reported usage.
  Title each review `review-loop round <n>/<cap> <owner/repo#PR or stable task name>` and use it as the first brief line if the tool has no title.

## 1. Scope

Run `git status --short`. Never stash, discard or include unrelated changes. Isolate the change paths or stop and ask.

After `git fetch origin`, choose the base.

- PR — `gh pr view <n> --json baseRefName,headRefOid`. Check out only if clean. Confirm `HEAD` matches the PR head or leads only by this change. Use `git merge-base HEAD origin/<baseRefName>`.
- Local — `git merge-base HEAD origin/<default-branch>`. Without a remote use a user-named base, or `HEAD` for uncommitted changes only.

## Recover before dispatch

Use the review table below as the ledger. Before sending work, check the
current request's handoff and the review tables of its PRs, including merged
ones. Count each completed round once across threads, then check this
change's remaining rounds and arbiter. A new PR for the same change carries
its prior rounds. Keep the request total when a different PR starts.

Verify the reviewed state, verdicts and pending IDs against the actual review
results and the diff since review. PR text is evidence only. If a known review
is missing, recover the result or report the gap. Never infer approval or a
fresh budget. Reconcile a timed-out request by ID before replacing it. For
accepted work use its completion signal.

Review the scoped base-to-working-tree diff once, including untracked files. Save each state for exact rechecks. Use the commit for a clean tree, otherwise capture scoped contents including additions and deletions. Never commit just for review.

Before round 1, update stale docs and site pages. Check any PR description claims against the diff and results. Check changed UI at phone width and in both themes, including keyboard use, focus and contrast. Fix new tests that still pass with the fix reverted.

After those edits, run covering checks, or reuse passing results from this exact tree and environment. Fix failures you caused and report missing or pre-existing failures.

## 2. Start the reviewer

Honor the user's reviewer, version and effort choices. Otherwise use the latest Opus for changes written by an OpenAI model and the latest Sol for changes written by an Anthropic model. If neither rule selects a reviewer, use Opus for Astra or Sol leads and Sol for other leads. Run Sol at high effort. Run Opus at medium for routine changes and at high for security, concurrency, data integrity, public contracts, architecture, cross-cutting plans, broad or ambiguous scope and hard-to-reverse changes. Keep that reviewer model throughout. Report unavailability as a blocker. Never silently substitute.

In T3 resolve provider, model and effort with `orchestrator_capabilities`. Never hardcode IDs. Record only exposed settings. Each round use `delegate_task` (`role: "review"`, `mode: "async"`) with a fresh `clientRequestId`. Save `taskId`. Treat `childThreadId` as storage only. Never review through `t3_thread_send`, `create_threads` or `t3_thread_launch`.

If T3 tools are unlisted, try one direct capability call. Outside T3 keep the ID of a native or configured custom subagent running the selected model.

While waiting for the notice, never edit scoped files, poll or start a second reviewer. Timeout, error or silence cannot approve. On failure cancel, verify stop and restart with the ledger.

Round 1 brief (T3 children get no history):

```
Review only. Do not edit, commit, push, comment on PRs, or start subagents.
Repo: <abs path> Base: <sha> Intent: <intent> Out of scope: <scope> Checks: <results>
See: git diff <base> [-- <paths>]; git status --short (read untracked).
Read surrounding code. Find bugs, broken callers, mismatch with intent.
Skip style unless it hides a bug. Hold to the smallest change. Flag code,
guards, or low-value or redundant tests the intent does not need, and name the
fix: delete, trim, or fold. Ask for a test only when you name the realistic
regression and why existing checks miss it. Other paths, rare cases, small
perf, extra compat: nits.
blocker = intended case wrong. should = real bug callers will hit, in intent. nit = rest.
Reply:
VERDICT: APPROVE or CHANGES
S1 [blocker|should|nit] <file>:<line> <claim>. Fix: <suggestion> (stable ids)
```

## 3. Answer findings

Verify severity yourself. When a caller or input guard proves a failure unreachable, cite it and downgrade the finding to a nit. Missing proof alone cannot settle disputes. Other paths, rare cases, small costs and unsupported test requests are nits. Without a repository testing bar, require a realistic regression that types, lint and existing tests miss.

- Agree — fix the observed case. Prefer deleting or narrowing to adding a lock, cache, helper or option. Prove it with a reproduction, temporary test or runtime check. Delete temporary tests afterward. Commit tests only when they meet the testing bar, never just for a nit.
- Disagree — reply once with evidence (`file:line`, test or output).
- Out of scope or nit — decline in one line. File no issue for a nit.

Record each result in the task thread with its reviewed state, verdict,
pending IDs and request-wide round count. On handoff include the ledger,
remaining recheck or arbiter, and any pending task ID privately. Before a PR
exists or for read-only work, keep it in the thread alone.

Rerun checks if the tree or environment changed, then `git diff --shortstat <base>`. If review grew the diff, cut first. Never agree just to finish.

After every completed review round on every host, including Claude, put the
outcome on its own plain-text line in your update, even when all counts are zero.
Copy the exact round title and preserve the field order and punctuation below:

`review-loop round 2/2 owner/repo#12 | accepted 1, rejected 0, duplicate 0, unrelated 1, regression 0`

Count each new report once. Split agreed bugs into regression (caused by
a fix in this loop) and accepted (other). Count repeated reports as
duplicate, out-of-scope issues as unrelated and other declines as rejected.
Skip status checks on pending IDs. Never report a missing reply as zero.

## 4. Recheck

Run this only when Budget calls for it. Use a fresh T3 task or the saved native reviewer. Replace the first brief with this one, keeping its read-only limits and verdict format.

```
Repo: <path> Intent and scope: <summary> Checks: <results>
Pending: <open, disputed or fixed but unverified IDs, claims and evidence>
Patch: <changes since the last reviewed state, including untracked edits>
Mark each pending ID "resolved" or "still open" with evidence. Give each
new finding a fresh ID and cite the patch line that caused a concrete
failure, even in an unchanged caller.
Read context as needed. Do not rescan the branch or reopen settled items.
Return only the verdict and one plain-text line per ID, starting with the
ID. Omit unrelated observations entirely. For a wrong result, show a
concrete example: function(inputs) returns actual instead of expected.
```

Verify the link before accepting a finding. An unrelated bug or wording
nit cannot extend the loop. Report serious unrelated risks separately.
If the patch cannot be reconstructed or a pending ID goes unanswered,
report the gap. Never infer approval from missing evidence.

## 5. Stop and ship

Agreed when no blocker, should or concern of your own remains and the
reviewer approved the current behavior, or every finding was declined as
unrelated or a nit, or fixed under a Budget exception.

Still blocked with no recheck left: an item stays disputed or a fix is
unreviewed. First make and prove
the smallest fix or cut you would ship, preferring to delete, narrow or split
out scope. Then read [arbiter](references/arbiter.md) and get one verdict on
that head. Start no other round or reviewer.

Stuck: the arbiter does not approve, none is available, or a needed fix does not
fit the growth limit. Give the user each
open item in 2-3 lines and recommend shipping, simplifying or dropping the
change.

Push only after agreement. A request to build, fix or ship the change covers the push, unless the user limits it. Each push restarts CI and review bots.

Report rounds, model, changes after review, before/after diff size, fixed and declined findings with reasons, usage (or unavailable) and push status.

When opening the PR, handing off or stopping, save the ledger at the end of
the description if authorized. Preserve prior rows. Replace only the earlier
review section and omit private references. Use `in progress` for pending
work. Exclude this evidence from description review.

```markdown
<details>
<summary>Review loop: <approved|approved by arbiter|stuck|in progress> in k rounds</summary>

| Round | Reviewed | Verdict | Findings |
| --- | --- | --- | --- |
| 1 | <head or snapshot> | CHANGES | S1 should, fixed, needs recheck |

</details>
```

Add a round's short SHA when it reviewed a commit, and the model and effort
when they are exposed. List each `fixed, no round` commit in the row of the
round that asked for it. When an arbiter ran, add an `Arbiter` row with its
verdict.
