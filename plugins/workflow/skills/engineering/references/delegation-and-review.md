# Delegation and review

Keep focused or tightly coupled work in the main thread. Delegate substantial independent implementation, discovery or verification when parallelism, context isolation or independent judgment justifies coordination cost. Price alone never justifies delegation. Continue independent work meanwhile.

Before starting an agent, check for one that fits the role and responsibility. Reuse it for follow-ups, corrections and verification. Start fresh for changed roles, parallelism requiring another agent, independent judgment or unsuitable context. Implementers cannot independently review their own changes.

## Task boundaries

Give each task one outcome, owned files or read-only responsibility, inputs, constraints, an observable completion signal and explicit limits on authority.

Parallelize only independent tasks with disjoint writes. Otherwise follow dependency order with one writer per overlapping area. Return concise evidence without transcripts.

The main thread owns integration, scope, and acceptance. Check delegated results against source and relevant checks. Workers cannot accept their own work. Workers and reviewers may delegate only with explicit permission in the brief.

## Delegated verification

Keep routine checks with the lead or implementer. For substantial check-only batches use the implementation profile. Allow necessary build outputs and caches. Forbid edits to source, tests, configuration and documentation. Return exact commands, results and relevant failure evidence without fixing failures.

## Escalation and recovery

Escalate uncertainty about correctness, architecture, public contracts, dependencies, security, ownership or authority early. Pause dependent work. Continue investigations the answer cannot invalidate.

Return evidence, the unresolved decision, viable options, recommendation and blocked work. Stay within scope and authority. For truncated output, read the named artifact before rerunning checks or reporting missing evidence.

Report failed tasks, unmet completion signals and unverified checks. The main thread may retry, narrow, reassign or take over within existing authority. Retry only with new evidence or a changed approach.

Before claiming completion, account for every required task, integrate results or finish replacements, and confirm verification. Report unresolved failures and blocked checks as incomplete.

## Independent review

For tasks within a PR, scale early review to risk. Honor user and repository requirements.

- Routine bounded changes can use focused checks and main-thread diff inspection.
- Consequential changes, such as data-integrity, migration, or hard-to-reverse behavior, use a separate review context when available.
- Broad, ambiguous, security-sensitive, public-contract, concurrency, or ownership risk warrants an adversarial reviewer.

Advice and planning do not replace required review.

Give the reviewer:

- the requested outcome and non-goals
- the exact diff, branch range, or changed files
- relevant contract and test evidence
- relevant test-value and preservation evidence; include a focused test audit when one was needed
- results from available complexity, dead-code, and duplication analysis, such as `fallow audit`, run after the last edit
- known limits without coaching it toward acceptance

Ask the reviewer to start from the diff and contract and to read other files only to investigate a concrete contract risk or verify a finding. Ask for action-required findings only. Each finding must name the affected location, concrete evidence, impact, and smallest correction.

Review is independent only when a reviewer that did not author the change inspected the actual change in its own context. Self-review, an unscoped approval, or a claim without an artifact does not qualify.

Verify reviewer findings against live code and the task contract. Reject style preferences, stale assumptions, and scope expansion. Apply valid findings only with implementation authority, then rerun affected checks. Reuse the same reviewer for correction verification unless a fresh judgment is necessary.

If separate review is unavailable, inspect the diff and report the gap. Self-review cannot satisfy a required independent review.

## Review feedback from the user

Treat supplied feedback as a hypothesis until it matches the live code and contract.

1. Locate the exact code and current behavior.
2. Check the requested correction against callers, tests, and ownership.
3. Explain whether the concern is valid, invalid, already addressed, out of scope, or blocked by missing evidence.
4. Make a correction only when the user authorized edits.
