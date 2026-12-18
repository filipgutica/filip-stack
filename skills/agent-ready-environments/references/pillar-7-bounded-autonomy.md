# Pillar 7: Bounded autonomy

Source keys refer to the Sources list in [SKILL.md](../SKILL.md).

**Why.** Before a run goes unattended, answer five questions [A1]:

1. Does it know what done looks like?
2. Can it check its own work?
3. What may it touch?
4. What stops it?
5. Where does the result go, and who signs off?

Rules that must never be broken belong in deny rules, hooks, or the sandbox, or in forge rules, which enforce them at merge.
A model-based safety classifier is a judgment call and can be wrong [A1].

**Good looks like.** Deny rules for secrets and protected paths. Worktree or
container isolation. Least-privilege tokens. Turn or spend caps on unattended
runs. A person authorizes merges, deploys, and anything irreversible, either
per action or in advance with a stated scope, an enforced boundary, a run cap,
and a named sign-off on the result. Missing authorization is a gap; the absence
of a repeated approval prompt is not.

**Audit check.** For each hard limit, trace how the action can happen in each environment [A6]. Use effective settings or safe fixtures. Do not expose real secrets or perform destructive actions to test a boundary.

- Check file access and what child processes inherit. A shell command filter alone cannot constrain what a dependency reads.
- Check shell and MCP paths separately. A merge hook for Git commands does not demonstrate protection through an API. Distinguish primary checkouts from authorized workspace clones.
- Verify which controls load in remote sessions and which checks actually block completion or merge. Can the author skip the job or weaken the tests, hook or workflow without review?

Record the covered, uncovered and unknown paths. A verified gap is different from missing evidence. Neither supports full credit. Confirm unattended runs have caps and a named sign-off.

Read the default branch's rules: required checks on the commit being merged (including a review check, when review must block the merge), a required approval of the latest changes (stale approvals dismissed on push) unless merges are authorized in advance within enforced limits, no direct pushes, and a bypass list that excludes agent tokens. Check that production deploys have their own gate. An active rule proves only the paths it covers. Prose alone earns at most level 1.
