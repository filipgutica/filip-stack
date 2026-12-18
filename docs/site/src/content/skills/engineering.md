---
related: [planning, review, test-audit]
---

## What it does

Give your agent a bug, feature, refactor, CI failure, or review feedback. It
reads owning code, checks feedback against it, and makes the smallest authorized
edit without extra options, dependencies, or cleanup. It runs a baseline test
when suitable coverage exists. For bugs, a new test fails for the expected
reason first, or it reproduces the bug before and after. You get the edit,
command results, and remaining risks.

## When to use it

Install [Workflow](../../#install), then ask in plain words:

> Fix the off-by-one error in the date picker's week numbers.

Use it for fixes, features, refactors, failing checks, or review feedback to
verify and apply when authorized. For plans or tickets without edits, use
[planning](../planning/). For a read-only check, use [review](../review/).

## How it works

1. It reads owning code and tests, runs a baseline test when suitable coverage
   exists, and stops if nothing needs editing.
2. For larger work, it states a plan and checks a simpler option.
3. It asks what could pass the tests and still fail for the user. For example,
   can a returning user keep their session after a migration? It checks the
   real flow when existing tests miss that risk.
4. It reviews its own changes and reruns affected checks before finishing each
   task. Risky changes get an independent review before other work relies on them.

The implementer writes routine tests. For high-risk changes, such as a new
access rule, a separate agent writes acceptance cases from the agreed
requirements before seeing the patch. This helps catch a mistaken assumption
that could otherwise shape both the code and its tests.

In a shared checkout, the test author finishes the cases before the
implementer edits the code. For parallel work, the author needs an isolated
copy of the baseline so the patch stays out of view.

For explicit audits, substantial coverage changes or doubts about what a
test protects, it uses [test-audit](../test-audit/).

Before opening each PR, the agent uses the standalone
[review-loop](../review-loop/) skill. An independent reviewer checks the full
diff once, then rechecks fixes within the round limit.
[Full-send](../full-send/) and [full-stop](../full-stop/) already include this
review. An approved [council](../council/) gate can replace it.

[SKILL.md](https://github.com/filipgutica/filip-stack/blob/main/plugins/workflow/skills/engineering/SKILL.md)
and
[delegation-and-review.md](https://github.com/filipgutica/filip-stack/blob/main/plugins/workflow/skills/engineering/references/delegation-and-review.md)
hold the rules.

## What you get

- Edits, command results, remaining risks, and unrun checks marked unverified.

Engineering commits, pushes, publishes, or deploys only with authorization.
