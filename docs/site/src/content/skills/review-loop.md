---
related: [full-send, babysit-pr]
---

## What it does

Give review loop local changes or a PR and state what the change should do.
Your agent runs checks, sends the diff to one read-only reviewer, and checks
each reported issue (**finding**) against the code. It fixes real in-scope bugs
with the smallest edit, answers disputes with evidence, and asks for at most one
recheck. You get an approved diff, or a short list of what is still open, and
the agent pushes after agreement when you asked it to build, fix or ship the
change.

## When to use it

Use review loop before opening a PR, or for another bug-hunting pass.
[Full-send](../full-send/) and [full-stop](../full-stop/) use it to review code
and PR text. For CI and bots, use [babysit-pr](../babysit-pr/).

Your host must be able to run the selected reviewer. If that model or effort
is unavailable, your agent reports what is missing.

Say "review loop" and describe the change's purpose:

> review loop on this branch to check the retry backoff fix.

## How it works

Opus reviews changes written by an OpenAI model, and Sol reviews changes
written by an Anthropic model. If the implementer doesn't determine the
reviewer, the loop uses Opus for Astra or Sol leads and Sol for other leads.
Sol runs at high effort. Opus runs at medium effort for routine changes and at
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
   After each completed round, your agent reports accepted bugs, regressions
   from earlier fixes, rejected findings, duplicates and unrelated reports
   on one line, including zero counts.
   Checking the status of an existing finding does not count it again.
3. **Recheck once.** A fix that changes behavior, test setup or agent
   instructions gets one recheck, and so does a disputed blocker or should. It
   covers only those items and regressions from the fixes, even in unchanged
   callers. Fixes that touch only docs or comments (not agent instructions), or
   only add test assertions that fail without the fix, need no recheck. You can
   ask for more rounds.
4. **Settle with one arbiter.** When a dispute or an unreviewed fix is left after
   the recheck, your agent first makes the smallest fix or cut, then asks one
   **arbiter** for a final verdict on the open items and regressions from the
   fixes. Astra is the default after a Sol review, and Fable after an Opus
   review. Other reviewers keep Astra as the default. The arbiter runs at high
   effort. If the default model already led or reviewed, the other model takes
   its place. If both took part, your agent asks you to name an independent
   model. You can also name one up front, for example
   `review loop with Neon as arbiter`.
5. **Close the loop.** The arbiter's approval closes review on that revision,
   and your agent continues through the PR's remaining merge gates. If the
   arbiter declines or is unavailable, your agent brings the open items to
   you with a recommendation.

The limits keep a loop from growing the change:

- The agent recovers earlier rounds from the task and related PRs before
  sending more work. Moving the same change to a fresh thread or PR keeps
  the count. If a review is still running, the agent waits for its result.
- Rewording a description to narrow a claim costs no round. Moving when a
  test clicks or waits changes the setup and still needs review.
- When review fixes grow the diff by more than 100 lines or 25%, whichever is
  larger, your agent cuts back before it asks for more review. If the
  smallest correct fix does not fit, it stops and proposes a smaller scope.
- Before a fifth review round for one request, it stops and tells you what the
  earlier rounds caught.

[SKILL.md](https://github.com/filipgutica/filip-stack/blob/main/skills/review-loop/SKILL.md)
has the exact scope, round, and approval rules.

## What you get

- Approval of the current behavior with no open blocker, should, or remaining
  concern from your agent, or a list of open items with a recommendation.
- Round count, model, diff size before and after, fixed and declined findings
  with reasons, and push status.
- When authorized to update the PR, a collapsed review table in its
  description with the reviewed state, verdict and findings for each
  round. It can say `in progress` during a handoff. Before a PR exists,
  the record stays in the task thread.
