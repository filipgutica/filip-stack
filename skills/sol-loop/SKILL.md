---
name: sol-loop
description: Use when the user says "sol loop".
---

# sol-loop

This is a workflow for making your code changes more correct before (or
sometimes after) filing a pull request. tl;dr - use OpenAI's GPT Sol to review
your code in a loop.

Make the most minimal possible changes to appease the Sol reviewers. Be careful
of scope creep and don't be scared to push back.

## Budget

- At most 2 rounds for a docs or guidance change, 3 for code. Round 1 is
  full. Later rounds check only changed code and open findings.
- Add rounds only when the user asks.
- Stop early if a round returns only nits: that counts as approval.
- No new round for declined nits, or for a fix to a finding that changes
  only comments, docs, or format and no instructions an agent follows
  (skills, prompts, guidance), only adds or tightens test assertions that
  fail without the code fix, or only deletes or narrows a PR-description
  claim. Record it as `fixed, no round` with its commit.
  Deleting or loosening an assertion needs a round.
- One reviewer per round. Sol must not start subagents or reviewers.
- Keep a ledger: id, severity, outcome, usage if returned. Never guess it.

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

The change is base to working tree in those paths, with untracked files.
Use one diff command all rounds. State intent and out-of-scope in 1-2
sentences. Run covering checks. Do not send code this change breaks. Note
missing or pre-failing checks in the brief.

Before round 1, fix what review would flag: docs and site pages that still
describe the old behavior, changed UI you have not checked at phone width, by
keyboard, and in both themes, and a new test that still passes with the fix
reverted.

## 2. Start Sol

In T3, call `orchestrator_capabilities`. Pick the latest Sol unless the user
named a version. Do not hardcode an ID. Record provider, model, and effort
only if exposed. Use `delegate_task` every round (`role: "review"`,
`mode: "async"`). Save `taskId`. New `clientRequestId` per round.
`childThreadId` is storage, not the next target. Do not use
`t3_thread_send`, `create_threads`, or `t3_thread_launch` for review.

If T3 tools are not listed, try one direct capability call. Outside T3, use
a native Sol subagent and keep its ID. In Claude Code, use a custom subagent
only if it is set up to run Sol. If no route runs Sol, report the blocker. Do
not substitute a model.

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

Check each finding and severity yourself. Another path, rare case, small
cost, or a bare ask for a test that does not clear the repository's testing
bar is a nit, whatever label it came with. With no stated bar, a test clears
it when it guards a realistic regression that types, lint, and existing tests
miss.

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

## 4. Next round

Start one only if budget remains and a blocker or should is open, behavior code
changed, or approval does not cover the current behavior diff. A fix that
needs no round (Budget) changes none of these. Use a fresh
`delegate_task` in T3, or follow up the saved native ID. Send the round 1 brief,
the ledger (`fixed:` / `disagree:` / `declined:` + evidence), the same base
diff, and the change since last round. Tell Sol: open ids and changed code only.
Mark each old id `resolved` or `still open: <reason>`.

## 5. Stop and ship

Agreed: APPROVE on the current behavior diff, or a round whose every finding
you declined as a nit, filed as an issue in the last round, or fixed without
needing a round (Budget); no blocker or should open, no concern of your own.

Stuck: an item stays disputed after two replies, even in the last round.
Show both sides in 2-3 lines each. The user decides.

Budget ends with no approval of the current behavior diff and no stuck
dispute: start one arbiter, the latest Fable at high effort unless the user
named another, read-only, with no further delegation. Send it the round 1
brief, the ledger, the base diff, and the current head. Ask for APPROVE or
CHANGES, with `file:line` evidence. A must-fix item is only a finding that
would make someone do the wrong thing; file each other open finding as an
issue. Budget end alone is not approval.

- APPROVE: the loop is approved.
- CHANGES: fix the must-fix items, then ask the arbiter once more. A fresh
  context gets the round 1 brief, its must-fix items, the base diff, and the
  change since its review. APPROVE approves the loop. Anything else is stuck.
- No route runs Fable: the loop is stuck. Do not substitute a model.

Do not push during the loop: each push restarts CI and review bots on a head that may still change. Push after agreement only if the user asked
to push, ship, or update the PR.

Report: rounds, model, what Sol changed, diff size before/after, fixed and
declined findings with reasons, usage if exposed (else say not), pushed or not.

When the loop stops and you are authorized to update the PR, end its
description with this section, replacing any earlier one. It is review
evidence, not part of the description Sol reviews:

```markdown
<details>
<summary>Sol review: <approved|approved by arbiter|stuck|in progress> in k rounds</summary>

| Round | Verdict | Findings |
| --- | --- | --- |
| 1 | CHANGES | S1 should, fixed: <one line> |

</details>
```

Add a round's short SHA when it reviewed a commit, and the model and effort
when they are exposed. List each `fixed, no round` commit in the row of the
round that asked for it. When an arbiter ran, add an `Arbiter` row with its
verdict.
