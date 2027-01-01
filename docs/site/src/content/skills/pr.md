---
related: [technical-writing, babysit-pr, review-loop]
---

## What it does

Give pr a branch or an open pull request. Your agent reads the diff and your
repository's template, then writes a short description: why the change exists,
what a reviewer will see, and how to check it. It adds a small sketch, before
and after evidence, or a merge risk note only when the change needs one.

## When to use it

Use it to draft a new description or refresh one that no longer matches the
diff:

> Write the PR description for this branch.

To watch the PR after it opens, use [babysit-pr](../babysit-pr/). To have the
change reviewed, use [review-loop](../review-loop/). For other documents, use
[technical-writing](../technical-writing/).

## How it works

Your repository's template comes first. Without one, every description has
three sections, and five more parts appear when they help:

| Part | When it appears |
| --- | --- |
| Description, Changes, How to verify | Always |
| Issue link, on the first line | The PR belongs to an issue or ticket |
| Visual, such as a diff sketch, call tree, diagram or image | It shows the point faster than sentences do |
| Link to a page of formatted Markdown changes | The PR edits prose in Markdown files, and your agent can publish the page |
| Evidence, before and after | It shows something CI and the verify steps do not |
| Merge risk | A revert cannot undo the change, or it can break things elsewhere |

On the Markdown page, pick a file to compare the edited passages side by
side or one above the other on a phone. Line numbers point to the start of
each passage. Word counts include Markdown syntax and count each span between
spaces or line breaks once.

Choose **Inline** to read the formatted text, including table edits, in
context. Open an unchanged section or select **Show full files** to expand
all folds. New and deleted files appear in full.

Pages go in the pull request's **Artifacts** tab, so they work from any agent
that can use the GitHub CLI. GitHub is still previewing that tab. To see it,
select your profile picture, then **Feature preview**, and turn on **Pull
Request Artifacts**.

For a screen recording, use GitHub's native video player in a Markdown
artifact, or an animated image in a self-contained HTML artifact. Labeled
screenshots show the key states even if playback is unavailable. See the
[publishing steps](https://github.com/filipgutica/filip-stack/blob/main/skills/pr/references/recordings.md).

[SKILL.md](https://github.com/filipgutica/filip-stack/blob/main/skills/pr/SKILL.md)
has the rules for each part, and
[visual shapes](https://github.com/filipgutica/filip-stack/blob/main/skills/pr/references/visuals.md)
shows an example of each visual.

## What you get

- A description checked against the current diff, with real gaps stated.
- Images and review evidence already in the PR kept in place.

A draft stays in the conversation. Your agent updates the PR only when you ask
it to.
