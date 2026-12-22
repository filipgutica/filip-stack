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
   task. A required full test suite runs once, at the end. Risky changes get an
   independent review before other work relies on them.

Your lead handles small changes and routine tests. When separate work saves
time or keeps large inputs out of the conversation, the shared host guidance
prefers workers from the lead's model family. For example, a Codex lead can
give Sol an independent feature and ask Claude to review the result.

A worker that diagnosed a bug can fix it if its permissions and assignment
allow edits. A separate reviewer checks the result. Someone checking the
architecture can also flag a broken user flow they spot in the diff.

When existing tests miss a high-risk case, such as a new access rule,
a separate author from another model family writes it from the requirements.
In a shared checkout the author finishes before implementation starts.
Parallel work needs an isolated copy of the original code.

For explicit audits, substantial coverage changes or doubts about what a
test protects, it uses [test-audit](../test-audit/).

When a change edits CI workflows, it checks
[ci-cost.md](https://github.com/filipgutica/filip-stack/blob/main/plugins/workflow/skills/engineering/references/ci-cost.md)
so the change adds no runs that repeat work on unchanged code.

Before opening a PR, the agent uses the standalone
[review-loop](../review-loop/) skill. An independent reviewer checks the full
diff once, then rechecks fixes at most once. A test PR that will close unmerged
skips this review. So does a PR with only docs, comments or added tests, unless
it changes agent instructions.
[Full-send](../full-send/) and [full-stop](../full-stop/) already include this
review. An approved [council](../council/) gate can replace it.

[SKILL.md](https://github.com/filipgutica/filip-stack/blob/main/plugins/workflow/skills/engineering/SKILL.md)
and
[delegation-and-review.md](https://github.com/filipgutica/filip-stack/blob/main/plugins/workflow/skills/engineering/references/delegation-and-review.md)
hold the rules.

## What you get

- Edits, command results, remaining risks, and unrun checks marked unverified.

Engineering commits, pushes, publishes, or deploys only with authorization.
