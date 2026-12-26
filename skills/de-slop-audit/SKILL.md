---
name: de-slop-audit
description: Run a read-only, exhaustive codebase audit for unnecessary code, duplicate logic, and ineffective tests. Use when asked to find slop or estimate what can be removed across a repository. Leave ordinary diff review, product direction, and cleanup edits to their own tasks.
---

# De-slop audit

Deliver a removal estimate someone can challenge. Leave source, tests, working trees and external trackers alone. Keep evidence private. A pattern says nothing about who wrote the code.

## Establish the search

Pin each repository to a commit, or record a reproducible snapshot for requested local work. Recheck drift at handoff. Inventory tracked paths from the repository root, including hidden directories, submodules, templates, fixtures, test helpers, examples, build scripts and executable configuration. Resolve links. Account separately for binaries, dependencies and generated data. Include generated source and tests and trace their producers.

Search the public web with generic terms for concrete examples from agent-generated changes, studies and maintainer reports. Cite the examples and distinguish evidence from heuristics. For each pattern, name the observation that would clear it.

| Suspect | Try to prove |
| --- | --- |
| An assertion checks its own setup or a mock | A plausible implementation change makes it fail for the intended reason |
| A forwarding layer or unused option | It adapts types, lifecycle, diagnostics or a public contract |
| A comment narrates a statement | It explains a constraint, documents a public API or controls tooling |
| A compatibility path looks obsolete | Supported installs, persisted data or copied templates still need it |
| A fallback appears unreachable | A valid input or a trust boundary requires it despite earlier checks |
| Several copies implement one rule | They vary independently, ship separately or test each other |

## Read and challenge

Divide the manifest into disjoint assignments sized for full reads. Use parallel readers where authorized. For a requested Claude Workflow, have its coordinator fan out the assignments. Follow host model and budget controls. Use fast readers such as Haiku or Luna for bounded scans and stronger readers such as Opus or Astra for ambiguous contracts and cross-repository reasoning.

Read every source and test file from first line to last against the catalog. Track path, line count, ranges actually seen, reader and observations even when clean. Split long files and retry truncated output in smaller numbered chunks. Search, metrics and a command that merely opened a file cannot establish coverage. Reconcile the range union with the manifest and reassign gaps.

Give each candidate an ID, exact inclusive ranges, evidence, a proposed deletion or replacement and a check that would expose a regression. Compare across assignments for repeated logic. Send **every** candidate, including bugs and late discoveries, to a different agent charged with proving the code is needed or the alleged bug is wrong.

Trace configuration, entry points, registries, build and release scripts, dynamic loading, package exports, documented commands, installed clients and forks. Record the strongest defense, its evidence and a verdict per ID. An empty import search cannot rule out consumers. Exclude defended, unresolved and independently unchecked lines from savings. If a required capability is unavailable, name the gap and mark that part incomplete.

## Count and report

Keep one canonical copy of shared logic. Merge duplicate claims and assign each removable physical line to one primary category and risk level. Union ranges by repository, revision and path before summing. For example, 8–12 and 11–15 in one file cover eight lines. Subtract replacement lines once per combined change for estimated net savings. Separate alternatives and unknown costs. A bug fix earns no savings.

Lead with the most consequential verified bugs, their triggers, expected and actual behavior, and reproduction evidence. Separate suspected defects. Group removals by type, location and risk, explaining what could break and how to check it. Show gross lines, replacement estimates, net totals, rejected findings and open questions. Attach the coverage and defense records, exclusions, revisions and source links. On repeat runs compare equivalent scopes and revalidate prior findings against the new snapshot.
