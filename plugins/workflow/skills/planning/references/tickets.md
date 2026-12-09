# Tickets

Draft tickets for the tracker that owns the work, such as Jira or GitHub issues. Return the draft in conversation, or write it to the tracker when the user asks. Do not create local ticket files or mirror tracker status.

Create one ticket for one independently reviewable outcome. To break a specification into tickets, create one ticket per independently owned outcome, not one per implementation step. Keep implementation steps inside the story. Add a subtask only when part of a story needs separate ownership. Add a dependency only when another ticket produces required input.

## Keep tickets short

Someone who opens the ticket months later must understand it in a minute. Write only the problem, why the ticket exists, the root cause in one or two bullets with code links when it is known, and two or three acceptance criteria. Put proposed designs, API sketches, PR breakdowns, and long background in a ticket comment or in the linked issue or document that tracks the work, and link it from the ticket as "More context".

## Mark what you could not verify

Draft the ticket even when some facts are unverified. Mark each unverified owner, location, or behavior inline as `TBD: <what to check>`. Do not present a guess as an instruction. When the work itself is to find a cause or an owner, write the ticket as an investigation with its own acceptance criteria.

Include a ticket key, parent, relationship, or code link only when you verified it. Link code with a repository URL, ref, and path, and add a line anchor only when you verified it. Never put a machine-local path in a ticket.

When asked to review a ticket, check its evidence, ownership, scope, and duplication, and check that each acceptance criterion is observable.

## Default formats

Use the tracker's or the repository's template when one exists. Otherwise use these. Acceptance criteria describe behavior that someone can observe. Do not repeat a criterion in Notes.

### Story or issue

```md
## Goal
<One outcome, in one or two sentences.>
## Acceptance criteria
- [ ] <Observable condition.>
## Notes
<Optional: root cause, non-goals, TBD items, and a "More context" link.>
```

### Bug

```md
## Observed behavior
<Actual and expected behavior, with reproduction steps.>
## Acceptance criteria
- [ ] <Observable condition after the fix.>
## Notes
<Optional: environment, root cause with suspected causes labeled, and a "More context" link.>
```

Fit the bug ticket to the bug. When a few plain sentences or bullets explain it, write those and the acceptance criteria. Add the sections above only for the parts that need them, such as reproduction steps for an intermittent failure.

### Epic or parent

```md
## Goal
<Shared outcome.>
## Children
| Story | Repository | Depends on |
| --- | --- | --- |
| <Short descriptive name, linked when it exists> | <repository> | <story or none> |
## Acceptance criteria
- [ ] <Condition for the overall outcome.>
```

### Example story

```md
## Goal
Let users copy an export job's identifier from its details page.
## Acceptance criteria
- [ ] The copy action beside the identifier copies it and confirms success.
- [ ] A clipboard failure shows an error and leaves the identifier selectable.
## Notes
Out of scope: export creation and identifier format.
```
