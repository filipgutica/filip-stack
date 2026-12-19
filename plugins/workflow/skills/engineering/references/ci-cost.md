# CI cost

Use this reference only when a change edits CI configuration, such as `.github/workflows/`, triggers, matrices, caches, artifacts, runners or concurrency. A CI run costs runner time and slows every PR behind it. A skipped check can also hide a failure. Report waste as a finding with the trigger, the duplicated work and its run time. Report a necessary rerun as correct.

## Check each change

| Ask | Waste to flag | Keep the rerun when |
| --- | --- | --- |
| Does a metadata-only event run tests? | `pull_request: edited`, `labeled` or `assigned` reruns build or test steps on the same commit. | The edit changes the PR's base branch, because the merge result changes. A title lint needs only that lint. |
| Does one commit build twice? | `push` on every branch plus `pull_request` runs the suite twice for each PR commit. | The second event tests different code, such as the squash commit on `main` that a release builds from. |
| Does a path filter strand a check? | A required check sits behind `paths`, so a PR that skips it waits forever or is merged untested. | No check is required, or a job-level `if` reports the skip under the required name. |
| Does each matrix leg test something different? | Two legs run the same tests on the same runtime and OS, or a leg repeats a step another job already ran. | The leg covers a declared floor, such as the minimum `engines` Node version, or an OS that users run. |
| Do superseded runs cancel? | A newer push to a PR leaves the older run going. | Pushes to `main`, releases and deploys never cancel: `cancel-in-progress` must be false for them, or a release or deploy stops partway. When every `main` commit must run, key the group per commit, as `github.sha` does: a newer run in the same group still replaces a pending one. |
| Are caches and artifacts used? | An artifact uploaded on every PR that only a `main` release downloads, or a cache key that never hits. | A later job or a reviewer downloads it. |
| Does untrusted code run with privileges? | `pull_request_target` or `workflow_run` checks out PR code with secrets or a write token, or a public repository runs fork PRs on a self-hosted runner. | The privileged job reads only metadata and never runs PR code. |

## Example

A Little Explorers PR changed only its description. The `edited` trigger reran a 12-minute Playwright job on identical code. Run the title lint alone on `edited`, flag a base change for a full rerun, and run tests only on new commits.

A job-level `if` that skips the tests on `edited` does not fix this. Required checks read only the latest run of each workflow, and a skipped job reports success, so a description edit can hide an earlier failure on the same commit.

## Evidence

Use run history before changing a workflow: `gh run list --workflow <name> --json headSha,event` shows repeated runs on one commit. Check required checks in rulesets or branch protection before adding a path filter. A workflow change needs a repository check that fails on the wasteful version, where the repository has one.
