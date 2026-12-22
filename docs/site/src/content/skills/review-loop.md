---
related: [full-send, babysit-pr]
---

## What it does

Give review loop local changes or a PR and state what the change should do.
Your agent runs checks, sends the diff to one read-only reviewer, and checks
each reported issue (**finding**) against the code. It fixes real in-scope bugs
with the smallest edit, answers disputes with evidence, and asks for at most one
recheck. You get an approved diff, or a short list of what is still open, and
the agent pushes only after agreement when you explicitly asked to
push, ship, or update the PR.

## When to use it

Use review loop before opening a PR, or for another bug-hunting pass.
[Full-send](../full-send/) and [full-stop](../full-stop/) use it to review code
and PR text. For CI and bots, use [babysit-pr](../babysit-pr/).

Your host must be able to run the selected reviewer. If that model or effort
is unavailable, your agent reports what is missing.

Say "review loop" and describe the change's purpose:

> review loop on this branch to check the retry backoff fix.

## How it works

The loop defaults to Opus when Astra or Sol leads the work, and Sol at high
effort for other leads. Opus runs at medium effort for routine changes and at
high for risky ones, such as security, concurrency or public contracts. You
can name a different reviewer or effort.
One read-only reviewer grades each finding:

| Severity | Meaning |
| --- | --- |
| `blocker` | Intended case is wrong |
| `should` | Real bug callers will hit within intent |
| `nit` | Rare cases, other paths, or small speedups |

1. **Check and review.** Your agent checks PR claims, updates stale docs
   and fixes new tests that pass without the fix. For UI changes it checks
   phone layouts, keyboard use, focus and contrast in both themes.
   It excludes unrelated edits and sends the full diff once.
2. **Fix or reply.** It fixes agreed blockers and shoulds with the smallest
   edit and proves each fix, committing a test only when it clears the
   repository's testing bar. It answers disputes with evidence, and declines
   nits, bare requests for tests, and out-of-scope items.
   Each completed round includes a count of accepted bugs, regressions
   from earlier fixes, rejected findings, duplicates and unrelated reports.
   Checking the status of an existing finding does not count it again.
3. **Recheck once.** A fix that changes behavior, test setup or agent
   instructions gets one recheck, and so does a disputed blocker or should. It
   covers only those items and regressions from the fixes, even in unchanged
   callers. Fixes that touch only docs or comments (not agent instructions), or
   only add test assertions that fail without the fix, need no recheck. You can
   ask for more rounds.
4. **Stop.** The loop stops when something is still open after the recheck, or
   when review fixes grow the diff by more than 100 lines or 25%, whichever is
   larger. Your agent lists what is open and recommends shipping, simplifying or
   dropping the change.

[Full-send](../full-send/) and [full-stop](../full-stop/) may add one **arbiter**
verdict when a fix still needs review after the recheck. You can ask for one too,
for example `review loop with Neon as arbiter`. By default, Astra arbitrates at
high effort, or Fable if Astra led or reviewed.

[SKILL.md](https://github.com/filipgutica/filip-stack/blob/main/skills/review-loop/SKILL.md)
has the exact scope, round, and approval rules.

## What you get

- Approval of the current behavior with no open blocker, should, or remaining
  concern from your agent, or a list of open items with a recommendation.
- Round count, model, diff size before and after, fixed and declined findings
  with reasons, and push status.
- When authorized to update the PR, a collapsed review table in its
  description with a summary such as `Review loop: approved in 2 rounds`.
