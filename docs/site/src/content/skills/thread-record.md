---
related: [checkpoint, catch-up]
---

## What it does

Start with the goal, completed steps and current work. Select a step to open its request and see who worked on it and what passed.
Earlier requests remain available when you change direction. Review rounds,
individual votes and dissent can explain a decision.

## When to use it

Ask “$thread-record keep this thread up to date” in Codex or use
`/thread-record` in Claude. Give a stable local name if your host has no thread
ID. Use [checkpoint](../checkpoint/) for a single handoff.

## How it works

The agent adds small JSON updates as work changes. On a host that already
shows prompts and child activity, the agent can reference them directly.
Elsewhere it saves short summaries. The offline view shows the latest saved
state. Only a connected host can show live changes.

## What you get

Open the local HTML link and expand a prompt. Refresh after a checkpoint.
Reopen with the same environment and thread IDs after switching models.
Unmatched notes appear separately. The files stay under `~/.thread-record`
on this machine. An optional ignored copy lets a trusted workspace read the
JSON. Keep it out of shared reports.

The [contract](https://github.com/filipgutica/filip-stack/blob/main/skills/thread-record/references/contract.md)
has a runnable example for Node 22.12 or newer on macOS or Linux.
