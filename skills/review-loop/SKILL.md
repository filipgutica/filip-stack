---
name: review-loop
description: Use when the user says "review loop".
---

# review-loop

Have one independent reviewer check the change. Verify each finding and make the smallest fix.

## Budget

- At most 2 rounds for a docs or guidance change, 3 for code. Round 1 is
  full. Later rounds check pending IDs and regressions from the fix.
- Add rounds only when the user asks.
- Stop on nits alone once all pending IDs are resolved.
- No new round, even after CHANGES, for a fix limited to adding or
  tightening an assertion so the test exercises the fix and fails without
  it. Record `fixed, no round` and the commit. Prior approval carries over.
  Recheck changed test setup, weaker or removed assertions and production
  changes.
- The same exemption covers only comments, formatting, non-instructional
  docs and deleted or narrowed PR claims. Recheck agent instructions.
- One reviewer per round. The reviewer must not start subagents or reviewers.
- Keep a ledger by stable ID with severity, disposition and usage if returned.
  Title each review `review-loop round <n>/<cap> <owner/repo#PR or stable task name>` and use it as the first brief line if the tool has no title.

## 1. Scope

Run `git status --short`. Do not stash, discard, or include unrelated
changes. Limit review to the change paths if they separate cleanly.
Otherwise stop and ask.

Find the base after `git fetch origin`:

- PR: `gh pr view <n> --json baseRefName,headRefOid`. Check out the branch
  only if clean. Confirm `HEAD` is the PR head, or ahead only by this
  change. Base: `git merge-base HEAD origin/<baseRefName>`.
- Local: `git merge-base HEAD origin/<default-branch>`. No remote: a base
  the user names, or `HEAD` for uncommitted changes only.

Review the scoped base-to-working-tree diff once, including untracked files.
Save each reviewed state so the next patch is exact. Use the commit for a
clean tree or capture scoped contents, including new files and deletions,
for a dirty tree. Do not stash or commit just to review.
Run covering checks. Fix failures you caused and report missing or
pre-existing failures.

Before round 1, fix what review would flag: docs and site pages that still
describe the old behavior, changed UI you have not checked at phone width, by
keyboard, and in both themes, and a new test that still passes with the fix
reverted.

## 2. Start the reviewer

Use the reviewer the user names. Otherwise choose by the main thread's
model: Astra or Sol uses Opus, every other lead uses Sol. Use high effort
and the latest version of the chosen family unless the user specifies
otherwise. Keep that reviewer model for the loop. If it is unavailable,
report the blocker. Never silently substitute another model.

In T3, call `orchestrator_capabilities` to resolve the provider, model and
effort. Do not hardcode an ID. Record only exposed settings. Use
`delegate_task` every round (`role: "review"`, `mode: "async"`). Save
`taskId`. New `clientRequestId` per round. `childThreadId` is storage,
not the next target. Do not use `t3_thread_send`, `create_threads`, or
`t3_thread_launch` for review.

If T3 tools are not listed, try one direct capability call. Outside T3,
use a native or configured custom subagent that runs the selected model
and keep its ID.

Do not edit scoped files while review runs. Wait for the notice. Do not
poll or start a second reviewer. Timeout, error, or no reply is not
approval. On failure, cancel, verify stop, restart with the ledger.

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

Verify severity yourself. When caller or input checks prove a failure
unreachable, cite the guard and downgrade to a nit. Missing proof alone
does not settle a dispute. Treat other paths, rare cases, small costs
and unsupported test requests as nits. Without a repository testing bar,
require a realistic regression that types, lint and existing tests miss.

In the budget's last round, fix only a finding that would make someone do the
wrong thing; file each other agreed finding as an issue.

- Agree: smallest fix. Prefer delete or narrow over new lock, cache,
  helper, or option. Fix the case that happened and prove the fix with a
  reproduction, a throwaway test, or a runtime check. Commit a test only
  when it clears the testing bar; delete throwaway tests after the proof.
  Never add a test only to satisfy a nit.
- Disagree: say why, with evidence (file:line, test, output).
- Out of scope or nit: decline in one line. List as follow-up.

Update the ledger. Re-run checks and `git diff --shortstat <base>`. If
review grew the diff, cut first. Do not agree just to end the loop.

After each completed round, include one plain line in your own update.
Copy the exact title and replace the counts, including zeros:

`review-loop round 2/3 owner/repo#12 | accepted 1, rejected 0, duplicate 0, unrelated 1, regression 0`

Count each new report once. Split agreed bugs into regression (caused by
a fix in this loop) and accepted (other). Count repeated reports as
duplicate, out-of-scope issues as unrelated and other declines as rejected.
Skip status checks on pending IDs. Never report a missing reply as zero.

## 4. Next round

Within budget, recheck unresolved blockers or shoulds and any behavior
or instruction change approval does not cover. Honor the Budget exceptions.
Use a fresh T3 task or the saved native reviewer. Send this brief instead
of round 1, with the read-only limits and verdict format from round 1:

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

Do not push during the loop: each push restarts CI and review bots on a head that may still change. Push after agreement only if the user asked
to push, ship, or update the PR.

Report: rounds, model, what changed after review, diff size before/after, fixed and
declined findings with reasons, usage if exposed (else say not), pushed or not.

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
