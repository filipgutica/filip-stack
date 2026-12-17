---
name: test-audit
description: "Gate and audit tests for low-value, implementation-coupled, or duplicative coverage and the test-only production seams it demands. Use when a test audit or cleanup is requested, coverage changes are substantial, or test value or preservation is uncertain."
metadata:
  internal: true
---

# Test Audit

Stay within Workflow's selected files or exact change range. Follow repository checks and audits. Read-only audits authorize findings only.

- **Authoring** checks proposed or changed tests in scope.
- **Audit** checks selected tests for source assertions, duplicate proof, implementation coupling and test-only production seams. Split broad sweeps into coherent follow-up PRs. Optimize for confidence over deletion count.

## Whole-subsystem audits

Only when explicitly asked to audit an entire subsystem, use the [value criteria](references/value-criteria.md) across all its suites.

1. Pin the baseline revision and record each test file’s result. Report existing failures separately.
2. Assign one read-only agent per production area. Include shared suites and assign each case once. Classify every test as retain, repair, consolidate or delete with evidence. Split table rows when their decisions differ.
3. Name the surviving test for each behavior and the assertions to move before removing duplicates. For read-only requests, report this plan and findings, then stop.
4. For authorized edits, move assertions first. Update CI routing and give shared fixtures one writer. Have an independent reviewer per area compare removed cases with surviving tests and flag new or moved assertions that cannot fail. Resolve each gap with evidence or restore coverage.
5. For each restored behavior, temporarily break it in the local implementation. Confirm the surviving test fails for that reason. Restore the exact source even on failure. Reconcile upstream changes and rerun the whole subsystem suite before handoff.

## Authoring gate

Before adding a test, answer all four questions.

1. What observable behavior, invariant or independent contract does it protect?
2. Which credible regression makes it fail?
3. Why would existing coverage miss it? Give each contract one primary owner at the strongest boundary. Another layer needs a distinct risk, such as a transport or lifecycle failure the owner cannot reach. Prefer extending a table case or shared fixture. Consolidate duplicate setup in this change.
4. Would it require an export, flag, wrapper or injection hook no production caller needs? If so, test the real boundary instead.

Check every [junk pattern](references/value-criteria.md#junk-patterns). Reject matches unless the [retention bar](references/value-criteria.md#retention-bar) names the independently guarded contract. Rewrite tests that break under behavior-preserving refactors at the owning boundary.

Prove a bug regression once at its owner. It must fail for the intended reason before the fix and pass after repair. Avoid repeating it across layers.

Before handoff, write the [coverage record](references/value-criteria.md#coverage-record) against the final diff.

## Value bar

Retain tests that justify upkeep by protecting behavior, credible regressions or independent contracts. Refactor-sensitive existing tests warrant investigation, never automatic deletion. Reject new ones.

Read [value criteria](references/value-criteria.md) for discovery, retention, candidate evidence and edit shape.

Read root and scoped `AGENTS.md` first. Before judging a candidate, read the complete test and production owner, its entry point, callers, callees, sibling implementations, overlapping tests, CI routing and relevant history. For dependency-backed behavior, inspect dependency source or types directly.

## Validation

Wait for checkout test runners to finish before editing.
Use the repository's runner, package manager, scoped instructions, and CI routing;
never assume another project's commands.

1. Run the smallest owner and sibling coverage for the affected contract.
2. For removed source greps or plan assertions, run the executable script or
   dry-run that owns the real contract.
3. Run targeted formatting and the repository's diff check.
4. Run the changed-file gate and mandatory repository checks.
   Report blocked or unavailable proof as unverified.
   Before landing removal batches, run available repository-wide
   unused dependency, file, and export checks. Changed-file CI misses orphaned support files.
5. For audit edits, report diff statistics for production/tooling separately
   from tests and test support.
6. After final audit edits, follow the existing independent review requirements
   in [delegation and review](../engineering/references/delegation-and-review.md).
   Include the focused test audit in that review assignment.

## Landing and continuation

Commit, push, open a PR, or land only when authorized. Use the repository's
landing procedure and validation above. Land one coherent PR at a
time; after landing, refresh from current main and rerun read-only discovery
for the next high-confidence batch.

## Handoff

Report the audited range, findings or no findings, retained false positives,
proof actually run, and limits. For edits, also report removed low-value
categories, production owner simplifications, production versus test LOC,
PR and merge state, and named follow-ups.
