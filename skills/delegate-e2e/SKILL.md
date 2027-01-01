---
name: delegate-e2e
description: Use when the user asks another agent to own an outcome end to end or asks you to choose such work, or when an independent piece of work the user already authorized would clearly benefit from its own owner through delivery. Exclude requests for advice, review, ordinary parallel implementation, or a summary to resume later.
---

# Delegate end to end

Keep the current conversation open. Give one agent responsibility for the
requested outcome through the last authorized step. The lead keeps the rest
of the work, integration and communication with the user.

## Choose the work and owner

- Honor the named task, including a whole issue. When invited to choose, pick
  a substantial independent outcome with its own acceptance check and no
  competing writes. If nothing fits, say why and keep the work here.
- Without a request, hand over only a piece that meets that same test inside
  work the user already authorized, and tell the user who owns it. Ask before
  handing over the whole task or anything outside that authorization.
- Use the requested model. Otherwise follow the host's routing rules. Verify
  availability and permissions before launch. Report a missing requested model instead
  of silently substituting.
- Default to a background delegate. In T3 Code use `delegate_task` and the
  repository's checkout rules. Start a separate top-level thread only when
  the user requests one. Make sure the owner can see the required base and
  inputs, including any unpublished work.

## Give the owner a self-contained brief

Include the outcome, acceptance checks, exclusions, repository and base,
owned files, concurrent work to preserve, and existing approvals. Spell out
which external actions are allowed. Delegation adds no permission to publish,
merge, deploy or expand scope.

Have the owner implement, test, update affected docs, arrange independent
review, resolve findings and deliver the authorized result. Apply the same
repository gates and review budget. Explicitly allow bounded helpers and
advice where supported and permitted. Keep accountability with the owner. Reserve any
host-restricted steps for the lead.

## Follow through

Continue unrelated work. Keep the same owner for fixes. In T3 Code the
parent watches a delegated child's PR, sends failures back to that owner
and rechecks each new head. A child never starts the watcher.

Verify the returned change against the acceptance checks and integrate it
with the lead's work. Report the result, evidence, PR or thread link when
available, and any remaining blocker or approval. Distinguish launch from
completion.
