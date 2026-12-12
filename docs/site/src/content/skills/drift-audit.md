---
related: [simplify-pass, review]
---

## What it does

If you started today, would you build it the same way? The agent compares
what you have with a simpler alternative, including what you'd lose and
what it would cost to switch.

## When to use it

Use this manual-only skill when a series of reasonable changes has made
the project harder to work on, or when the numbers look good but users
still struggle.

Run `/drift-audit` (or `$drift-audit` in Codex) for the current project.
Name an area to narrow the audit.

> /drift-audit Can new hires get a working development environment without help?

## How it works

Suppose your dashboard says 99% of new hires finish setup. The agent checks
what increments that counter. If it fires when the installer starts, the
dashboard can't tell you who got the app running. The first useful change
might be to measure a successful first run before rebuilding the installer.

The same question applies to agents. Can an agent follow the setup guide,
start the app and check that it works, or does someone still have to try it
for them?

[SKILL.md](https://github.com/filipgutica/filip-stack/blob/main/skills/drift-audit/SKILL.md)
has the exact audit rules.

## What you get

A read-only report in the conversation. It leads with whether you're on
track, shows the evidence for each finding, and explains what to keep and
why. It flags what remains unverified and recommends the smallest worthwhile
next step, which can be to leave things alone.
