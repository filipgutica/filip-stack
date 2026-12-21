# Delegation and review

Keep routine checks and tightly coupled work with the lead or implementer. Delegate substantial independent work when parallelism, context isolation or independent judgment outweighs coordination cost. Price alone is insufficient.

Reuse a suitable agent across tasks when its tools and permissions fit. Start fresh for independent judgment, unsuitable context or parallel work. Give each agent one outcome, owned files or read-only scope, inputs, constraints, authority limits and a way to verify success. Workers and reviewers may delegate only with explicit permission in the brief.

## Coordination

Parallelize only independent tasks with disjoint writes. Continue unblocked work. Before dependent work starts, escalate a question only when evidence cannot settle it and the answer could change the outcome, contract, security, ownership or authority. Treat another agent's warning as a claim to check, not a rule. Stop where the user or a rule requires approval. Give evidence, options, a recommendation and what is blocked.

For substantial verification batches, use the implementation settings. Allow build outputs and caches only. Return commands, results and relevant failures without fixes or transcripts.

The main thread owns integration, scope, and acceptance. Workers cannot accept their own work. Check results against sources and tests. Read truncated evidence at its source before rerunning. Retry only with new evidence or a changed approach. Narrow, reassign or take over within authority. Complete or account for every task and report unresolved risks and missing proof.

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

Ask the reviewer to start from the diff and contract and to read other files only to investigate a concrete contract risk or verify a finding. Report any material problem in the change, even outside the requested focus. Skip preferences and unrelated work. Each finding must name the affected location, concrete evidence, impact, and smallest correction.

Review is independent only when a reviewer that did not author the change inspected the actual change in its own context. Self-review, an unscoped approval, or a claim without an artifact does not qualify.

Verify reviewer findings against live code and the task contract. Reject style preferences, stale assumptions, and scope expansion. Apply valid findings only with implementation authority, then rerun affected checks. Reuse the reviewer for fixes when the host permits and fresh judgment is unnecessary.

If separate review is unavailable, inspect the diff and report the gap. Self-review cannot satisfy a required independent review.

## Review feedback from the user

Treat supplied feedback as a hypothesis until it matches the live code and contract.

1. Locate the exact code and current behavior.
2. Check the requested correction against callers, tests, and ownership.
3. Explain whether the concern is valid, invalid, already addressed, out of scope, or blocked by missing evidence.
4. Make a correction only when the user authorized edits.
