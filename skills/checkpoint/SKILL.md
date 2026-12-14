---
name: checkpoint
description: Produce a concise, evidence-backed checkpoint for pausing or handing off work.
disable-model-invocation: true
---

# Checkpoint

Run only on explicit invocation. Report the requested scope in conversation. Only an explicitly requested checkpoint file permits writing. No code changes, tracker updates, commits or publication.

## Establish the current state

Check each repo's identity, branch, HEAD, dirty state and relevant files. Preserve unrelated work. For other tasks inspect the authoritative document or tracker. Reconcile claims with evidence, distinguishing intent, attempts, implementation and verification.

## Verification evidence

Give commands, results and covered revisions or working-tree states. Reuse evidence without expensive reruns solely for checkpointing. Flag invalidated results. If the tested state is unknown, label results historical and current verification unknown. List unconfirmed or unrun required checks. Never claim missing evidence passed.

## Output

Include only material details. Omit empty optional sections.

```md
# Checkpoint: <subject>

Date: <timestamp with timezone>

## Source
<Work item or document; repository, branch, revision, and relevant dirty state>

## Completed
<Confirmed outcomes with bounded evidence; distinguish implemented from verified>

## Remaining
<Outstanding work>

## Blockers and decisions
<Material blockers, unresolved decisions, and settled decisions needed to resume>

## Verification
<Checks, results, covered state, and what remains unverified>

## Next action
<Concrete starting point for continuation>
```

## Save only when requested

Honor a supplied destination. Otherwise save a new snapshot at:

```text
~/.engineering-workflow/<project-or-subject>/checkpoints/YYYY-MM-DD-HHMM-<subject>.md
```

Choose descriptive names and suffix collisions to preserve snapshots. Create only the file and parent directory. No registry, ledger, companion artifacts or automatic updates.

Check every completion and verification claim for evidence or labeled uncertainty. Return any saved path. On resume recheck live sources and repository state before acting.
