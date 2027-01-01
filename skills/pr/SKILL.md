---
name: pr
description: Write or update a pull request description, with a small visual, before and after evidence, and steps to verify. Use when drafting, opening, or revising a PR body.
---

# PR description

Read the repository's PR template and guidance first. Explicit user instructions come first, then the repository's required headings, checklists and format. Fit the content below into them.

## Default structure

````md
<Optional issue link>

## Description
<Why: the problem and the resulting behavior, in one or two sentences.>

<Optional visual>

## Changes
- **<Area>:** <behavior a reviewer sees>

<Optional links to supporting pages, such as formatted Markdown changes>

## Evidence
- **Before:** <failing output or screenshot>
- **After:** <passing output or screenshot>

## How to verify
1. <Reviewer action, with setup when needed>
2. <Expected result>

## Merge risk
<One-way or two-way door, and why. Who or what it can affect. How to roll back.>
````

Description, Changes and How to verify are always present. Include the issue link, visual, Evidence and Merge risk only when their section below calls for them, and omit empty headings.

Write for a teammate who knows the project: describe only what this PR changes, and leave out implementation history. Name a file or identifier only when the reviewer needs it to follow the change, because the diff lists the rest.

### Issue link

When the PR belongs to an issue or ticket, link it on the first line, one line per issue.

- **This merge finishes the issue:** `Closes #123`, or `Closes owner/repo#123` in another repository. GitHub closes the issue when the PR merges into the default branch.
- **More PRs or steps remain:** `Part of #123`, or `Part of owner/repo#123` in another repository, so the issue stays open.
- **Another tracker, such as Jira:** the ticket link, in the form the repository uses.

Take the issue from the request, branch, commits or linked work. When you find none, leave the line out.

### Description

Explain a simple bug in plain sentences: what was wrong, who it affected, and what the fix does. Add a Root cause section only when the cause takes several steps to explain, such as a race.

### Visual

Add one when it shows the key point faster than the sentences do. A rename, copy edit or one-line fix needs none. Pick the smallest view and place it beside the text it supports. One is usually enough. Before you draw it, read [visual shapes](references/visuals.md) for an example of each.

| The point is | Show |
| --- | --- |
| Logic or an algorithm | Pseudocode |
| Runtime control flow | Call tree |
| UI structure, state or module boundaries | Component tree |
| File ownership or a broad refactor | Shallow file tree |
| Interaction or data flow between parts | Mermaid diagram |
| A change to something that already exists | Any text view above except Mermaid, or a code or config snippet, as a `diff` block |
| Code or config that is mostly new, or that others will copy | The whole block |
| A layout or state comparison with no running screen to capture, or an idea too dense for Mermaid | A rendered image |

### Changes

Write one line per behavior, not per file. State the rule as a reviewer sees it, without conditions or internals that do not change that behavior.

### Supporting pages

Put a page that supports the PR, such as a report or an interactive comparison, in the PR's **Artifacts** tab as a [GitHub pull request artifact](https://docs.github.com/en/pull-requests/reference/pull-request-artifacts), and link it in one line. Any host can publish one with a `gh` account that can write to the repository's pull requests. GitHub Actions artifacts are a different feature.

```sh
gh api -X PUT 'repos/<owner>/<repo>/pulls/<number>/artifacts/<name>' -f type=embedded_html -F body=@<file> --jq .number
```

- The command prints the artifact's number. Link it as `[<page title>](https://github.com/<owner>/<repo>/pull/<number>/artifacts/<artifact number>)`, because GitHub shortens a bare URL to a link to the PR.
- To update a page the PR already links, send the new body to that artifact number, which works whoever published it and keeps the link: `gh api -X PATCH 'repos/<owner>/<repo>/pulls/<number>/artifacts/<artifact number>' -F body=@<file>`. A `PUT` under the same name updates only your own artifact.
- Use one self-contained HTML file. GitHub does not run its `<script>` elements, so build interaction with HTML and CSS. It may also block links that leave the page, so show any address a reader needs as text. For a Markdown file, use `type=generic`.
- Treat the page as readable by everyone who can open the PR.
- The feature is in public preview. Tell the user that each viewer first turns on **Pull Request Artifacts** under their profile picture > **Feature preview**.
- When GitHub refuses the request, publish with the host's artifact tool instead, and tell the user to share that page if others review the PR. When neither works, leave the line out and tell the user.

### Screen recordings

For new recording artifacts, prefer a Markdown report with a native video attachment. For an existing HTML artifact, a custom HTML layout, or an unavailable upload route, embed an animated image. Follow [recording artifacts](references/recordings.md) for either path. Keep labeled stills visible and verify motion on the published artifact before claiming playback works.

### Formatted Markdown changes

When the PR edits prose in Markdown files, publish the edits as a formatted supporting page and link it after Changes. Never paste a Markdown diff into the description.

1. Once the PR is open and its commits are pushed, read its base branch and head commit with `gh pr view <number> --json baseRefName,headRefOid`, and fetch the base. Then run the script in this skill's folder from the repository. It needs a signed-in `gh`. Name the paths to leave out generated files such as changelogs. When it reports no text change, stop here.

   ```sh
   node <skill directory>/scripts/markdown-diff.mjs --base origin/<baseRefName> --head <headRefOid> --out <temporary folder>/markdown-changes.html --title "Markdown changes in <repository> #<number>" --url <PR link> [path...]
   ```

2. Publish the file under the name `markdown-changes`, and link it as "Formatted Markdown changes".
3. When the Markdown changes again, rerun the script and update the linked artifact.

### Evidence

Evidence is what you observed. How to verify is what the reviewer does. Include Evidence when output or screenshots show something that CI and the verify steps do not.

- **Visual change:** screenshots, one per state, labeled by state. Put states of the same screen side by side in a table. After alone is enough when there is nothing to compare.
- **Bug fix or behavior change:** the output or test that failed before and passes now. Quote only the lines that show it.
- **API change:** an annotated request and response capture beside the copyable request.
- Paste only results you observed on this change. When you could not capture one side, say so.

### How to verify

Use the smallest check that shows the behavior works, in a few steps. Give runnable commands or requests for backend, API and CLI changes, with setup and expected results. Put each command in its own fenced code block. Run them against the actual change first, and state any gap that affects review.

### Merge risk

Include it when either is true:

- **One-way door:** a revert does not undo it, such as deleting or rewriting data, or publishing a contract others start to depend on.
- **Wide blast radius:** it can break users, consumers or systems outside the area it changes.

For a contained change that a revert undoes, leave it out: a risk section on every PR stops being read. Report follow-up and post-merge tasks to the user instead of listing them in the body.

## Publish

1. Check the whole body against the repository's guidance, this skill and the current diff. Every claim matches the diff or a result, and no placeholder remains. If required guidance is unavailable, report the blocker and leave the PR unchanged.
2. When updating, keep images, videos and other media people added, and any collapsed review evidence at the end of the body.
3. Create or update the PR only with authorization. A request for a draft is not authorization.
4. After creating or updating the PR, fetch the saved body, repeat steps 1 and 2 on it, and fix mismatches before you report completion.
