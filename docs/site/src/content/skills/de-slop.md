---
related: [interface-design, simplify-pass]
---

## What it does

A helper with no imports might still be the entry point for an installed
command. A second Save button might be the only one you can reach when the
phone keyboard opens. A second agent looks for reasons to keep each candidate
before it counts toward the estimate.

## When to use it

Run it before planning a cleanup, before simplifying a product, or again after
a run of large changes. Name code, interface, or both, and bound the scope if
you want a smaller audit.

> Use $de-slop on the library and its example app. Show me which code could
> go, what might break and what changed since our last audit.

> Use $de-slop on checkout, from the cart through payment recovery. Show which
> steps we could remove and how to check that people can still correct an order.

## How it works

The audit needs web access for published examples and independent agents to
challenge findings. An interface audit also needs a browser and safe test data.
Reading every file or covering every state can take time. The report flags any
gaps, including roles or devices nobody could exercise.

## What you get

A code audit gives file locations, risk, checks to run and line estimates after
accounting for replacement code. An interface audit shows where each change
belongs, how many screens it reaches and what people could skip. Bugs and
reasons to keep things appear separately. The audit changes nothing.

See the [audit instructions](https://github.com/filipgutica/filip-stack/blob/main/skills/de-slop/SKILL.md).
