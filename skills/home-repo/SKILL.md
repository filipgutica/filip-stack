---
name: home-repo
description: Set up or audit a home repo, the one repo that holds the skills, AGENTS.md, and repo pointers for work that spans several repos, and where agent sessions start.
disable-model-invocation: true
---

# Home repo

In the [home repo pattern](https://www.aihero.dev/the-home-repo-pattern), agents start here and follow pointers to product repos, which keep their code, build commands and local rules.

**Audit** — Change nothing. Take the checkout model from `AGENTS.md`, apply step 1's model rule, inventory the home and member repos (step 2), then report gaps against steps 3–5 and 7. Skip setup.

## 1. Decide

Fill every field from the request. Ask only for missing decisions.

- Name, owner, visibility and team-shared or personal use.
- Members (default to the T3 Code Workbench workspace's repos).
- Skills specific to this work. Leave generic skills and skills with existing homes in place. Confirm each move that stops distribution by another tool, including fleet sync.
- Plugin marketplaces, if any.
- Checkout model. Default to step 3's per-task folder and `workspace/` clones. For user-specified alternatives such as local worktrees, omit step 3's checkout instructions and adapt step 4's member rules and table.

## 2. Inventory (read-only)

- **Each repo:** its local path, remote, default branch, and any `AGENTS.md` or `CLAUDE.md` lines that apply across repos, not just to that repo.
- **Each candidate skill:**
  - where its real folder lives
  - every link that points to it (`~/.claude/skills`, `~/.agents/skills`, a shared skills repo, a sync tool)
  - **personal-data findings:** search for `/Users/`, usernames, personal emails, absolute paths, credential files, password-manager or secure-note lookups, token-file fallbacks, and logs that write response bodies. Report each as `file:line`, with the secret value redacted.

For an audit, report the gaps now and end the run. For setup, show a plan table (`item | action | reason`) and a draft `AGENTS.md`. Done when the user approves both.

## 3. Lay out the repo

```
AGENTS.md
CLAUDE.md               # real file: one line naming AGENTS.md as canonical, then "@AGENTS.md"
README.md               # setup only: clone, trust the folder, install plugins, export credentials
CODEOWNERS              # team-shared only: one named owner per skill
.agents/skills/<name>/                                 # real folders for skills this repo owns (Codex discovery)
.claude/skills/<name> -> ../../.agents/skills/<name>   # real directory, one relative link per skill
.claude/settings.json   # extraKnownMarketplaces + enabledPlugins, when plugins apply
docs/adr/               # cross-repo decisions that last; created with the first ADR
workspace/<repo>/       # gitignored: this task's member-repo checkouts
```

Create a file only when it has content.

Use a separate home clone or worktree per task. T3 Code supplies one per thread. Where needed run `git worktree add --detach ../<home>-<slug> origin/<default-branch>`.

Clone members with `git clone --reference-if-able ${CODE_ROOT:-$HOME/code}/<repo> <remote> workspace/<repo>`. Borrowing objects keeps local clones read-only and speeds setup. Independent clones keep Git writes inside the sandbox and allow concurrent branches. Provide a checkout script with these commands.

- **add:** clone a repo into `workspace/` on a branch, optionally a named set of repos at once.
- **status:** each checkout's branch, uncommitted files, unpushed commits, and stashes.
- **clean:** delete checkouts, refusing any with uncommitted, unpushed, or stashed work.
- **link:** when the design links member skills, link them, as below.

Add a start-work skill to read the task and run **add**. A wrap-up skill checks PRs, updates any tracking item and runs **clean**. Read the item's state and check every linked PR. Write only on request or draft approval.

- If all linked PRs merged and the goal is met, draft follow-ups and state whether the item will close or already closed. Once authorized, file follow-ups in the relevant repos, post the outcome with links and close any open item.
- Otherwise explain remaining work and ask before reopening a closed item. Post the outcome when authorized. Reopen only on instruction.

Sessions discover skills here without installation. If linking member skills, **link** must create and verify each target in both `.agents/skills` and `.claude/skills`. Fail with the offending link until every target resolves correctly. Add plan or artifact folders only for demonstrated tracking needs.

Done when the files match the approved plan table.

## 4. Write AGENTS.md

- Introduce the work and session starting point in two or three lines.
- Name the tracker (default to home repo GitHub issues). Keep one item per body of work with goal, decisions, questions, links and updates. Use GitHub for PRs and public bugs. Reference the item in each PR description per tracker convention. On GitHub use `Part of <owner>/<repo>#<n>` until all other linked PRs merge and this merge meets the goal. Only then use `Closes <owner>/<repo>#<n>` for automatic closure on default-branch merge.
- Stay in the home root to retain guidance and skills. Run Git from that root with `git -C workspace/<repo> ...` and other commands inside `workspace/<repo>`. Hosts can skip nested instructions. Read member `AGENTS.md` or `CLAUDE.md` and applicable `SKILL.md` files by path before changing code. Restarting under `workspace/<repo>/` loses home guidance and skills.
- Group `Repo | Owns | Remote` by area. Explore read-only clones at `${CODE_ROOT:-$HOME/code}/<repo>`. For missing clones ask once for their location, then clone there. Edit only in `workspace/`.
- **Skills:** one line per skill naming its trigger.

Product-specific rules stay in the product repo.

Done when every member repo has a table row and every skill in the home repo has a line.

## 5. Move skills

For each skill:

1. Copy the folder whole. Skip caches, `__pycache__`, `node_modules`, and `.DS_Store`.
2. Clean it:
   - Replace personal paths with `${CODE_ROOT:-$HOME/code}`.
   - Replace personal identities with role-based examples.
   - Credentials come only from an exported env var, checked with `test -n "${VAR:-}"` in the process that uses it. When the var is missing, stop and ask the user to export it or to provide it through a secure prompt.
   - Logs keep the method, route template, and status code.
3. Run the personal-data search from step 2 on the home repo again.
4. Add the `.claude/skills` link.

Done when the search finds nothing and every link resolves (`test -e`).

## 6. Publish

- Creating the remote repo is outward-facing: confirm the name, owner, and visibility with the user first.
- For a new repo, seed the default branch with a README commit, so the first PR has a base.
- Pick an in-flight body of work as a pilot. Use its item in the tracker from step 4, or create one there if it has none.
- Commit the layout on a branch and open a PR with the tracking item reference.

Done when the user has the PR link and the tracking item reference.

## 7. Verify, then retire the old copies

1. Clone the pushed branch temporarily. From its root, test the default **add** script on one repo. Verify `workspace/<repo>` and the requested branch. If linking skills, check out members and run **link** until successful. Start fresh Claude Code, Codex and Antigravity sessions. Verify every skill, including linked ones, loads from the clone by path or clean profile. Names alone may reflect installed copies. For shared repos a teammate also runs one skill end to end on a clean profile.
2. Retire an old copy only after all users and machines needing it can load the merged version, including private repo access and local clones.
   - Back it up outside every discovery root.
   - Remove its user-level links and its old source folder. When the old source lives in another repo, remove it there through that repo's own PR.
   - When a sync tool or a skills lock ships the old copy, remove it from that tool's policy and lock entries on every machine before its source goes away.
   - Fix any link that points into a temporary worktree.

Done when each moved skill has exactly one copy that a discovery root reaches.

## Gotchas

- Claude Code documents per-skill symlinks. A symlinked `.claude/skills` directory is not documented.
- `enabledPlugins` does not install anything. Each person trusts the folder, runs `claude plugin install <plugin>@<marketplace> --scope project`, restarts, and checks `/plugin`.
- Codex finds repo skills in `.agents/skills`, looking from the working directory up to the repo root.
- Claude Code's sandbox blocks writes to `.claude/skills`, so create those links outside it.
- Sandboxes can block `git clone` into `workspace/`: it needs the network and copies git's hook templates. Run **add** outside the sandbox when it fails.
- A session started in a product repo does not load the home repo's skills. That is expected.
- Keep plans with the tracking item and link to larger artifacts, such as a PR, a file in a repo, or a published page.
