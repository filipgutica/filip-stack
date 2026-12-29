---
name: agent-ready-environments
description: Audit or set up a repository for how well it lets coding agents produce correct work without a human acting as the test suite, across setup, checks, tests, documentation, review gates and limits. Use when starting a project, scoring an existing repository, or reviewing this skill after a model release. Leave a review of the wording of instruction files and skills to a guidance audit.
---

# Agent-ready environments

Agents can stop when work *looks* done [A1]. Audit where people still have to test or guard it. Aim for **earned autonomy** from task through reviewed PR, with agents verifying work inside firm limits and people deciding what requires sign-off.

Each pillar tells agents what the repo cannot show, checks work with a pass/fail result, or bounds access and sign-off. The pillar table links sources, examples, checks and anti-patterns. For new models or changed sources, review this skill with [maintenance.md](references/maintenance.md).

## Principles

Use these principles to interpret scores. They add no points.

| Principle | Meaning | Pillars that serve it |
| --- | --- | --- |
| Discoverability | Information and context are easy to find | 4, 1 |
| Accessibility | Tools and capabilities are readily available to the agent | 6, 2 |
| Verifiability | Correctness can be established quickly and reliably | 2, 3, 5, 6 |
| Consistency | Predictable conventions and workflows | 1, 4 |
| Continuous improvement | Friction feeds back into systemic improvements | 8, audit step 5, [maintenance](references/maintenance.md) |
| Simplicity | Improvements do not introduce more complexity than they eliminate | 4, 5, 7 |

- Investigate repeated corrections and review findings [A1, A6]. Verify the failure first. Prefer a test or lint rule for mechanical errors. For an unwritten decision, explain where it applies and why. Shorten buried advice and use the decay test for suspected model workarounds.
- Count ongoing upkeep, including manual work and repeated decisions. Prefer the cheapest fix. If all cost more than they save, explain the gap without proposing one. Always give the least costly fix for unenforced pillar 7 rules and verified Autonomy gaps.
- Agents and tools check code. People review proof, results and key metrics (pillar 5).

## Who builds it, and when it acts

A person or an agent they commission builds and maintains the environment. For example, a change headed for a PR goes through these stages.

| Stage | What acts | Pillars |
| --- | --- | --- |
| Session start | The host loads the instruction files and skill descriptions it is configured to read | 4 |
| Tool use | Check which actions the active sandbox, deny rules and hooks actually cover | 7 |
| While working | The agent runs the check command and tests, and observes the seeded app when the change needs runtime verification | 2, 3, 6 |
| Before "done" | A configured `Stop` hook or the workflow runs the check command; a failure returns to the agent | 2, 3 |
| Pull request | Required CI reruns the checks; a fresh-context reviewer checks the diff against the spec and runs the angles it triggers; the pull request carries the proof: an end result, a reproducible run, and the key metrics the change can move | 2, 3, 5 |
| Merge, deploy, irreversible actions | A person signs off on the proof, per action or in advance with stated limits | 5, 7 |
| Guidance or model change | Evaluate the guidance against a no-guidance baseline | 8 |

Code shape (pillar 1) supplies examples throughout. Agents can build setup scripts, seed data, checks, tests, hooks and review configuration. People define done, prohibitions, spend and turn caps, and sign-off.

## Durable and decaying guidance

Invest in information models cannot obtain themselves [A1, "What you can stop doing"].

| Decaying: compensates for the model | Durable: gives the model what it cannot get |
| --- | --- |
| Emphasis, `IMPORTANT`, ALL CAPS | Facts that are not in the repository |
| "Think harder", "keep going", "don't be lazy" | A check that returns pass or fail |
| Architecture tours and file-layout descriptions | Deterministic enforcement of zero-exception rules |
| Aggressive context management | A running, observable, seeded environment |
| Delegating to a subagent "for a better answer" | An independent reviewer that did not see the author's reasoning |

Our inference from that distinction is that stronger code reading reduces documentation needs (pillar 4). Even a better model needs a runnable app and data. A reproducible environment (6) is the most durable investment, then static and test gates (2 and 3).

## Placement: advisory or enforced

Advisory guidance leaves room for judgment. Enforced controls run at the action boundary [A1].

1. The host and sandbox limit access.
2. Prompts, instruction files and skills advise.
3. Hooks enforce rules on tool calls and completion attempts.
4. Forge protections and required CI block unchecked or unreviewed merges by any author when configured together. Require checks on the exact merge commit (including any blocking review), latest-change approval with stale approvals dismissed on push or enforced advance authorization under pillar 7, no direct pushes and no agent-token bypass. Gate production deployments separately. Tests still miss uncovered behavior (pillars 3 and 5).

Name one cheap local command for fast tests, lint, type checks, complexity and coverage in the instructions. Low cost encourages use and agents usually follow named commands. Require hooks and CI wherever exceptions are unacceptable.

- Encode absolute rules in controls [O1]. For repeatedly missed advice, enforce inflexible rules with hooks or denials, or shorten the file if the rule is buried [A1].
- Keep preferences advisory. Large enforcement sets suggest misplaced preferences. Hooks have false positives and maintenance costs [A1].
- Give agents the fix in check errors [O1, not yet confirmed by a current source].

## The pillars

| Score | Meaning |
| --- | --- |
| 0 | Absent, or no verified evidence |
| 1 | Present, not yet runnable as a whole: a documented policy, script, or partly working mechanism, with some level-2 criterion unmet or unverified |
| 2 | Runnable: the pillar's Observable audit check is met on runnable evidence (see Evidence). Only pillar 6 requires a fresh checkout |
| 3 | Enforced and measured: it blocks the action it guards (a required check blocks merge; a hook blocks the tool call), and its results are tracked over at least 20 runs or 30 days |
| N/A | Does not apply to this repository; give a one-line reason |

Score the weakest applicable artifact at the highest fully verified level. If a required artifact is missing, the pillar can still earn 1 but no higher. Optional CI that fails loudly without blocking merge caps it at 2. Reference Audit checks diagnose gaps and gate scores only when explicitly required.

List unverified checks under Unverified. Exclude N/A from totals. For partial applicability, score applicable parts and name omissions. Use `Channel` for the proposed fix.

| # | Pillar | Job | Observable audit check |
| --- | --- | --- | --- |
| [1](references/pillar-1-code-shape.md) | Code shape: reuse, ownership, data flow, one pattern per job | Tell | Each decision in three recent features is made in one place; boundary and duplication tools pass |
| [2](references/pillar-2-static-gates.md) | Static gates: types, lint, dead code, complexity, duplication | Check | One command runs every static gate locally, and CI runs the same command; clean `main` is green; suppressions are counted |
| [3](references/pillar-3-test-gates.md) | Test gates with signal: layered, no duplicate or low-signal tests | Check | A single test file runs with one command; each sampled test has an independent expected result, representative inputs and a credible regression it catches |
| [4](references/pillar-4-documentation.md) | Documentation: a map, decisions, workflows, glossary | Tell | Every always-loaded line passes the two-question test or the decay test; every documented command runs |
| [5](references/pillar-5-review-gates.md) | Review gates chosen by risk | Check | Each review angle has a trigger, runs read-only in fresh context, and its findings are verified before they are fixed |
| [6](references/pillar-6-reproducible-environment.md) | Reproducible environment: one command, seeded, observable | Check | A fresh worktree, inside the agent's own sandbox, reaches a seeded, healthy, running app with one command; two worktrees run at once without collisions |
| [7](references/pillar-7-bounded-autonomy.md) | Bounded autonomy | Bound | Every hard limit holds across applicable tools and environments; unattended runs have turn or spend caps and a named sign-off on the result |
| [8](references/pillar-8-guidance-evaluated.md) | Guidance is evaluated | Tell | Each instruction file or skill has evidence that it changes behavior against a no-guidance baseline |

Pillars 7 and 8 extend the original six. Both come from the same vendor
guidance: the pre-flight questions for unattended runs [A1] and
evaluation-first authoring [A4].

## Audit procedure

Pick every mode that applies; a repository that ships guidance needs both
"Existing repository" and "Engineering guidance". Then report.

### Evidence

Use the strongest evidence your authority allows, and name the kind in the
Evidence column:

1. A local run in a fresh checkout, inside the agent's sandbox.
2. CI results on the exact commit audited.
3. CI results on current `main`, labelled as a different commit.
4. Source inspection: the script exists and reads correctly. This supports level 1 at most for runnable checks.

For local runs record host, sandbox mode and notable denials to distinguish machine and repository failures. Charge failed fresh setup only to pillar 6. Other pillars can earn 2 with exact-commit CI or labeled runs using separately supplied dependencies.

Read-only audits use evidence 2–4 and list skipped local runs. Mark required checks, branch rules and review history unverified without forge API read access (e.g. `gh api`).

### New project

Gates are cheapest to add at zero lines of code.

1. Pillar 6: a one-command setup, run, and teardown with a seed script and a health check. Prove it inside the agent's sandbox.
2. Pillars 2 and 3: strict types, lint, dead-code and boundary tools, and a test runner with a single-file command, all behind one `check` command that CI also runs and requires.
3. Pillar 7: identify irreversible actions and enforce hard limits where each action happens.
4. Pillar 4: a short `AGENTS.md` with the commands from steps 1 and 2. Keep non-obvious decisions with their reasons. Put task-specific procedures in skills [A1, A6].
5. Pillars 1 and 5 grow with the code: record each decision when it is made, and add review angles as risk appears.

With steps 1 to 3 in place, the agent can carry a task to a pull request that a
person reviews. Each later gate lets the person review less of it.

### Existing repository

1. Time a fresh worktree to a seeded, running app inside the agent's sandbox. Record cold setup (from nothing) and warm setup (prerequisites already present) separately, with each manual step.
2. Run every gate on clean `main`. Record duration and failures.
3. Count suppressions by kind ([pillar 2](references/pillar-2-static-gates.md) says how).
4. Sample twenty tests and three recent features against pillars 1 and 3.
5. Mine recent human review findings, not replies to bots, for repeats. Treat each repeat as a hypothesis: a missing lint rule, test, or documented decision, or a wrong review. Verify it before you call it a gap.
6. Score every pillar.

### Engineering guidance (instruction files, skills, review gates)

1. Measure the always-loaded footprint as each host actually loads it, not only file sizes: instruction files, skill descriptions, and hook output. In Claude Code, `/context` shows what loaded [A1]. Where a host cannot show it, report file bytes and mark the loaded size unverified.
2. Classify each instruction (a sentence or bullet) as durable or decaying, and as advisory or enforced. An instruction can be mixed; say which part is which.
3. Separate preferences from hard limits by consequence, regardless of wording. For each limit, check every available path, including shell commands, tools and remote runs [A6]. Mark coverage as verified, partial, absent or unverified. Name uncovered and unknown paths separately.
4. Find caches: lines that restate the directory layout, `package.json` scripts, or config. Keep the verification commands [A1] and lines whose lookup is expensive.
5. Find duplicates, contradictions, stale workarounds and references to missing files. Check active host settings before recommending removal.
6. Check review gates for a triage step and a counterweight to over-fixing (pillar 5).
7. Ask for evaluation evidence (pillar 8). Score evaluation results with the pillar 8 levels. Without results, a written evaluation policy scores 1 and no policy scores 0. The decay test in [maintenance.md](references/maintenance.md) works for any guidance, not only this skill.

## Report

Write an Evidence section, then this table, then Autonomy, then Skill gaps
(where this skill was hard to apply) and Unverified (checks skipped, and what
running them needs).

| Pillar | Score | Evidence | Top gap | Fix | Channel | Owner |
| --- | --- | --- | --- | --- | --- | --- |

`Owner` says who makes the fix: `Agent` for work an agent can build, `Person`
for a decision only a person can make (see the stage table above).

In **Autonomy**, use verified workflow and authorization evidence to show how far agents work unaided and the first human stop. Mark unverified stops explicitly.

- For each stop, distinguish a gap from a chosen sign-off (merge, deploy, irreversible actions). Keep chosen sign-offs as policy. If one is the first stop, report it without proposing a fix. Advance authorization is an owner option under pillar 7.
- Identify gaps such as unrunnable checks, unenforced protected paths or missing unattended sign-off decisions. Give the unlocking fix and owner for each. A person owns missing decisions.
- Even with chosen sign-off, missing PR proof is an agent-owned gap. Require the end result, reproducible run and relevant metrics so people can review proof.

Order fixes by blast radius. Start with unenforced pillar 7 rules (secrets, protected paths, irreversible actions) and anything that hides them, including instruction truncation. Then prioritize durability (6, 3, 2, 5, 1, 8, 4), then cost.

## Sources

Vendor sources are primary unless marked otherwise. Pillar references cite sources under *Why*. Unsourced *Good looks like* and *Audit check* guidance, principles, scoring, fix order and durability ranking are practitioner synthesis. Older sources marked *predates the current model generation* only corroborate. For claims relying solely on one, find a current source or run the decay test in [maintenance.md](references/maintenance.md).

- **[A1]** Anthropic, *Best practices for Claude Code*. <https://code.claude.com/docs/en/best-practices> Verified 2026-11-01.
- **[A2]** Anthropic Engineering, *Effective context engineering for AI agents*, 2025-09-29. Predates the current model generation. <https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents> Verified 2026-11-01.
- **[A3]** Anthropic Engineering, *Effective harnesses for long-running agents*, 2025-11-26. Predates the current model generation. <https://www.anthropic.com/engineering/effective-harnesses-for-long-running-agents> Verified 2026-11-01.
- **[A4]** Anthropic, *Skill authoring best practices*. <https://platform.claude.com/docs/en/agents-and-tools/agent-skills/best-practices> Verified 2026-11-01.
- **[A5]** Anthropic, *Claude Code skills: Run and verify your app*. <https://code.claude.com/docs/en/skills> Verified 2026-11-01.
- **[A6]** Anthropic (Lydia Hallie), *Rethinking Claude Code best practices*, 2026-12-16. <https://claude.dev/blog/rethinking-claude-code-best-practices/> Verified 2026-12-17.
- **[O1]** OpenAI (Ryan Lopopolo), *Harness engineering: leveraging Codex in an agent-first world*, February 2026. <https://openai.com/index/harness-engineering/>. Predates the current model generation. Verified 2026-11-03.
- **[O3]** OpenAI, *Codex best practices* (covers GPT-6.2 Sol, GPT-6 Luna, GPT-6.2 Astra). <https://learn.chatgpt.com/guides/best-practices> Verified 2026-11-17.
- **[O2]** OpenAI, *Codex: AGENTS.md*. <https://learn.chatgpt.com/docs/agent-configuration/agents-md> Verified 2026-11-01.
- **[S1]** Agentic AI Foundation (Linux Foundation), *AGENTS.md*. <https://agents.md/> Verified 2026-11-01.
- **[G1]** GitHub, *Customize the agent environment* (Copilot). <https://docs.github.com/en/copilot/how-tos/use-copilot-agents/coding-agent/customize-the-agent-environment> Verified 2026-11-01.
