---
name: review
description: Use when asked to review an exact code change or existing artifact read-only. Leave implementation self-review to Engineering. Exclude tickets, plans, quick risk or status questions, review feedback and walkthroughs.
metadata:
  internal: true
---

# Review

This route is read-only. It does not authorize fixes, file edits, commits, pushes, publication, external comments or acceptance.

## Select the subject

Confirm one exact subject before inspection. Verify its identity, ancestry or source.

- Working tree relative to `HEAD`
- Branch from verified merge base to head
- PR between verified base and head commits
- Commit or commit range
- Artifact path and relevant version or source

Report dirty or unrelated changes outside the range separately. If scope remains unclear, state the limitation and ask only if the answer changes the review.

## Review the contract

1. Read the request, acceptance criteria and declared source of truth. Read applicable user, global and repository instructions (such as `AGENTS.md` or `CLAUDE.md`) and check the change against their relevant requirements.
2. Inspect every changed file in scope. Trace affected behavior to its owner. Read tests, types, configuration, docs and callers that could change the conclusion. When the change edits CI workflows, triggers, matrices, caches, artifacts or runners, read [CI cost](../engineering/references/ci-cost.md).
3. Check changed tests for observable behavior, credible failures and distinct coverage. For removals, establish remaining proof or why the contract is obsolete. Invoke $workflow:test-audit when requested, when coverage changes are substantial, or when test value or preservation is uncertain. Keep it read-only within this range.
4. Run the narrowest appropriate checks once, including available complexity, dead-code and duplication analysis. Repeat only for new evidence, corrected scope, environment changes or newly discovered failures. Report blocked, rejected, timed-out or unavailable checks as limitations.

## Finish

State the subject, checks and exact results, and limitations for every review. Separate confirmed findings from inferences and unknowns. Skip style preferences, stale assumptions and unsupported scope expansion.

Order findings by impact. Give path and line or command evidence, affected contract, practical consequence and a precise next action for an authorized implementer. If none, say the inspected evidence supports no findings.

State whether the review was independent under [delegation and review](../engineering/references/delegation-and-review.md). Use Engineering for authorized corrections. Honor existing authorization without asking again.
