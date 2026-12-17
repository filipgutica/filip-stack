---
related: [checkpoint]
---

## What it does

Catch-up checks whether the problem you left is still open. It leaves your
branch, PRs, issues, and thread untouched.

## When to use it

Run `/catch-up` in Claude or `$catch-up` in Codex when returning to a thread.
It runs only when called. If you ask for a verified branch or check report
or a handoff, it points you to [checkpoint](../checkpoint/) and stops.

## How it works

For repo work, the agent checks linked PRs and issues and reads the relevant
part of the current default branch when available. It uses the conversation
for other threads and flags anything it could not verify.

A closed PR alone does not mean the problem is fixed. Catch-up recommends
**Drop** only when the whole goal is clearly met or obsolete. If work remains
or the evidence is unclear, it recommends **Continue**.

[SKILL.md](https://github.com/filipgutica/filip-stack/blob/main/skills/catch-up/SKILL.md)
has the format.

## What you get

- **Goal:** what you wanted to achieve.
- **Done:** progress so far.
- **Now:** the recommendation and why.
- **Next:** one action and its owner, or none if the work is complete.
