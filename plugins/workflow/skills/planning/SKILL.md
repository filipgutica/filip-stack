---
name: planning
description: Explore an engineering direction or create or revise a specification, PRD, ADR, implementation plan, or engineering ticket from repository evidence. Do not use for authorized implementation, ordinary prose editing, or quick opinions about a plan.
metadata:
  internal: true
---

# Planning

Produce one requested artifact or direction. Never automatically chain specifications, plans and tickets.

## Select one mode

- **Explore:** Compare material options and resolve decisions in conversation. Load no artifact template.
- **Specification:** Define behavior, boundaries, contracts, and observable outcomes in a specification, PRD, or ADR. Read [specification guidance](references/spec.md).
- **Implementation plan:** Define file-specific, independently verifiable changes from an approved direction. Read [plan guidance](references/plan.md).
- **Tickets:** Draft tracker tickets for owned, dependency-aware, verifiable outcomes. Read [ticket guidance](references/tickets.md).

Load only the reference for the selected mode. If an unclear output request would change the work, ask one focused question.

For a specification, plan, or ticket, also apply [technical prose guidance](../technical-writing/references/technical-prose.md) without changing the artifact's structure or decisions.

## Ground the result

1. Confirm outcome, users, constraints, exclusions and authority.
2. Inspect relevant code, tests, schemas, configuration, docs and tracker state.
3. Distinguish facts, decisions, assumptions and open questions. Surface tradeoffs before prescribing implementation.
4. Reuse suitable architecture and terminology. Cut unsupported components, speculative flexibility and unrelated cleanup.
5. Give each deliverable an observable completion signal.

Before proposing a test, apply [Engineering’s test-value check](../engineering/SKILL.md#check-test-value). Name the failure existing suites miss and the narrowest boundary that can catch it. Reuse existing coverage when it suffices.

Planning does not authorize code changes, commits, publishing, or tracker edits. Create or edit Jira or GitHub items only on request.

## Deliver the requested artifact

Return only the requested output in conversation. Persist it only when the user requests a file or destination. User and repository formats outrank defaults. Keep specifications about requirements and decisions, plans about implementation and verification.

Check whether an engineer could follow every instruction literally without confusion or wasted work.

For multiple repos or public contract changes, get an independent, uncoached critique. Verify findings, revise and have the reviewer recheck. Stop after a clean round or three rounds, reporting unresolved findings. Run requested councils or other final reviews only on the finished artifact.
