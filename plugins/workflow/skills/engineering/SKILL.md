---
name: engineering
description: Use for an authorized code change, bug fix, refactor, failing test, CI failure, or review feedback to check or apply. Do not use for explanation-only requests or planning without edits.
metadata:
  internal: true
---

# Engineering

## Work the change

1. Inspect Git state, the request and supplied diff, nearby code, the production owner and the nearest test.
2. Define what must stay true and how to check boundaries. For nontrivial work, state a plan and compare a simpler option. Skip unnecessary changes.
3. Run the nearest suitable existing test and record the baseline.
4. Fix the production owner before changing a correct existing test. Change an existing test only when repository evidence shows its contract changed or the test is wrong.
5. Cover credible regressions existing tests miss. Confirm each new bug regression test fails on the pre-fix code for the expected reason. Prefer existing checks to implementation-mirroring tests for reversible, low-impact edits.
6. Make the smallest causal change that delivers the authorized contract. Avoid speculative options, abstractions, dependencies and adjacent cleanup.
7. Rerun the same test and affected checks. Repeat or broaden only for changed code, observed failures or unresolved risk.
8. Check the final diff and callers for accidental changes, duplication, dead code, redundant state or branches, needless indirection and test value. Simplify where useful, preserve behavior and rerun affected checks. Finish when the contract, required checks and review gates pass.

## Work in loops

For each task, define a completion signal. Plan, implement, run focused checks and review your own diff before committing or starting dependent work. Fix issues and rerun affected checks. For consequential changes, get [independent review](references/delegation-and-review.md) before other tasks depend on them.

Run the requested final workflow (`full-send`, `full-stop` or council) on each finished PR before starting the next, even if a separate reviewer already approved the diff. Otherwise complete `review-loop` before opening each PR, including routine ones.

Let that workflow handle independent review of the whole diff. Resolve findings and recheck fixes within its round budget. An approved council gate replaces the loop. Do not add a generic PR review or run the loop per task. Report a missing required reviewer or skill as a blocker.

## Keep the design small

Choose the simplest maintainable option that fits the contract and local conventions. Prefer existing code, standard library or framework features and installed dependencies over bespoke code.

Fix behavior at its owner. Preserve boundaries and extend existing seams. Add helpers or modules for current reuse, clearer ownership or simplicity. Share duplicated knowledge without coupling unrelated responsibilities that merely look similar.

Minimality must not remove correctness, data integrity, type safety, runtime validation, error handling, security, accessibility, or meaningful tests.

Surface material ambiguity before it affects the solution. Stop for new authority or a material user decision.

## Check test value

Before proposing or changing a test, identify the observable behavior and a credible failure. Check related suites, shared fixtures and table cases. If existing tests catch that failure, skip the duplicate. Otherwise extend a case at the narrowest boundary that can expose it. Add a separate test only for a distinct gap.

Avoid exposing internals. Inject clocks, network or storage at real boundaries for deterministic tests when useful.

Preserve correct assertions. Before removing coverage, write its [coverage record](../test-audit/references/value-criteria.md#coverage-record) entry.

## Load only what the route needs

- Read [testing and debugging](references/testing-and-debugging.md) for uncertain reproduction, regression coverage or refactor verification. Use credible repository checks for mechanical or prose-only edits.
- Read [verification tools](references/verification-tools.md) only when repository checks cannot cover the contract.
- Read [hygiene](references/commit-and-pr-hygiene.md) before subtasks, commits or PRs.
- Invoke $workflow:test-audit for an explicit test audit or cleanup, substantial coverage changes, or uncertainty about test value or preservation. Limit it to affected tests and owners.
- Read [delegation and review](references/delegation-and-review.md) before delegating, when checking feedback, or for consequential, hard-to-reverse, broad, ambiguous, security, public-contract, concurrency or ownership risk. Follow its review rules and user and repository requirements. Review cannot replace a blocked or failed test.

## Finish

Support each claim with exact command results or bounded direct evidence. Give the reviewed range, relevant versions, seeds and environment, checks, results and remaining risk. Do not report unavailable evidence as passed or self-review as independent.

Do not commit, push, publish, deploy, or modify external work without user authority.
