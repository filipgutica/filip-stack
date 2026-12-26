---
related: [agent-ready-environments, review-loop]
---

## What it does

A helper with no imports might still be the entry point for an installed
command. A second agent looks for reasons to keep each candidate before it
counts toward the estimate.

## When to use it

Run it before planning a cleanup or repeat it after a run of large changes.

> Use $de-slop-audit on the library and its example app. Show me what could
> go, what might break and what changed since our last audit.

## How it works

The audit needs web access for published examples and independent agents to
challenge findings. Reading every source and test file can take time. You
can name a smaller scope up front. The report flags any gaps.

## What you get

You get file locations, risk, checks to run and line estimates after accounting
for replacement code. Bugs and reasons to keep code appear separately.
The audit leaves your code alone.

See the [audit instructions](https://github.com/filipgutica/filip-stack/blob/main/skills/de-slop-audit/SKILL.md).
