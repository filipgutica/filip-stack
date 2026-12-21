---
name: review-loop
description: Use when the user says "review loop".
---

# review-loop

Have one independent reviewer check the change. Verify each finding and make the smallest fix.

## Budget

- Allow 2 rounds at most for docs or guidance, 3 for code. Extend only on user request. Review the full change once, then only pending IDs and regressions from fixes. Stop on nits alone once pending IDs resolve.
- Skip another round even after CHANGES for assertion-only additions or tightening that exercise the fix and fail without it. The same applies to comments, formatting, non-instructional docs and deleted or narrowed PR claims. Record `fixed, no round` and the commit. Prior approval carries over.
- Recheck changed test setup, weaker or removed assertions, production changes and agent instructions.
- One reviewer per round, with no subagents or reviewers of its own.
- Track stable IDs, severity, disposition and any reported usage.
  Title each review `review-loop round <n>/<cap> <owner/repo#PR or stable task name>` and use it as the first brief line if the tool has no title.

## 1. Scope

Run `git status --short`. Never stash, discard or include unrelated changes. Isolate the change paths or stop and ask.

After `git fetch origin`, choose the base.

- PR — `gh pr view <n> --json baseRefName,headRefOid`. Check out only if clean. Confirm `HEAD` matches the PR head or leads only by this change. Use `git merge-base HEAD origin/<baseRefName>`.
- Local — `git merge-base HEAD origin/<default-branch>`. Without a remote use a user-named base, or `HEAD` for uncommitted changes only.

Review the scoped base-to-working-tree diff once, including untracked files. Save each state for exact rechecks. Use the commit for a clean tree, otherwise capture scoped contents including additions and deletions. Never commit just for review.

Before round 1, update stale docs and site pages. Check any PR description claims against the diff and results. Check changed UI at phone width and in both themes, including keyboard use, focus and contrast. Fix new tests that still pass with the fix reverted.

After those edits, run covering checks, or reuse passing results from this exact tree and environment. Fix failures you caused and report missing or pre-existing failures.

## 2. Start the reviewer

Honor the user's reviewer, version and effort choices. Otherwise use the latest Opus for Astra or Sol leads and the latest Sol for other leads. Run Sol at high effort. Run Opus at medium for routine changes and at high for security, concurrency, data integrity, public contracts, architecture, cross-cutting plans, broad or ambiguous scope and hard-to-reverse changes. Keep that reviewer model throughout. Report unavailability as a blocker. Never silently substitute.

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

In the last budgeted round fix only findings that would make someone do the wrong thing. File other agreed findings as issues.

- Agree — fix the observed case. Prefer deleting or narrowing to adding a lock, cache, helper or option. Prove it with a reproduction, temporary test or runtime check. Delete temporary tests afterward. Commit tests only when they meet the testing bar, never just for a nit.
- Disagree — cite evidence (`file:line`, test or output).
- Out of scope or nit — decline in one line and list as follow-up.

Update the ledger. Rerun checks if the tree or environment changed, then `git diff --shortstat <base>`. If review grew the diff, cut first. Never agree just to finish.

After each completed round, include one plain line in your own update.
Copy the exact title and replace the counts, including zeros:

`review-loop round 2/3 owner/repo#12 | accepted 1, rejected 0, duplicate 0, unrelated 1, regression 0`

Count each new report once. Split agreed bugs into regression (caused by
a fix in this loop) and accepted (other). Count repeated reports as
duplicate, out-of-scope issues as unrelated and other declines as rejected.
Skip status checks on pending IDs. Never report a missing reply as zero.

## 4. Next round

Within budget, recheck unresolved blockers or shoulds and any behavior or instruction change approval does not cover. Apply Budget exceptions. Use a fresh T3 task or the saved native reviewer. Replace the first brief with this one, keeping its read-only limits and verdict format.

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

Agreed when the current behavior has approval and no concern remains.
A round also counts as approval if every finding was declined as unrelated
or a nit, filed in the last round, or fixed under a Budget exception, and
no blocker, should or concern of your own remains.

Stuck: an item stays disputed after two replies, even in the last round.
Show both sides in 2-3 lines each. The user decides.

If the budget ends without agreement or a stuck dispute, send the same
focused recheck to one read-only arbiter on the current head. Choose a
model that neither led nor reviewed. Models from the same provider can be
independent, such as Opus and Fable. Use the user's named arbiter if
independent. If it participated, ask for a different one.
Without an explicit choice, use Astra unless it led or reviewed, then Fable.
If both participated, ask the user to name an independent arbiter.
Use the latest version at high effort unless the user specifies otherwise.
Keep the same arbiter for the final recheck. No delegation. Require
`file:line` evidence. Only findings that would make someone do the wrong
thing block approval. File other open findings as issues.

- APPROVE approves the loop. Budget exhaustion alone never does.
- CHANGES: fix the must-fix items and send only those IDs and the new
  patch for one final arbitration. Anything short of APPROVE is stuck.
- No route runs the selected arbiter: the loop is stuck. Do not substitute a model.

Push only after agreement and only when asked to push, ship or update the PR. Each push restarts CI and review bots.

Report rounds, model, changes after review, before/after diff size, fixed and declined findings with reasons, usage (or unavailable) and push status.

When the loop stops and you are authorized to update the PR, end its
description with this section, replacing any earlier one. It is review
evidence, not part of the description the reviewer checks:

```markdown
<details>
<summary>Review loop: <approved|approved by arbiter|stuck|in progress> in k rounds</summary>

| Round | Verdict | Findings |
| --- | --- | --- |
| 1 | CHANGES | S1 should, fixed: <one line> |

</details>
```

Add a round's short SHA when it reviewed a commit, and the model and effort
when they are exposed. List each `fixed, no round` commit in the row of the
round that asked for it. When an arbiter ran, add an `Arbiter` row with its
verdict.
