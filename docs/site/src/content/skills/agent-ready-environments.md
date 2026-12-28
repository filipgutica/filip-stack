---
related: [pr-review-churn, test-audit]
---

## What it does

Give the skill a repository or a new project. The agent checks eight **pillars**: code structure, static
checks, tests, documentation, review, a runnable environment, agent limits, and
evaluated guidance. It scores each pillar on verified evidence and ranks the
fixes. You get a score table, prioritized fixes, and a list of unverified
checks. The
[Agent-ready environments lesson](../../agent-ready-environments/) explains why
each pillar matters.

## When to use it

Install the skill, then ask for an audit or setup:

> Audit this repository for agent readiness. Read-only, please.

Use it when starting a project or auditing a repository, including its
documentation and review gates. To check the wording of instruction files and
skills against the labs' current advice, use
[guidance-audit](../guidance-audit/).

Required checks, branch rules, and review history need code-host API access,
such as `gh api`. Without it, they stay unverified.

## How it works

Each pillar scores from 0 (absent or no verified evidence) to 3 (enforced and
tracked over at least 20 runs or 30 days) on verified evidence only. The
lesson's [score ladder](../../agent-ready-environments/#scoring) defines each
level, and inapplicable pillars are `N/A`.

Six principles explain what the pillars are for: discoverability,
accessibility (tools and capabilities readily available), verifiability,
consistency, continuous improvement, and simplicity. They add no score.
Simplicity is a test for every proposed fix: it must not add more to maintain
than it removes. It never drops the fix for a safety rule or an Autonomy gap.

A read-only audit uses CI results and source inspection and lists skipped local
runs. It separates **advisory** guidance (rules a model may skip) from
**enforced** checks (hooks, deny rules, and required CI). It shows where a
safeguard works, where it falls short and what remains unverified. For example,
a hook that blocks a shell command may leave the same action open through an API.

The audit traces expected results to requirements or trusted examples and
checks that the inputs reflect real use. For repeated mistakes, it checks the cause. It can suggest a test,
a lint rule or a short explanation of a missing decision.

[SKILL.md](https://github.com/filipgutica/filip-stack/blob/main/skills/agent-ready-environments/SKILL.md)
has the criteria, audit modes, and evidence rules.

## What you get

- Evidence and a table of scores, gaps, fixes, advisory or enforced
  channels, and whether an agent or a person owns each fix.
- How far an agent can carry a change today and where it first stops. A
  verified gap gets the fix that unlocks the next stage; a sign-off the team
  chose is reported as policy.
- Whether pull requests carry proof a person can check without reading the
  diff: an end result, a reproducible run, and the key metrics the change can
  move.
- Fixes ordered by blast radius (secrets and irreversible actions), durability,
  then cost.
- Unverified checks, what they need, and where the skill was hard to apply.
