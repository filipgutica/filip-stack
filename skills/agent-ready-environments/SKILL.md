---
name: agent-ready-environments
description: Audit or set up a repository, or a body of engineering guidance, for how well it lets coding agents produce correct work without a human acting as the test suite. Use when starting a project, auditing an existing repository, auditing instruction files, skills, and review gates, or reviewing this skill after a model release or guidance change.
---

# Agent-ready environments

An agent stops when the work *looks* done [A1]. The environment decides whether
"looks done" and "is done" are the same thing.

The goal is **earned autonomy**: an environment where the agent checks its own
work, runs inside firm limits, and follows a workflow from task to reviewed
pull request, so a person steps in only for decisions that need one. Each gap
this skill finds is a place where a person still acts as the test suite or the
guardrail. Each fix moves that person to a sign-off.

Every pillar in this skill does one of three jobs:

- **Tell** the agent what it cannot see in the repository.
- **Check** the work with something that comes back red or green.
- **Bound** what the agent can touch, and who signs off.

Each pillar has a reference file with its sources, what good looks like, the
audit check, and anti-patterns; the pillar table links them. When a new model ships or a source changes, review
this skill with [maintenance.md](references/maintenance.md).

## Principles

Six principles say what the pillars are for. They are a lens on the pillars,
not extra pillars, and they add no score.

| Principle | Meaning | Pillars that serve it |
| --- | --- | --- |
| Discoverability | Information and context are easy to find | 4, 1 |
| Accessibility | Tools and capabilities are readily available to the agent | 6, 2 |
| Verifiability | Correctness can be established quickly and reliably | 2, 3, 5, 6 |
| Consistency | Predictable conventions and workflows | 1, 4 |
| Continuous improvement | Friction feeds back into systemic improvements | 8, audit step 5, [maintenance](references/maintenance.md) |
| Simplicity | Improvements do not introduce more complexity than they eliminate | 4, 5, 7 |

- **Continuous improvement** is the loop the existing mechanics run: a
  correction made twice becomes an instruction line (pillar 4), a repeated
  review finding that verifies a gap becomes a lint rule, test, or documented
  decision (audit step 5), and the decay test removes a line a newer model no longer needs.
- **Simplicity** is a test for every fix you propose. A fix must not add more
  to maintain than it removes: lines, hooks, rules, steps, or tools. Count the
  manual work and repeated decisions a fix removes, such as a person rerunning
  checks or reading every diff. When two fixes close the same gap, propose the
  one with less to maintain. When no fix passes, report the gap with no fix and
  say why. The test never drops a fix for an unenforced pillar 7 rule or for a
  gap the Autonomy section reports; there it picks the fix with the least to
  maintain.
- **Verifiability** moves a person's review from the code to the proof. Agents
  and tools check the code; a person checks the end result and key metrics
  (pillar 5).

## Who builds it, and when it acts

A person, or an agent at a person's request, builds the environment once and
grows it. This table follows one example workflow, a code change headed for a
pull request; each row says when it applies:

| Stage | What acts | Pillars |
| --- | --- | --- |
| Session start | The host loads the instruction files and skill descriptions it is configured to read | 4 |
| Every tool call | Sandbox, deny rules, and hooks allow or block | 7 |
| While working | The agent runs the check command and tests, and observes the seeded app when the change needs runtime verification | 2, 3, 6 |
| Before "done" | A configured `Stop` hook or the workflow runs the check command; a failure returns to the agent | 2, 3 |
| Pull request | Required CI reruns the checks; a fresh-context reviewer checks the diff against the spec and runs the angles it triggers; the pull request carries the proof: an end result, a reproducible run, and the key metrics the change can move | 2, 3, 5 |
| Merge, deploy, irreversible actions | A person signs off on the proof, per action or in advance with stated limits | 5, 7 |
| Guidance or model change | Evaluate the guidance against a no-guidance baseline | 8 |

Code shape (pillar 1) shapes every stage: it decides which example the agent copies.

Agents can build most of the environment: setup scripts, seed data, checks,
tests, hooks, and review configuration. A person decides what agents cannot:
what counts as done, the "never" rules, spend and turn caps, and who signs off.

## Durable and decaying guidance

Vendor guidance now separates advice that compensates for model weakness from
advice that gives the model something it cannot get for itself [A1, "What you
can stop doing"]. Invest in the durable column.

| Decaying: compensates for the model | Durable: gives the model what it cannot get |
| --- | --- |
| Emphasis, `IMPORTANT`, ALL CAPS | Facts that are not in the repository |
| "Think harder", "keep going", "don't be lazy" | A check that returns pass or fail |
| Architecture tours and file-layout descriptions | Deterministic enforcement of zero-exception rules |
| Aggressive context management | A running, observable, seeded environment |
| Delegating to a subagent "for a better answer" | An independent reviewer that did not see the author's reasoning |

This skill argues the following from that split; the vendors do not rank the
pillars themselves. As models read code better, documentation (pillar 4)
shrinks. No model improvement lets an agent observe an app it cannot start or
data that does not exist. So the reproducible environment (pillar 6) is the
most durable investment, followed by the static and test gates (pillars 2 and 3)
that make the work checkable.

## Placement: advisory or enforced

Guidance travels on two channels [A1]:

- **Advisory**: the prompt, `AGENTS.md` / `CLAUDE.md`, skills. The model weighs it and may decide it does not apply.
- **Enforced**: hooks, deny rules, the sandbox, the type checker, linters, required CI checks. Each runs at its action boundary (a tool call, a commit, a merge) whatever the model decides.

Four layers carry these channels, from the agent outward:

1. **Host and sandbox**: the coding tool and its harness decide what the agent can reach at all.
2. **Instruction files and skills**: advisory guidance.
3. **Hooks**: enforced at each tool call and when the agent tries to finish.
4. **Forge rules and required CI** (branch protection or rulesets on GitHub, GitLab, or similar): enforced at merge. With required checks on the commit being merged (including a review check, when review must block the merge), a required approval of the latest changes (stale approvals dismissed on push) or an advance authorization under pillar 7 that the rules enforce, no direct pushes, and no bypass for agent tokens, they physically stop code that fails its checks or skipped review from reaching the default branch, whoever wrote it. Production deploys need their own gate, such as deployment protection rules. A green check still misses behavior no test covers; pillars 3 and 5 address that.

Put the fast verification checks (tests, lint, type checks, complexity, coverage) behind one cheap local command, and name it in the instruction files. People run checks that cost them nothing, and an agent usually runs the command its instructions name. Hooks and required CI enforce it where no exception is acceptable.

Put each rule on the channel that matches its exceptions:

- A rule with zero exceptions is enforced. OpenAI reported the same move in early 2026: when documentation falls short, the rule becomes code [O1].
- An advisory line that keeps getting missed has one of two causes [A1]. Either it is a rule that cannot bend, so it becomes a hook or deny rule, or the file has grown long enough to bury it, so the file gets shorter. More emphasis fixes neither.
- A preference stays advisory. A large enforced set means preferences have leaked into it; every hook fires wrongly sometimes and someone maintains it [A1].
- An enforced check speaks to the agent. Error messages that state the fix let the agent repair its own work [O1, not yet confirmed by a current source].

## The pillars

| Score | Meaning |
| --- | --- |
| 0 | Absent, or no verified evidence |
| 1 | Present, not yet runnable as a whole: a documented policy, script, or partly working mechanism, with some level-2 criterion unmet or unverified |
| 2 | Runnable: the pillar's Observable audit check is met on runnable evidence (see Evidence). Only pillar 6 requires a fresh checkout |
| 3 | Enforced and measured: it blocks the action it guards (a required check blocks merge; a hook blocks the tool call), and its results are tracked over at least 20 runs or 30 days |
| N/A | Does not apply to this repository; give a one-line reason |

Scoring rules:

- A pillar's score is the highest level whose criteria all verified evidence meets. An unverified check cannot lift a pillar to a level; list it under Unverified.
- Level 2 needs the pillar's Observable audit check, met on runnable evidence. Level 3 also needs that check to block its action and to be tracked over time, as defined above. Reference-file Audit check bullets diagnose the Top gap; they gate a level only where that reference says so.
- When a pillar covers several artifacts (files, skills, or review angles), score the weakest applicable artifact. A missing artifact that the Observable audit check needs keeps the pillar below level 2; it does not by itself score the pillar 0.
- Optional CI that fails loudly but does not block merge is level 2, not 3.
- Mark a pillar N/A when it does not apply, and leave it out of totals. When a pillar applies only in part, score the parts that apply and name the checks you dropped.
- In the Report, `Channel` describes the proposed fix, not the current state.

| # | Pillar | Job | Observable audit check |
| --- | --- | --- | --- |
| [1](references/pillar-1-code-shape.md) | Code shape: reuse, ownership, data flow, one pattern per job | Tell | Each decision in three recent features is made in one place; boundary and duplication tools pass |
| [2](references/pillar-2-static-gates.md) | Static gates: types, lint, dead code, complexity, duplication | Check | One command runs every static gate locally, and CI runs the same command; clean `main` is green; suppressions are counted |
| [3](references/pillar-3-test-gates.md) | Test gates with signal: layered, no duplicate or low-signal tests | Check | A single test file runs with one command; a sample of tests each maps to one contract and one credible regression |
| [4](references/pillar-4-documentation.md) | Documentation: a map, decisions, workflows, glossary | Tell | Every always-loaded line passes the two-question test or the decay test; every documented command runs |
| [5](references/pillar-5-review-gates.md) | Review gates chosen by risk | Check | Each review angle has a trigger, runs read-only in fresh context, and its findings are verified before they are fixed |
| [6](references/pillar-6-reproducible-environment.md) | Reproducible environment: one command, seeded, observable | Check | A fresh worktree, inside the agent's own sandbox, reaches a seeded, healthy, running app with one command; two worktrees run at once without collisions |
| [7](references/pillar-7-bounded-autonomy.md) | Bounded autonomy | Bound | Every "never" rule is a deny rule, hook, sandbox limit, or forge rule; unattended runs have turn or spend caps and a named sign-off on the result |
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

For kind 1, record the sandbox configuration you ran under (host, sandbox
mode, notable deny rules), so a failure can be traced to the repository or to
the auditor's machine.

A failed fresh setup is scored once, in pillar 6. Other pillars can still reach
level 2 on kind 2 evidence, or on a local run with dependencies supplied
another way, labelled as such.

A read-only audit uses kinds 2 to 4 and lists the local runs it skipped.
Required checks, branch rules, and review history need read access to the
forge API (for example `gh api`). Without it, mark them unverified.

### New project

Gates are cheapest to add at zero lines of code.

1. Pillar 6: a one-command setup, run, and teardown with a seed script and a health check. Prove it inside the agent's sandbox.
2. Pillars 2 and 3: strict types, lint, dead-code and boundary tools, and a test runner with a single-file command, all behind one `check` command that CI also runs and requires.
3. Pillar 7: deny rules and sandbox limits for every "never" rule.
4. Pillar 4: a short `AGENTS.md` with the commands from steps 1 and 2. Add lines only after the agent has to be corrected twice [A1, O3].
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
3. List every "always" or "never" rule that is advisory only. Each is a placement defect or a preference worded too strongly.
4. Find caches: lines that restate the directory layout, `package.json` scripts, or config. Keep the verification commands [A1] and lines whose lookup is expensive.
5. Find duplicated meanings across files.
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

**Autonomy** states, from verified workflow and authorization evidence:

- How far an agent can carry a change in this repository without a person, by the stages above, and the first stage where it stops.
- For each stop, whether it is a verified gap or a sign-off the owner chose (merge, deploy, irreversible actions). A gap is anything that makes a person step in where a gate could, for example a check the agent cannot run (an app that does not start in its sandbox), an agreed rule with no enforcement (a protected path with no deny rule), or a missing decision (an unattended run with no named sign-off). A missing decision has a `Person` owner. Keep chosen sign-offs as policy. Authorizing them in advance is an option for the owner under pillar 7, not a fix.
- For a verified gap, the fix that unlocks the next stage, and its owner. When the first stop is a chosen sign-off, report that policy as the stopping point, with no fix.
- A chosen sign-off checks proof, not code. When pull requests carry no proof (an end result, a reproducible run, and the key metrics the change can move), report a verified gap at the pull request stage with an `Agent` owner, whether or not the person who signs off reads the diff. The sign-off itself stays policy.

Mark any stop you could not verify as unverified. The fix list keeps its blast-radius order.

Order fixes by blast radius first: any unenforced pillar 7 rule (secrets,
protected paths, irreversible actions) comes first, together with any defect
that can hide such a rule from the agent, such as instructions cut off by a
size limit. Then order by durability (6, 3, 2, 5, 1, 8, 4), then by cost.

## Sources

The current model generation is the Claude 5.5 family (with Fable 5.1) and
GPT-6.x (6.2 Sol, 6 Luna, 6.2 Astra). Vendor sources are primary unless marked
otherwise. In the pillar references, the *Why* paragraphs cite sources.
*Good looks like* and *Audit check* are practitioner synthesis unless a source
key appears. The principles, the 0–3 rubric, the fix order, and the durability ranking are this skill's
synthesis, not vendor guidance. A source marked *predates the current model generation* only
corroborates; a claim it alone supports needs a current source or the decay
test in [maintenance.md](references/maintenance.md).

- **[A1]** Anthropic, *Best practices for Claude Code*. <https://code.claude.com/docs/en/best-practices> Verified 2026-11-01.
- **[A2]** Anthropic Engineering, *Effective context engineering for AI agents*, 2025-09-29. Predates the current model generation. <https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents> Verified 2026-11-01.
- **[A3]** Anthropic Engineering, *Effective harnesses for long-running agents*, 2025-11-26. Predates the current model generation. <https://www.anthropic.com/engineering/effective-harnesses-for-long-running-agents> Verified 2026-11-01.
- **[A4]** Anthropic, *Skill authoring best practices*. <https://platform.claude.com/docs/en/agents-and-tools/agent-skills/best-practices> Verified 2026-11-01.
- **[A5]** Anthropic, *Claude Code skills: Run and verify your app*. <https://code.claude.com/docs/en/skills> Verified 2026-11-01.
- **[O1]** OpenAI (Ryan Lopopolo), *Harness engineering: leveraging Codex in an agent-first world*, February 2026. <https://openai.com/index/harness-engineering/>. Predates the current model generation. Verified 2026-11-03.
- **[O3]** OpenAI, *Codex best practices* (covers GPT-6.2 Sol, GPT-6 Luna, GPT-6.2 Astra). <https://learn.chatgpt.com/guides/best-practices> Verified 2026-11-17.
- **[O2]** OpenAI, *Codex: AGENTS.md*. <https://learn.chatgpt.com/docs/agent-configuration/agents-md> Verified 2026-11-01.
- **[S1]** Agentic AI Foundation (Linux Foundation), *AGENTS.md*. <https://agents.md/> Verified 2026-11-01.
- **[G1]** GitHub, *Customize the agent environment* (Copilot). <https://docs.github.com/en/copilot/how-tos/use-copilot-agents/coding-agent/customize-the-agent-environment> Verified 2026-11-01.
