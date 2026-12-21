---
related: [full-send, babysit-pr]
---

## What it does

Give review loop local changes or a PR and state what the change should do.
Your agent runs checks, sends the diff to one read-only reviewer, and checks
each reported issue (**finding**) against the code. It fixes real in-scope bugs
with the smallest edit, answers disputes with evidence, and repeats for a few
**rounds** (review passes). You get an approved diff, or both sides of any
dispute, and the agent pushes only after agreement when you explicitly asked to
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
   It excludes unrelated edits and sends the full diff once. Later rounds
   check unresolved findings and regressions from the latest patch, even in
   unchanged callers. Unrelated bugs stay separate.
2. **Fix or reply.** It fixes agreed blockers and shoulds with the smallest
   edit and proves each fix, committing a test only when it clears the
   repository's testing bar. It answers disputes with evidence, and declines
   nits, bare requests for tests, and out-of-scope items as follow-ups.
   Each completed round includes a count of accepted bugs, regressions
   from earlier fixes, rejected findings, duplicates and unrelated reports.
   Checking the status of an existing finding does not count it again.
3. **Repeat up to the cap.** At most two rounds for docs and guidance, three
   for code, more only when you ask. A nit-only round ends the loop. In the
   last round, it fixes only a finding that would make someone do the wrong
   thing and files the rest as issues.
   Fixes that touch only docs or comments (not agent instructions), or only
   add test assertions that fail without the fix, need no new round.
4. **Arbiter at the cap.** Running out of rounds is not approval. When the
   rounds run out without approval of the current diff, a read-only arbiter
   checks the same limited scope on the current head. By default, Astra
   arbitrates at high effort. If Astra led or reviewed, Fable takes that role.
   You can name another arbiter, for example `review loop with Neon as arbiter`.
   The agent asks you to choose an independent model if your pick already
   participated, or if both defaults participated and you gave no override.
   The arbiter holds
   back approval only for a finding that would make someone do the wrong
   thing; the other open findings become issues. A dispute
   still open after two replies comes to you instead, and so does the loop
   when the selected arbiter is unavailable or the arbiter does not approve.

[SKILL.md](https://github.com/filipgutica/filip-stack/blob/main/skills/review-loop/SKILL.md)
has the exact scope, round, and approval rules.

## What you get

- Approval when the reviewer or the arbiter after the last round approves the
  current behavior diff with no open blocker, should, or remaining concern
  from your agent, or both sides of any unresolved dispute.
- Round count, model, diff size before and after, fixed and declined findings
  with reasons, and push status.
- When authorized to update the PR, a collapsed review table in its
  description with a summary such as `Review loop: approved in 2 rounds`.
