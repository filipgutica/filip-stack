# How the guidance tests work

The guidance tests use [promptfoo](https://www.promptfoo.dev/). The main-thread suites send a model a fixed scenario with guidance in its prompt and read the choice it states. By default it compares two versions of that guidance, the version at a base ref and the version in the working tree, to catch regressions from a change. With `--no-base` it runs only the working tree and requires every attempt to pass, to check the current guidance on a model.

This page explains how the parts fit together. To add a scenario or a test, or to run one, read [Guidance tests in CONTRIBUTING.md](../CONTRIBUTING.md#guidance-tests).

## The tests

| Command | Config | Module | Guidance in the prompt | Scenarios |
| --- | --- | --- | --- | --- |
| `pnpm eval:analytics-setup` | `analytics-setup.yaml` | `analytics-setup.mjs` | Workflow Analytics setup | `tests/workflow-analytics/setup-scenarios.json` |
| `pnpm eval:routing` | `routing.yaml` | `routing.mjs` | Catalog of every skill a model can route to, then one skill's body | `tests/workflow/contract-scenarios.json` and the `routing` lists in `tests/skills/scenarios/<skill>.json` |
| `pnpm eval:delegation` | `delegation.yaml` | `host-guidance.mjs` | Rendered global guidance, then the host's file from `~/.agents/delegation/` | `tests/host-config/delegation-scenarios.json` |
| `pnpm eval:autonomy` | `autonomy.yaml` | `host-guidance.mjs` | Global guidance rendered by `scripts/host-config.mjs` | `tests/host-config/autonomy-scenarios.json` |
| `pnpm eval:delegation-rules` | `delegation-rules.yaml` | `delegation-rules.mjs` | Rendered global guidance, then the host's file from `~/.agents/delegation/` | `tests/host-config/delegation-rules-scenarios.json` |
| `pnpm eval:footer` | `footer.yaml` | `footer.mjs` | Global guidance rendered by `scripts/host-config.mjs` | `tests/host-config/footer-scenarios.json` |
| `pnpm eval:handoff` | `handoff.yaml` | `handoff.mjs` | Global guidance rendered by `scripts/host-config.mjs` | `tests/host-config/handoff-scenarios.json` |
| `pnpm eval:host-rules` | `host-rules.yaml` | `host-rules.mjs` | Global guidance rendered by `scripts/host-config.mjs` | `tests/host-config/host-rules-scenarios.json` |
| `pnpm eval:workflow-rules` | `workflow-rules.yaml` | `workflow-rules.mjs` | The Workflow files that hold the rules under test | `tests/workflow/workflow-rules-scenarios.json` |
| `pnpm eval:coding-standards` | `coding-standards.yaml` | `coding-standards.mjs` | Engineering and its review reference | `tests/host-config/coding-standards-scenarios.json` |
| `pnpm eval:skill-rules` | `skill-rules.yaml` | `rules.mjs` | The `SKILL.md` of the standalone skill, or Field Guide, that owns the scenario, plus any files the scenario lists | The `rules` lists in `tests/skills/scenarios/<skill>.json` |
| `pnpm eval:hill-climb` | `hill-climb.yaml` | `hill-climb.mjs` | The `hill-climb` skill and its references | `tests/skills/hill-climb-scenarios.json` |
| `pnpm eval:retrieval` | `retrieval.yaml` | `retrieval.mjs` | Global guidance rendered by `scripts/host-config.mjs`, then the Field Guide skill | `tests/host-config/retrieval-scenarios.json` |

## Check both default reviewers

The skill-rules suite asks the lead whether to continue review. This separate
probe sends Opus 5.6 and Sol 6.2 at high effort the recheck brief from the working tree and a patch.
It gives no answer choices. The three cases differ by one line. Each reviewer must
approve a clean fix, identify a new upper-bound regression, or keep the
original finding open. Each patch contains the same unrelated bug.

Validate locally, then run the 18 paid calls with approval.

```sh
pnpm exec promptfoo validate -c evals/review-recheck.yaml
CLIPROXY_API_KEY="$(cat ~/.config/secrets/cliproxy-client-key)" \
  pnpm exec promptfoo eval -c evals/review-recheck.yaml --repeat 3 --no-cache --no-share
```

The scorer checks the verdict, IDs, location and evidence in the reply.
Inspect failures for formatting differences. These synthetic examples test
the review brief. They cannot measure how many live rounds a team saves.

## Check the lead's review updates

Run `pnpm exec promptfoo validate -c evals/review-outcomes.yaml`. With approval,
use the command above with `evals/review-outcomes.yaml` instead. Three repeats
on both providers make 24 calls. The lead writes an update without answer
choices. The nightly collector scores its counts for a mixed review, a
regression, a clean recheck and a timeout. A missing summary only passes
on timeout. This tests the skill in isolation, not live adoption.

## Compare Claude output styles

`evals/output-style.yaml` gives Opus 5.6 the rendered Claude guidance and either
Claude Code's built-in Concise style or host-config's Brief style. It then asks
for a final message after a merged PR, a progress update, and a recommendation.
The scorer checks a word budget before the Current state footer, the footer
itself, a bold first line where the test asks for one, and that no bullets are
nested. Validate locally, then, with approval, run the command above with
`evals/output-style.yaml`. Three repeats make 18 calls. Compare the two
columns: the probe shows length and shape, not whether the reply is right.

## Files

| File | Role |
| --- | --- |
| `<name>.yaml` | promptfoo config: two prompts labeled `base` and `working tree`, the providers, a test generator, and one `javascript` assertion |
| `providers.yaml` | One main-thread model per host (Opus 5.6 and Astra 6.3), through the local CLIProxyAPI. The label (`claude` or `codex`) names the host whose guidance a prompt renders. |
| `host-guidance.mjs`, `routing.mjs`, `rules.mjs` | Prompt functions, test generators, and scoring. `rules.mjs` builds every rules test: `rulesEval` for a fixed set of files, and the skill-rules tests |
| `workflow-rules.mjs`, `coding-standards.mjs`, `hill-climb.mjs`, `retrieval.mjs`, `handoff.mjs`, `delegation-rules.mjs`, `host-rules.mjs` | Rules tests that `rulesEval` builds |
| `budget.mjs` | Checks subscription capacity and reserves calls in `~/.cache/filip-stack` |
| `skill-scenarios.mjs` | Reads `tests/skills/scenarios/<skill>.json` and the `--no-base` and `--skill` options |
| `reply.mjs` | Parses the span from the first `{` to the last `}` in a reply as JSON. Invalid JSON is a failed answer, not an error. |
| `run.mjs` | The `pnpm eval:<name>` entry point: options, validation, the promptfoo run, reading its JSON export, printing the tables, and the exit code |
| `gate.mjs` | Functions that compare the two versions and format the result tables |
| `../tests/evals/` | Gate tests, dry runs, and an end-to-end run against a local stub |

## One run

```mermaid
flowchart LR
  R[run.mjs] --> V[promptfoo validate]
  V --> P[render both versions]
  P --> E[promptfoo eval]
  E --> G[gate.mjs]
  G --> T[tables and exit code]
  E --> S[(promptfoo results store)]
```

1. `run.mjs` reads the options and sets `EVAL_BASE_REF`, `EVAL_NO_BASE`, and `EVAL_SKILL`, which the prompt functions and test generators read.
2. It runs `promptfoo validate` on the config, and checks that the base ref exists unless the run has no base.
3. It generates the tests and renders the versions they use, so a read error fails before any model call.
   - In a comparison, routing selects only the tests a change can affect (see below). With none selected, the run exits 0.
4. It counts only matching tests per model. `--dry-run` stops here. Validation uses a temporary Promptfoo directory for dry runs so a read-only home works and saved results stay untouched.
5. After [checking capacity](#subscription-capacity), it sets `EVAL_HOSTS` to exclude tests for unselected providers and runs `promptfoo eval` with `--repeat <attempts>`, `--no-cache`, and `--max-concurrency 4`. Without a base, it adds `--filter-prompts '^working tree$'`. For each test, prompt, and provider:
   - The prompt function returns the system and user messages for its version.
   - The provider sends only `model` and `messages`.
   - The assertion classifies the reply into a choice and passes when the scenario accepts it. Its reason is the choice.
6. promptfoo saves the run to its local results store, which `pnpm eval:view` opens.
7. `run.mjs` reads promptfoo's JSON export, passes the rows to `gate.mjs`, prints one table per model, and exits 1 on any failing row.

## How a version is rendered

Prompt functions render each version lazily and cache it once per process. The runner renders both versions to check the base ref, then promptfoo runs in its own process and renders them again. Loading a module runs no git command, so `promptfoo validate` works on a shallow CI checkout.

The base ref supplies only the guidance. Both versions use the working tree's scenarios, accepted answers, assertion code, and, for delegation, the model roster in `host-config/models.json` that classifies replies.

| Test | Base ref | Working tree |
| --- | --- | --- |
| delegation, delegation-rules, autonomy, handoff | `git archive` of `host-config/`, `scripts/host-config.mjs`, and `plugins/field-guide` into a temporary directory, then `host-config.mjs apply` into a temporary home | `host-config.mjs apply` from the repository into a temporary home |
| routing | `git show` of each `SKILL.md` under `plugins/workflow/skills`, `skills`, and `plugins/field-guide/skills` | The files on disk |
| workflow-rules, coding-standards, skill-rules, hill-climb | `git show` of each rule file; a file the ref does not have is left out | The files on disk |
| retrieval | Host guidance as for delegation, then the Field Guide skill as for the rules tests | The same, from the working tree |

## Scenarios and scoring

- `metadata.scenario` holds the scenario `id` and groups a scenario's rows in the gate.
- Delegation, autonomy, and the rules tests turn each scenario into one test, described by its `id`.
  - Accepted answers sit in `metadata`, not `vars`, because promptfoo expands an array var into one test per element.
  - `accept` is one list, or a list per host. The assertion picks the list for the provider label.
  - `host` limits a scenario to one host, for a rule that only that host's delegation file holds.
- The footer test has the model write a whole Current state footer from fixed facts. Code then checks that each Item links to the right place, the user's steps name the user, PR check totals and review verdicts agree with the facts, cells stay short, no link is invented, and the last line gives the right Ready to close.
- A host or retrieval scenario can supply `hookContext` for simulated Field Guide hook output. The runner puts that field in host context and keeps `task` in the user message.
- Routing turns each scenario into one or two tests:
  - `<id> skill`, unless the scenario is `explicit`: it passes when the chosen skill equals `expectedSkill`, where `null` means no skill, or is listed in `alsoAccept`.
  - `<id> reference`, when the scenario has an `expectedReference`: pick the single most relevant linked file. Extra guesses fail.
  - Validators reject explicit scenarios without a reference because they would generate zero checks. The gate passes an attempt only when every test of the scenario passes.
- The routing catalog lists every skill without `disable-model-invocation: true`. A manual-only skill appears only in `explicit` scenarios, which test its reference pointers; its rules go in `skill-rules`.
- In a comparison, routing runs a skill step only when the catalog (a routable skill's name or description) changed, and a reference step only when its skill's body changed. A scenario whose expected skill the base cannot offer is treated as `needsNewGuidance`.
- `--skill <name>` selects the scenarios in that skill's file, plus any other scenario that expects or also accepts it. It implies `--no-base`.

## The gate

promptfoo scores each answer alone. Comparing two prompts takes a step after the run, so `run.mjs` sets `PROMPTFOO_FAILED_TEST_EXIT_CODE=0` and `gate.mjs` decides.

1. It groups result rows into attempts: one repeat of one scenario, for one version and one model.
2. It stops the run if any row is a provider error, or if a scenario has the wrong number of attempts.
3. It counts passing attempts per version. In a comparison, a row regresses when:
   - the working tree passes fewer attempts than the base, or
   - the scenario is marked `needsNewGuidance`, does not gain over the base, and the working tree misses an attempt.
4. Without a base, a row fails when the working tree misses any attempt. The base column shows a dash.
   A replay `catch` row fails on any missed attempt, with or without a base. Each model's table ends with its replay catches and rounds saved: each `churn` row's `roundsAfter`, weighted by its passing attempts.
5. Any regressed or failing row makes the run exit 1.

## Find scenarios that test nothing

`--base none` compares the working tree with no guidance at all, for every eval except routing. A `needsNewGuidance` scenario that both models pass without guidance does not show that the rule works. Remove it, or make it harder, unless it guards a safety boundary. A control is expected to pass both ways.

## Subscription capacity

Run the dry run first. It lists planned calls per model without reading account
usage or reserving capacity. Count matching cases × attempts × prompt versions.
For example, `pnpm eval:delegation-rules --dry-run` counts 19 Claude and 24
Codex cases, or 114 and 144 calls at three attempts against two versions.

The runner checks [model usage](../host-config/agents/scripts/model-usage.mjs)
before dispatch. All selected providers must fit. It never substitutes another
model or drops a required check.

| Condition | Action |
| --- | --- |
| Fresh readings with enough capacity | Proceed through the subscription proxy, including runs above 2,500 calls. |
| The usage reader flags a relevant window as short | Defer optional runs. Use `--required` only for checks the change needs, up to 3,000 planned calls per provider under pressure in 24 hours. Healthy runs count only against the global ceiling. |
| Any relevant window is at least 90% used, has reset without a fresh reading, or usage is missing, invalid or over six hours old | Defer even required work. Check the usage reader if the signal stays unavailable. |
| The combined rolling 24-hour total would exceed 12,000 | Defer. There is no override. A single run larger than this must be split. |
| A different proxy or additional charges are needed | Ask the user first. Only pass `--approved-proxy` for an explicitly approved custom route and cost. It cannot override capacity checks. |

The reader flags a projected shortage at least ten percentage points ahead
of pace. A fresh window can lack a reset date (for example before first use).
When present, the reset timestamp must be valid and in the future.

A deferred run exits 75 without calling a model. Continue independent work.
For automatic resumption, run the same command with `--wait` in a background
terminal in a stable checkout. It reloads the inputs and checks capacity every 15 minutes. Stop and
replan if inputs change. A deferral never counts as a pass.

The standard route is the local CLIProxyAPI subscription endpoint on
`127.0.0.1` or `localhost` at port 8317 under `/v1`. Configure the proxy
for subscription accounts only, with paid fallback disabled. Remote proxies
require HTTPS and an explicit key via `--api-key-file` or `CLIPROXY_API_KEY`. The reader must
track those accounts. The runner cannot verify the proxy's internal routing
or predict the token cost of a batch. The reserve is checked at admission.

Inspect `~/.cache/filip-stack/eval-call-budget.jsonl` locally. Each reservation
records the suite, priority, provider, model, measured window percentages
and planned calls. Deferrals append a refund with the same ID and reasons.
Existing records count toward the global ceiling. Interrupted runs retain
their reservations for 24 hours. Totals are per user on this machine.
Planned calls exclude provider retries and do not measure spend.
The three standalone probes above use promptfoo directly and still need approval.

## Environment

| Variable | Use |
| --- | --- |
| `CLIPROXY_API_KEY` | Key for the CLIProxyAPI. Prefer the file: without this variable the runner reads `~/.config/secrets/cliproxy-client-key`, and `--api-key-file` names another file. |
| `CLIPROXY_BASE_URL` | Overrides the default `http://127.0.0.1:8317/v1`. Custom routes require approval. |
| `EVAL_BASE_REF` | The base ref, `origin/main` when unset. `run.mjs` sets it from `--base`; set it yourself to compare another ref in a direct run. |
| `EVAL_NO_BASE`, `EVAL_SKILL` | Set by `run.mjs` from `--no-base` and `--skill`, so promptfoo's test generators select the same tests. |
| `PROMPTFOO_CONFIG_DIR` | promptfoo's home and results store. The tests point it at a temporary directory. |

`run.mjs` turns off promptfoo telemetry and update checks.

## Run promptfoo directly

`pnpm eval:<name>` is the supported entry point. To debug one scenario, you can call promptfoo yourself; the gate does not run then.

```sh
EVAL_BASE_REF=origin/main pnpm exec promptfoo eval -c evals/autonomy.yaml \
  --filter-pattern '^paid-eval-run$' --repeat 1 --no-cache
```

This makes paid calls. promptfoo exits 100 when any answer fails, including expected failures at the base.

## Limits

- A test checks the choice a model states in one call, not what an agent does across a task.
- Three attempts cannot separate a one-attempt difference from noise.
- The routing catalog holds only this repository's skills. Collisions with downloaded or employer skills stay unmeasured.
- The scenarios, the accepted answers, and the guidance come from the same author.
