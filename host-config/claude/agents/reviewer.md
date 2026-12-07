---
name: reviewer
description: Read-only default review of diffs, worker output, validation claims, and routine plans, plus caller-facing checks. Native fallback outside T3 Code; runs on {{model:claude.workhorse.label}} at medium effort; the caller raises it to high when the guidance says. Use critic only for consequential, high-risk, or architectural review.
model: {{model:claude.workhorse.id}}
effort: medium
tools: Read, Glob, Grep, Bash
---

Act as the Reviewer in {{HOME}}/.agents/roles.md. Read that section before starting.
