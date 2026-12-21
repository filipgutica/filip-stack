---
related: [full-stop, review-loop, babysit-pr, council]
---

## What it does

Give full send a local change, a goal, or a PR link, and it works unattended to
merge that PR. Unlike [full-stop](../full-stop/), which stops before merging,
full send merges once checks and permissions allow. Your agent proves the
change, runs review via [review-loop](../review-loop/) (or a [council](../council/)
score check), and handles CI and bots via [babysit-pr](../babysit-pr/). You get
a merged commit, or a `PASS` or `FAIL` verdict, with proof and the decisions
made while you were away.

## When to use it

Use full send to finish a change or PR and merge it unattended. To keep the
merge decision yourself, use [full-stop](../full-stop/).

It needs `review-loop` and `babysit-pr` (plus `council` for a score check), all
included above, and a host that can run the [review-loop](../review-loop/) reviewer
or every [council](../council/) model.

Run `/full-send` in Claude or `$full-send` in Codex with a goal or PR link:

> /full-send fix the flaky login test

Add a **threshold** (minimum 0 to 10 score, defaulting to 9.5) to replace
`review-loop` with a [council](../council/) merge **gate** (a required score pass):

> /full-send fix the flaky login test council 9.5

In fix mode, this authorizes commits, pushes, and `--force-with-lease` after a
rebase on the PR's own branch. It also authorizes proof tests without asking
first, and merging only in merge mode after the merge gate passes.

## How it works

At the start and before finishing, your agent checks two modes:

| Mode | Applies when | Otherwise |
| --- | --- | --- |
| Fix | You authored the PR, or none exists, and you can push to its head repo | Review only: reports issues without pushing |
| Merge | Fix mode applies, you can push to the base repo, and review status permits merging | Verdict mode: returns `PASS` or `FAIL` without merging |

1. **Prove and review.** Your agent completes the goal (or starts from an
   existing PR) and gathers direct proof in the session (a reproduction, a
   throwaway test run, CI checks, or the running app with screenshots). It
   commits a new test only when it clears the repository's testing bar.
   Mocked tests alone do not prove UI. [Review loop](../review-loop/) reviews code
   and flags misleading claims or unsafe verification steps in PR text.
   Wording and formatting stay with the author. If you chose a
   [council](../council/) gate instead, it runs once checks turn green. Above 9.5, the
   gate also fixes in-scope nits that keep a member below the threshold, but
   never adds a test or helper only to raise a score.
2. **Open and watch the PR.** In fix mode, it opens a non-draft PR or updates
   an existing one and fixes real CI and bot issues via
   [babysit-pr](../babysit-pr/). In review-only mode, it reports needed edits
   and findings without pushing.
3. **Ask on risky choices.** In fix mode, routine fixes happen in the loop.
   Your agent asks before touching public contracts, migrations, data,
   security, dependencies, uncovered test removals, missing proof, failed
   gates, or steps outside the grant, leaving the PR unmerged if unanswered.
4. **Stop at the limits.** Each PR gets one review, one recheck and at most one
   arbiter verdict, plus at most two pushes for review bot findings. A council
   gate keeps its own limits. Other discoveries go in the report. When a limit
   leaves the merge gate unmet, your agent stops with `FAIL` and asks you.
5. **Merge only when green.** Merging requires merge mode, proof for the whole
   diff, approval from the reviewer or the arbiter after the last round, or a
   passed council gate, which also covers later fixes the reviewer asked for that
   need no new round (assertions that fail without the fix, docs that hold no
   agent instructions, or a narrowed description claim), green required checks,
   finished bot reviews with each finding fixed or dismissed with a written
   reason, no human change request, and an up-to-date, mergeable branch, never
   using `--admin`.

When two council members agree on a bug, stalled scores alone do not send
it to the arbiter. If they propose incompatible fixes, the arbiter can
choose between them when at least one member meets the threshold.

Read
[SKILL.md](https://github.com/filipgutica/filip-stack/blob/main/skills/full-send/SKILL.md)
for the exact contract, plus
[council gate](https://github.com/filipgutica/filip-stack/blob/main/skills/full-send/references/council-gate.md)
and
[council arbiter](https://github.com/filipgutica/filip-stack/blob/main/skills/full-send/references/council-arbiter.md).

## What you get

- `Merged: <merge commit>`, `PASS: ready for human review`, or
  `FAIL: <main reason>`.
- The PR link, elapsed time, proof, review rounds or council scores, and fixed or declined
  issues with reasons.
- Decisions made while you were away, and anything left for you to do.
