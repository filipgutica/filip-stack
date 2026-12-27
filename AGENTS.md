# Filip Stack

This repository is Filip's plugin marketplace and the home for the skills he maintains, for Claude and Codex. [README.md](README.md) describes each component and how to install it.

## Skill tiers

Decide a skill's tier before you add or move it:

| Tier | What it is | Where it lives | How to tell |
| --- | --- | --- | --- |
| 1. Workflow | Works with other Workflow skills | `plugins/workflow/skills/<name>/` | Links another Workflow skill's references, routing, or handoffs, or another Workflow skill depends on it |
| 2. Standalone | Written here and useful alone | `skills/<name>/` | No dependency on a plugin skill |
| 3. Adapted | A standalone skill based on an upstream skill, with local changes | `skills/<name>/` with `THIRD_PARTY_NOTICES.md` (source and baseline commit) | `upstream-sync` compares it with upstream |
| 4. Downloaded | An upstream skill used unchanged | Outside this repository | Installed with `npx skills add <source>` and unchanged from its lock entry |
| Excluded | Organization-specific skills | Outside this repository | Depends on an employer's systems or repositories |

Host configuration is not a skill. `host-config/` holds the general global guidance (`host-config/guidance.md`, one file for every host), agent templates, output styles, and shared Claude auto mode rules that `scripts/host-config.mjs` applies to `~/.claude`, `~/.codex`, and `~/.agents`. The design system ships separately as the `design-system` plugin from `filipgutica/design-system`; the guidance names its skill, and host config does not install it. Host config ships from `main` without a version. Keep it free of employer-specific content and machine-specific paths; use `{{HOME}}` for the home directory. This repository is public, so a shared auto mode rule in `host-config/claude-settings.json` must hold no private details, such as hostnames, environment IDs, logins, or private URLs. A rule that needs them, or that fits only one machine, stays in that machine's own `~/.claude/settings.json`. Shared Field Guide preferences live in the user's dotfile, outside this repository; see [CONTRIBUTING.md](CONTRIBUTING.md#share-field-guide-preferences).

Skills that are not standalone set `metadata.internal: true`, so the skills CLI does not offer them. This covers plugin skills and repository development skills. Field Guide stays a plugin because it ships a hook.
Workflow Analytics owns its separate hub in `plugins/workflow-analytics`.

A standalone skill may require other standalone skills by name, as `full-send` requires `review-loop` and `babysit-pr`. It stops when one is missing, and its README row says to install them together. A skill that depends on Workflow skills belongs in the plugin.

## Principles

- Keep context small. Hosts see only names and descriptions; a selected `SKILL.md` names the one reference its route needs. `tests/workflow/validate-contracts.mjs` and `tests/skills/validate-skills.mjs` enforce the budgets.
- A public Workflow skill does not invoke another. The validator allows only the declared `test-audit` calls from `engineering` and `review`.
- Manual-only skills set `disable-model-invocation: true` and `allow_implicit_invocation: false`.
- Runtime payloads contain no tests or evaluation fixtures. Workflow ships no hooks and does not depend on Field Guide.
- Removed or renamed skills get no compatibility aliases. A change to an invocation name is a major release.
- Static contracts do not prove model behavior. Test that with a promptfoo guidance test.

## Site pages

- The site in `docs/site/` is written for people choosing or learning a skill.
- Explain what the skill is for and how to start.
- Do not copy `SKILL.md` steps. Link the `SKILL.md` for the exact contract.
- The README skill table row is the page's lede. Keep it to one line about what the skill is for.
- Do not repeat the lede in "What it does".
- When a skill's behavior changes, update its page in the same PR.

## Evaluation

promptfoo guidance tests verify that guidance behaves as intended. Ship a behavior change to a skill or host guidance only after a guidance test covers it and passes. For a change to activation text only, meaning skill descriptions and the pointers that choose a reference, a `pnpm eval:routing` run with no regressions is that test. Put the result table in the PR.

- `pnpm eval:<name>` runs a promptfoo guidance test: it checks a stated choice on fixed scenarios, base ref against working tree. Read [CONTRIBUTING.md](CONTRIBUTING.md#guidance-tests) before you add a scenario or a guidance test.
- Dry-run first, then run necessary subscription evals autonomously. Use `--required` only for applicable gates. On deferral, continue independent work and resume with `--wait` when appropriate. Never skip a gate. Ask before any extra charge or custom proxy. See [eval capacity](evals/README.md#subscription-capacity).
- Before you push a `SKILL.md` edit, run `pnpm eval:routing --dry-run`, then a real run. It compares skill and reference routing against the base branch through the local CLIProxyAPI.
- Before you push a change to the delegation guidance, the files in `host-config/agents/delegation/`, or `host-config/models.json`, run `pnpm eval:delegation --dry-run`, then a real run. It asks each host's main-thread model where the scenarios in `tests/host-config/delegation-scenarios.json` should run, with the guidance at the base branch and in the working tree. For a change to what a brief allows or how a failing task escalates, also run `pnpm eval:delegation-rules`, which scores the scenarios in `tests/host-config/delegation-rules-scenarios.json`.
- Before you push a change to the autonomy guidance, which says when to decide, ask the advisor, convene a council, or ask the user, run `pnpm eval:autonomy --dry-run`, then a real run. It scores the scenarios in `tests/host-config/autonomy-scenarios.json` the same way.
- Before you push a change to the Current state footer or the thread title rule, run `pnpm eval:handoff --dry-run` and `pnpm eval:footer --dry-run`, then real runs. The first scores rule choices in `tests/host-config/handoff-scenarios.json`. The second has the model write whole footers for `tests/host-config/footer-scenarios.json` and checks their links, next actor and length.
- Before you push a change to another host guidance rule, add scenarios for it and a control to a guidance test, then run it. `pnpm eval:host-rules` holds host guidance rules that no other test covers, in `tests/host-config/host-rules-scenarios.json`.
- Before you push a change to the coding rules in Engineering's "Keep the design small" section or its review reference, add a scenario for the new rule and a control to `tests/host-config/coding-standards-scenarios.json`, then run `pnpm eval:coding-standards`.
- Before you push a change to what a Workflow skill does, add scenarios for the new rule and a control to a guidance test, then run it. `pnpm eval:workflow-rules` holds Workflow rules that no other test covers, in `tests/workflow/workflow-rules-scenarios.json`.
- Each routable standalone skill has routing scenarios in `tests/skills/scenarios/<skill>.json`. Before you push a change to what a standalone skill does, add a rule scenario and a control to that file, then run `pnpm eval:skill-rules`.
- `evals/providers.yaml` lists one main-thread model per host, Opus for Claude and Astra for Codex. When a newer main-thread model ships, replace its predecessor there and run each guidance test with `--no-base --model <id>`. Every attempt must pass; a failing row is guidance to adjust for that model.
- Before you push a change to what `hill-climb` does, add scenarios for the new rule and a control to `tests/skills/hill-climb-scenarios.json`, then run `pnpm eval:hill-climb`.
- Before you push a change to how agents query guidance or documentation, or cite it after compaction, add scenarios for the new rule and a control to `tests/host-config/retrieval-scenarios.json`, then run `pnpm eval:retrieval`.
- Prefer deleting or narrowing a rule over adding one, and give each rule you keep the reason it exists. When a model's work looks shallow, try a higher effort setting before you add an instruction: extra structure often costs more tokens than it returns on current models.
- PluginBench (`~/code/pluginbench`) is paused. It compared guidance with vanilla and other guidance packages over whole tasks; the Workflow Analytics hub now judges guidance from real sessions. No change here requires a PluginBench run. The `pnpm eval:*` guidance tests stay: they check that a rule produces the intended choice in fixed scenarios.

## Checks and release

- Set up a fresh worktree with `pnpm install --frozen-lockfile`.
- Run one test file with `node --test tests/host-config/host-config.test.mjs` or one contract validator with `node tests/workflow/validate-contracts.mjs`.
- Run `pnpm check` before you commit. CI runs the same check.
- Use Conventional Commits. PRs merge by squash, so the PR title becomes the commit on `main` and must be a Conventional Commit too; CI lints it. Choose its type for the whole PR's release impact. semantic-release on `main` versions the plugins and both marketplaces. Do not edit versions by hand.
- Standalone skills ship from `main` when they merge and have no version. semantic-release bumps the plugins for every release, so a `BREAKING CHANGE:` footer belongs only on a change that breaks a plugin or marketplace. Describe a breaking standalone-skill change in the PR description.
- Once this rule is on `origin/main`, an agent doing work that `filipgutica` authorized may squash-merge the PR it opened for that work into `main` without asking. The exact head it merges must pass every merge gate in the maintainer's global guidance: required checks, verified behavior, and the review its risk needs, with every blocker, should and recheck closed.
- Use the `release-and-refresh` skill to ship a change and refresh local Claude and Codex installs.
- Repository development skills live in `.agents/skills/<name>/`, with a relative `.claude/skills/<name>` link and a `.gitignore` exception for that link.
