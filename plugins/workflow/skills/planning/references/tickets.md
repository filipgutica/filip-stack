# Tickets

Draft tickets for the tracker that owns the work, such as Jira or GitHub issues. Return the draft in conversation, or write it to the tracker when the user asks. Do not create local ticket files or mirror tracker status.

Create one ticket for one independently reviewable outcome. To break a specification into tickets, create one ticket per independently owned outcome, not one per implementation step. Add a subtask only when part of a story needs separate ownership. Add a dependency only when another ticket produces required input.

## Keep tickets short

Someone who opens the ticket months later must understand it in a minute. Keep the body to what the default format below holds, or what the tracker's template requires. In the default format, put designs, API sketches, implementation steps, PR breakdowns, and long background in a ticket comment or in the issue or document that tracks the work, and link it from the ticket as "More context". Add the link only when that material exists.

## Mark what you could not verify

Draft the ticket even when some facts are unverified. Mark each unverified owner, location, or behavior inline as `TBD: <what to check>`. Do not present a guess as an instruction. When the work itself is to find a cause or an owner, write the ticket as an investigation with its own acceptance criteria.

Include a ticket key, parent, relationship, or code link only when you verified it. Link code with a repository URL, ref, and path, and add a line anchor only when you verified it. Never put a machine-local path in a ticket.

When asked to review a ticket, check its evidence, ownership, scope, length, and duplication, and check that each acceptance criterion is observable.

## Default formats

Use the tracker's or the repository's template when one exists. Otherwise use these. Acceptance criteria describe behavior that someone can observe.

### Story, bug, or issue

```md
<One-line summary of the problem or the outcome.>
## Why
- <Why the ticket exists and what goes wrong, in one to three bullets.>
## Root cause
- <One or two bullets with code links. Include only when the cause is known.>
## Done when
- [ ] <Two or three observable conditions.>

More context: <link, only when designs or background exist elsewhere>
```

For a bug, put the actual and expected behavior and how to reproduce it under Why: one line with the environment when that is enough, or numbered steps when it takes more, such as an intermittent failure. Put long logs behind "More context".

### Epic or parent

```md
<Shared outcome, in one line.>
## Children
| Story | Repository | Depends on |
| --- | --- | --- |
| <Short descriptive name, linked when it exists> | <repository> | <story or none> |
## Done when
- [ ] <Condition for the overall outcome.>
```

### Example story

```md
Users cannot copy an export job's identifier from its details page.
## Why
- Support asks for the identifier, and users retype it by hand.
## Done when
- [ ] The copy action beside the identifier copies it and confirms success.
- [ ] A clipboard failure shows an error and leaves the identifier selectable.
```
