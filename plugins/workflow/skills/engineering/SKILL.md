---
name: engineering
description: Use for an authorized code change, bug fix, refactor, failing test, CI failure, or review feedback to check or apply. Do not use for explanation-only requests or planning without edits.
metadata:
  internal: true
---

# Engineering

## Work the change

1. Inspect Git state, the request, the diff, the production owner, callers and tests. Pause affected work for missing authority or a material user decision. For nontrivial work, state a plan and compare a simpler option.
2. Before editing, define each task's observable outcome and what must stay true. Identify a plausible wrong result that could still pass the suite. Run the nearest suitable test and record the baseline. Cover gaps before changing behavior where practical.
3. Fix the production owner before changing a correct existing test. Change a test only with evidence that its contract changed or the test is wrong. Confirm each new bug regression test fails on the pre-fix code for the expected reason.
4. Make the smallest authorized change. Avoid speculative options, dependencies and unrelated cleanup. Rerun the same test and affected checks. Verify the outcome through the real user flow or service boundary when existing tests do not reach it. Broaden checks only for requirements, observed failures or remaining risk. Benchmark only when asked or when performance is the goal. Check hard-to-reproduce bugs and risky changes as much as the risk needs.
5. Before committing or starting dependent work, check the diff and callers once for scope drift, duplication, needless complexity and test value. Reuse that check until the code changes, and passing results until the code or environment changes. Fix in-scope issues and rerun affected checks. Run a required full suite once, at the end of the change. Get an early [independent review](references/delegation-and-review.md) only for a security or one-way-door design.

## Review each PR

Run the requested final workflow (`full-send`, `full-stop` or council) on each finished PR before starting the next, even if a separate reviewer already approved the diff. Otherwise follow the user's review rules. Without any, run one `review-loop` before opening a PR, and none for docs, comments or added tests without agent instructions or test PRs that will close unmerged.

That workflow reviews the whole diff and owns the round limits. Do not add a generic PR review or run it per task. Report a missing required reviewer or skill as a blocker.

## Keep the design small

Choose the simplest maintainable option that fits the contract and local conventions. Prefer existing code, standard library or framework features and installed dependencies over bespoke code.

Fix behavior at its owner. Preserve boundaries and extend existing seams. Add helpers or modules for current reuse, clearer ownership or simplicity. Share duplicated knowledge without coupling unrelated responsibilities that merely look similar.

Minimality must not remove correctness, data integrity, type safety, runtime validation, error handling, security, accessibility, or meaningful tests.

- Preserve public APIs, exported types and visible behavior unless the task changes that contract. Then update consumers and tests.
- Make types match runtime. Avoid `any`, unsafe casts and suppressed type errors.
- Validate input once, at the boundary. Skip an inner guard for a case the boundary schema rejects and a test covers. Fix the schema or type instead.
- Add a dependency only when existing tools fall short, and only to the workspace that needs it. Never edit a lockfile by hand.
- Prefer a parameter object for three or more parameters, optional parameters or configuration.

## Check test value

Before proposing or changing a test, derive the expected result from the agreed behavior, independently of the implementation. Choose realistic inputs and a credible failure. Check related suites, shared fixtures and table cases. If existing tests catch that failure, skip the duplicate. Otherwise extend a case at the narrowest boundary that can expose it. Add a separate test only for a distinct gap.

Avoid exposing internals. Inject clocks, network or storage at real boundaries for deterministic tests when useful.

Preserve correct assertions. Before removing coverage, write its [coverage record](../test-audit/references/value-criteria.md#coverage-record) entry.

## Load only what the route needs

- Read [testing and debugging](references/testing-and-debugging.md) for acceptance checks, uncertain reproduction, regression coverage or refactor verification. Use credible repository checks for mechanical or prose-only edits.
- Read [verification tools](references/verification-tools.md) only when repository checks cannot cover the contract.
- Read [hygiene](references/commit-and-pr-hygiene.md) before subtasks, commits or PRs.
- Read [CI cost](references/ci-cost.md) when the change edits CI workflows, triggers, matrices, caches, artifacts or runners.
- Invoke $workflow:test-audit for an explicit test audit or cleanup, substantial coverage changes, or uncertainty about test value or preservation. Limit it to affected tests and owners.
- Read [delegation and review](references/delegation-and-review.md) before delegating, when checking feedback, or for consequential, hard-to-reverse, broad, ambiguous, security, public-contract, concurrency or ownership risk. Follow its review rules and user and repository requirements. Review cannot replace a blocked or failed test.

## Finish

Support each claim with exact command results or bounded direct evidence. Give the reviewed range, relevant versions, seeds and environment, checks, results and remaining risk. Do not report unavailable evidence as passed or self-review as independent.

Do not commit, push, publish, deploy, or modify external work without user authority.
