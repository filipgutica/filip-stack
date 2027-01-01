---
related: [checkpoint, review-loop]
---

## What it does

The same agent handles follow-up fixes, even when a test fails after the
pull request opens. Your main agent checks that the result fits the rest
of your work.

## When to use it

Use `$delegate-e2e` in Codex or `/delegate-e2e` in Claude. Plain English
works too.

> Give Opus the CSV export to own end to end while you build the importer.

You can also let the lead choose a piece that can ship independently.

> $delegate-e2e anything you can split out safely.

Inside work you already approved, the lead may also hand over a separate piece
without asking, and tells you who owns it. It asks before handing over the
whole task, unless you already asked for that.

Your host's routing rules pick the owner unless you name one. Ask for a
separate thread if you want one. Otherwise the work runs in the background.

For a summary to resume later, use [checkpoint](../checkpoint/).

## How it works

The owner handles implementation, tests, review and fixes within the
permissions you already gave. A request to own the task adds no permission
to merge. In T3 Code the main agent watches a child’s pull request and sends
failures back to the owner.

## What you get

The lead reports what passed, links the work and flags any remaining decision.
See the full contract in
[SKILL.md](https://github.com/filipgutica/filip-stack/blob/main/skills/delegate-e2e/SKILL.md).
