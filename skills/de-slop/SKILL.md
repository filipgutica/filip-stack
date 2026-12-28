---
name: de-slop
description: Run a read-only, exhaustive audit of a repository's code or a product's interface for what could go, such as unnecessary code, duplicate logic, ineffective tests, redundant UI, generic design patterns and needless steps, with independent challenges and estimated savings. Use when asked to find slop or estimate what can be removed. Leave ordinary diff review, quick design critiques, product direction and cleanup edits to their own tasks.
---

# De-slop

Deliver a removal estimate someone can challenge. The audit is read-only: leave source, tests, working trees and external trackers alone, and keep evidence private. A familiar pattern says nothing about who wrote it.

## Pick the route

Read only the reference for what the request names:

- **Code:** source, tests and build files. Read [references/code.md](references/code.md). Savings are lines.
- **Interface:** screens, journeys, controls and words. Read [references/ui.md](references/ui.md). Savings are controls, words and steps.

A component library's source is code. Its rendered components are interface. When the request names a product without saying which, take the interface route for "steps", "screens" or "copy" and the code route for "lines", "files" or "tests". Otherwise ask. Run both only when asked for both. Then report them separately and never add lines to steps.

## Pin and research

Pin each repository to a commit, or record a reproducible snapshot for requested local work. Recheck drift at handoff.

Search the public web with generic terms for concrete examples from generated work, studies and maintainer reports. Cite each source and separate measured results and standards from heuristics. For each pattern, name the observation that would clear it.

## Read everything in scope

Inventory tracked paths from the repository root, including hidden files, links, submodules and generated sources with their producers. Record exclusions and why they cannot matter.

Divide the manifest into disjoint assignments sized for full reads. Use parallel readers where authorized. For a requested Claude Workflow, have its coordinator fan out the assignments. Follow host model and budget controls: fast readers for bounded scans, stronger ones for ambiguous contracts and cross-repository reasoning.

Read every source and test file in scope from first line to last. Record path, revision, line count, inclusive ranges actually seen, reader and observations, even for clean files. Split long files and retry truncated output in smaller chunks. A search hit or an opened file does not establish coverage. Reconcile the ranges with the manifest and reassign gaps.

## Challenge every candidate

Give each candidate an ID, exact inclusive ranges, evidence, the smallest change and a check that would expose a regression.

Send **every** candidate, including bugs and late discoveries, to a different agent charged with defending what exists or disproving the evidence. Record the reviewer, the strongest defense, its evidence and a verdict per ID. Exclude defended, unresolved and independently unchecked candidates from confirmed findings and savings. If a required capability is unavailable, name the gap and mark that part incomplete.

## Count and report

Count a shared removal once and state how many places it affects. Merge duplicate claims and union overlaps before summing. Subtract each replacement once, in the same unit. Keep alternatives, unknown costs and bug fixes out of net savings.

Lead with the most consequential reproduced bugs: trigger, expected and actual behavior, and evidence. Separate suspected defects, removals, rejected ideas and open questions. Group removals by cause and risk, with what could break and how to check it. Attach revisions, exclusions, sources, and the coverage and defense records. On a repeat run, compare equivalent scopes and revalidate earlier findings before carrying them forward.
