---
related: [full-send, full-stop, review-loop]
---

## What it does

A sweep gives you two answers for each change. How much would it help? How safe is it to ship today?
A fix for a serious problem can be small and safe. A large speedup can still be risky.

The approach comes from [Theo Browne’s PR sweep demonstration](https://youtu.be/XR8DKGE-fMM?t=919).
This version also requires unanimous agreement on high benefit.

## When to use it

Start with a read-only ranking. Use `/pr-sweep` in Claude Code or `$pr-sweep` in Codex.

> $pr-sweep rank my open PRs in owner/repo.

To let the agent merge without another prompt, name the scope and give it permission.

> $pr-sweep merge my qualifying PRs in owner/repo with the sweep label.

For a backlog, give the sweep separate permissions in the request or schedule.

> $pr-sweep check my ready PRs in owner/repo. Fix one small blocker per PR,
> close fully superseded PRs and merge qualifying changes.

Specify any paid evaluation budget separately. A schedule can grant it in advance.
Name one shared record for fixes and paid runs across sessions. Otherwise the
sweep uses the PR's tracking issue. If it cannot verify the balance, it stops.
Installing the skill alone starts no jobs.

## How it works

The sweep leaves sensitive or uncertain changes alone. An authorized fix restarts
verification, including review, CI and affected evaluations. A PR can close only
if a merged replacement already covers all of its work. Age alone never qualifies.

For each merge candidate, Astra 6.3, Fable 5.2 and Gemini 4 Neon review independently
in fresh sessions. Each must see a clear win and be willing to ship it without
another fix or test. A caveat in a review blocks the merge even if the vote says yes.

The [skill](https://github.com/filipgutica/filip-stack/blob/main/skills/pr-sweep/SKILL.md)
uses Node.js to check the votes offline. It then checks the live PR, reviews, CI and both
commit IDs again. A new push or a change to the base branch invalidates the ratings.
Each sweep merges at most one PR per repository. Remaining branches need to be current
and get fresh ratings on the next sweep. The sweep never rebases them.

Required rollout steps need authorization before a merge. The host must support
all three models and a squash merge tied to the reviewed head.
If the server lets the base change during a merge, the sweep can detect that race
only after merging. It stops and reports the discrepancy.

## What you get

You get the ranked PR links with the evidence for each rating.
Each action includes its evidence, such as a verified fix, the merged replacement
or the squash commit. Held PRs come with the smallest next step.
