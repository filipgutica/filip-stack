# Filip Stack

Filip Stack is a set of skills, plugins, and machine setup for developers using
Claude Code and Codex, with plugin support for Antigravity. A **skill** is a
folder of instructions an agent loads when a task matches it, such as reviewing
a branch or writing a plan. A **plugin** packages skills or hooks so a host can
install and update them together. The
[Filip Stack site](https://filipgutica.github.io/filip-stack/) documents each
skill.

For scheduled repository maintenance, see [Restore the daily T3 gates on WSL](scripts/schedule-gates/README.md).

## Try Workflow

Workflow is a plugin with five skills for everyday engineering: planning, code
changes, review, test audits, and technical writing. Install it from this
repository's plugin marketplace, a catalog that `claude plugin` and
`codex plugin` read:

```sh
# Claude Code
claude plugin marketplace add filipgutica/filip-stack
claude plugin install workflow@filip-stack

# Codex, then restart Codex so a new session loads the plugin
codex plugin marketplace add filipgutica/filip-stack
codex plugin add workflow@filip-stack
```

Before asking Engineering to open PRs, install its default independent reviewer
separately. Run this command from your home directory.

```sh
npx skills add filipgutica/filip-stack -g -a claude-code codex -s review-loop -y
```

To try a read-only review, open a repository with changes on a branch and ask:

> Review the changes on this branch against main.

The agent picks `review` on its own. It reads every changed file and reports
findings ranked by impact with file and line numbers, or says it found nothing
backed by evidence. It changes no files.

## What else is here

| Part | What it is | How it installs |
| --- | --- | --- |
| [Workflow](#workflow) | Five skills for engineering tasks | Plugin |
| [Standalone skills](#standalone-skills) | Independent skills you install individually | Skills CLI |
| [Field Guide](#field-guide) | Memory of your preferences, corrections, and lessons | Plugin |
| [Workflow Analytics](#workflow-analytics) | View counts of coding sessions, reviews, and delegates in a separate hub | Plugin |
| [Guardrails](#guardrails) | Shell hooks blocking AI attribution, prompting before 1Password commands, and requiring explained approval prompts | Plugin |
| [Host config](#host-config) | Shared global guidance and agent profiles across machines | Homebrew CLI and a checkout |
| [Design system](https://github.com/filipgutica/design-system) | Design language agents follow for visual work | Plugin, from its own marketplace |

## Workflow

Describe your task in plain language. The host selects the matching skill and
loads the references the task needs.

| Skill | Use |
| --- | --- |
| `engineering` | Makes and verifies code changes. Install `review-loop` for PRs. |
| `planning` | Writes a direction, specification, PRD, ADR, implementation plan, or tickets from what the repository shows. |
| `test-audit` | Checks for duplicate or weak tests and verifies that removing tests preserves coverage. |
| `review` | Inspects one change or document read-only and reports findings with evidence. |
| `technical-writing` | Writes or revises technical documents so readers can act on them without guessing. |

Plans and other writing stay in the conversation, and ordinary changes create
no extra files unless you ask for one. Your instructions and your repository's
guidance override Workflow's defaults. Workflow installs no hooks.

Update installed plugins:

```sh
# Claude Code
claude plugin update workflow@filip-stack
claude plugin update field-guide@filip-stack
claude plugin update guardrails@filip-stack

# Codex, then restart Codex
codex plugin marketplace upgrade filip-stack
```

### Antigravity

Antigravity has no third-party marketplaces, so install the plugins directly
from this repository. One command installs Workflow, Field Guide, and
Guardrails; run it again to update them:

```sh
agy plugin install https://github.com/filipgutica/filip-stack
```

Remove a plugin with `agy plugin uninstall <name>`. Antigravity reads each
plugin's `.antigravity-plugin/plugin.json`: Guardrails runs as a `run_command`
hook, and Field Guide installs its skill only because its lifecycle hooks need
Claude Code or Codex.

## Standalone skills

Install only the standalone skills you need with the
[skills CLI](https://github.com/vercel-labs/skills).

| Skill | Use |
| --- | --- |
| `agent-ready-environments` | Audits or sets up a repository so agents can check their own work. |
| `babysit-pr` | Watches a PR through CI and automated review and fixes verified problems within its scope. Adapted from [tstack](https://github.com/t3dotgg/tstack). |
| `catch-up` | Recommends whether to continue or drop the work when you return to a thread, in four lines. |
| `checkpoint` | Records current work, evidence, and next actions for a pause or handoff. |
| `council` | Asks several models separately to answer a question, review a plan, or gate a PR. Adapted from [tstack](https://github.com/t3dotgg/tstack). |
| `de-slop` | Finds unnecessary code and tests in a repository, or redundant controls, copy and steps in a product, and estimates what you could safely remove. |
| `delegate-e2e` | Gives another agent ownership of a task through delivery while you keep working in the current thread. |
| `drift-audit` | Checks whether a project still serves the people it was built for and which decisions are worth revisiting. |
| `full-send` | Takes a change or PR through review and CI, then merges it or returns a verdict. Needs `review-loop`, `babysit-pr`, and `council`. Adapted from [tstack](https://github.com/t3dotgg/tstack). |
| `full-stop` | Takes a change or PR through review and CI and leaves the merge to you. Needs `full-send`, `review-loop`, `babysit-pr`, and `council`. Adapted from [tstack](https://github.com/t3dotgg/tstack). |
| `grill-me` | Questions a proposal one decision at a time to expose assumptions and settle consequential choices. Adapted from [Matt Pocock's skills](https://github.com/mattpocock/skills). |
| `guidance-audit` | Checks agent instructions, skills, and proposed rules against the current OpenAI and Anthropic guides for the models that run them. |
| `hill-climb` | Improves a working change, or climbs toward a named goal, in small rounds, and keeps an edit only when it wins under the chosen rule: blind judges, a score, or both. Needs `council`. |
| `home-repo` | Sets up a home repo where agent sessions start for work that spans several repos. |
| `interface-design` | Designs, builds, reviews, or checks interfaces, their wording, and their accessibility. Adapted from [frontend-design](https://github.com/anthropics/skills) and [Taste](https://github.com/Leonxlnx/taste-skill). |
| `jira-work-links` | Creates or checks Jira relationships and verifies the PRs and commits behind an issue. |
| `pr` | Writes a pull request description a reviewer can check quickly. Adapted from [Matt Pocock's skills](https://github.com/mattpocock/skills). |
| `pr-review-churn` | Finds review objections that recur across your GitHub PRs and proposes guidance to prevent them. |
| `pr-sweep` | Ranks PRs by benefit and risk. With your permission, it fixes small blockers, closes superseded PRs and merges only high-benefit, low-risk changes. |
| `review-loop` | Reviews a change once with one read-only reviewer, fixes in-scope findings and rechecks them at most once. Adapted from [tstack](https://github.com/t3dotgg/tstack). |
| `scroll-story` | Presents a proposal, explainer, or guide as a scroll-driven page with illustrations that act out each section. |
| `short-film` | Turns a brief into an animated film or recuts an existing video into standalone YouTube Shorts and Instagram Reels. Developer demos adapted from [motion-skills](https://github.com/iart-ai/motion-skills). |
| `simplify-pass` | Simplifies selected code after an independent review, preserving its observable behavior. |
| `thread-record` | Keeps a private, explorable history of requests, decisions and results across a thread. |
| `todos` | Keeps the items you defer for later in one list that any agent on any machine can read and clear. |
| `vue-best-practices` | Guides Vue component, composable, and test work with explicit state ownership and component contracts. |
| `walkthrough` | Explains a change in parts and waits for your acceptance of each part. |

List skills, install one by name, or install a skill with the skills it needs:

```sh
npx skills add filipgutica/filip-stack --list
npx skills add filipgutica/filip-stack -g -a claude-code codex -s <name> -y
npx skills add filipgutica/filip-stack -g -a claude-code codex -s full-send full-stop review-loop babysit-pr council -y
npx skills add filipgutica/filip-stack -g -a claude-code codex -s hill-climb council -y
```

- **Updates:** Re-run `npx skills add` for each skill. Standalone skills ship
  from `main` with no version. Avoid `npx skills update`, which installs into
  every detected agent.
- **Locations:** The skills CLI installs each skill into
  `~/.agents/skills/<name>` for Codex and symlinks `~/.claude/skills/<name>` to
  it for Claude. Workflow and Field Guide skills install only with their
  plugins.
- **Saved notes:** Unless you name a path, `checkpoint`, `grill-me`, and
  `walkthrough` save notes under `~/.engineering-workflow/<project-or-subject>/`
  in `checkpoints/`, `grills/`, and `walkthroughs/`. A grill log can also live
  beside the document it questions.

## Field Guide

Field Guide is a separate, optional plugin. It stores durable preferences,
corrections, and recurring lessons in `~/.field-guide`, so you do not repeat
them each session. The
[Field Guide page](https://filipgutica.github.io/filip-stack/field-guide/)
explains what it saves, how confirmations work, and how maintenance runs.

Add the marketplace first, as [Try Workflow](#try-workflow) shows:

```sh
claude plugin install field-guide@filip-stack   # Claude Code
codex plugin add field-guide@filip-stack        # Codex, then restart Codex
```

- Installing it opts into its `SessionStart`, `UserPromptSubmit`, and
  `PostToolUse` lifecycle hooks. `PostToolUse` injects guidance you tagged for a
  merge, new PR, or 1Password secret read after a successful `gh pr merge`,
  `gh pr create`, or `op read`, `op item get`, `op inject`, or `op run` in the
  main thread, including a 1Password read piped on or inside `$(…)`.
- Workflow does not invoke or depend on Field Guide. Your current instructions,
  live code, and repository contracts always outrank stored guidance.
- To confirm a stored record yourself, send `confirm fg:<id>` as the entire
  prompt in a main thread; to approve a proposed merge of confirmed records,
  send `confirm fg:proposal:<id>`.
- An optional nightly report reads sessions in folders you opt in, counts
  corrections and repeated preferences, and offers a short report on your next
  prompt, with a local dashboard of those counts. Workflow Analytics counts
  review loops, delegates, and token use. See
  [nightly-report.md](plugins/field-guide/skills/field-guide/references/nightly-report.md).
- To share guidance between machines, run `field-guide-hub.mjs setup` on one
  always-on Linux host and `field-guide.mjs hub join --url <hub>` on each
  machine; `hub status` checks that every machine exchanged and sent a receipt.
  See [the hub service reference](plugins/field-guide/skills/field-guide/references/storage.md#hub-service).
- Merges and archives applied by Field Guide or its nightly maintenance script
  are journaled and reversible for 90 days. While confirmation history is
  intact, maintenance never archives or merges guidance you ever confirmed. See
  [dreaming.md](plugins/field-guide/skills/field-guide/references/dreaming.md) for
  the full maintenance rules.

## Workflow Analytics

Try the hub with synthetic data from a source checkout. The browser check
starts the hub, sends the fixture, exercises the seven pages, and exits.

```sh
pnpm --dir apps/workflow-analytics-ui install --frozen-lockfile
pnpm --dir apps/workflow-analytics-ui build
node scripts/hub-ui-assets.mjs manifest
pnpm --dir apps/workflow-analytics-ui exec playwright install chromium
pnpm --dir apps/workflow-analytics-ui test:browser
```

An installed hub includes the compiled UI. Run
`node <plugin>/scripts/workflow-analytics-hub.mjs serve --dev` and open
`/overview` at the loopback URL it prints.

Choose **7**, **14**, **28**, **90** or **180 days** on any page. The hub uses
closed activity dates through yesterday. A selected range follows you between
pages and limits weekly downloads. **Page updated** is the time the hub
calculated the page and its suggestions. Reload for a new snapshot. The latest
report date tells you how recent the data is. It can differ by machine.

**Overview** opens on a row of metric cards. Press a card to see its daily
trend, its breakdown and each machine's share below. Choose a machine in that
panel to narrow it. A machine without a figure says why, such as "Not collected
here" or "Not scored yet". **Flow** under **New tokens** follows them [from machine
to model to agent](#where-new-tokens-went), **Models** splits each day by model,
and **Launches** under **No follow-up** shows the sub-agents started.
Your choice is part of the page address, so **Back** undoes it and a new date
range keeps it. **Counts** swaps the chart for the numbers behind it, and the
information icon beside the title explains how they are measured. The table icon
on a chart shows its plotted values.

**Rounds per PR** counts each pull request once per machine, with all its rounds
in the period, on the day of its last one. The days then add up to the headline.
A day on which no pull request had its last review is a gap.

Below the panel, one card compares the metric with the period before it day by
day, one ranks the models by tokens and one shows machine coverage. The first
card appears only when a day and the one it lines up with both have a figure. A machine counts as missing from its first
report on, so one that joined later leaves the earlier days complete, and the
card names it.

A card compares its figure with the period before it only when every machine
that sends that count sent it on every day of both. Otherwise the panel says why
there is no comparison. Corrections from before the baseline date are never
compared with later ones, and 180 days has no earlier period.
The change is a percentage of the earlier figure. From zero there is no
percentage, so the chip shows the plain difference. A figure that is itself a
percentage changes in points, such as "3 pts". A card with no chip or
period has nothing complete to compare with. Green is better and red is worse,
for the metrics where one direction is better: fewer corrections, fewer rounds
per PR, more launches with no follow-up, and fewer misses. Other changes stay
neutral.

The line under the title lists stale machines, days with missing reports and
unavailable T3 readings. Press one to see the evidence. A card's total uses the
reported days. A daily count leaves a gap when any expected machine is missing,
because fewer machines would look like a drop. A daily rate pools the machines
that did report. **Machine coverage** shows each machine's days. Press a row
for its missing days and its own counts.

**T3 cards answered** counts answered question cards
and permission decisions across all projects, including archived threads.
One reply to a bundle counts once. A local wording match assigns the first
applicable topic in this order — evals, review passes, access, delivery,
other. An eval mention does not establish a spending request. Allowed includes
approval for the session. Declines count, cancellations do not. The records
cannot establish who answered, why the work paused or how often you checked
the app. Ordinary chat and permissions handled outside T3 are excluded.

Upgrade the hub first. This optional source is independent of transcript
roots. It reads the local T3 request and question records in
`~/.t3/userdata/statev2.sqlite` read-only. Only seven daily counters per
source leave the machine. No question, command, answer or identifier is
added to the report. Dates follow the client's calendar at resolution time.

1. Inspect setup with `node plugins/workflow-analytics/scripts/workflow-analytics.mjs setup --t3-requests local --dry-run`.
   Run it again without `--dry-run` to include future reports. To stop
   collection use `--t3-requests off`. Omitting the flag keeps the setting.
2. On WSL with a second native T3 installation, `local-and-windows` also
   runs the same reader under Windows Node installed in Program Files.
   Each system opens its own store. Both use the WSL calendar.
3. Preview a completed range since enrollment, then optionally add missing
   counts to existing native reports. For example, from the repository root:

   ```sh
   node plugins/workflow-analytics/scripts/workflow-analytics.mjs t3-requests --from 2026-12-01 --to 2026-12-07
   ```

   Repeat with `--save` to fill gaps. The next enabled push sends updated
   reports. Imported dates and existing readings stay unchanged. A missing,
   locked or incompatible database is unavailable. Check **Counts**
   and retry the range after recovery. Days before the earliest retained
   thread have no reading. T3 can prune history, so past counts may be low.

**Prompts to handoff** counts typed prompts through each interactive session’s first
reply ending in `Ready to close: Yes`. The mean divides the total prompts
by the sessions that reached that point during the period. It includes the
opening request and earlier prompts even across midnight. Sessions whose
first typed prompt predates the client’s start date are excluded, as are
marked Codex forks where copied history has no reliable boundary. The first reply
marks the agent’s handoff. It cannot confirm thread closure or distinguish
a useful clarification from rework or added scope. The client sends only
three new daily counts (sessions, prompts and one-prompt sessions). Older
reports remain unmeasured. Upgrade the hub before collectors.

**Counts** shows the numbers behind the mean. Delegate follow-ups are
a separate measure. No follow-up does not establish successful completion.
Review launches and other launches are counts, without a link between them.
Token share describes usage, without telling you whether to change models.

Press **days with missing reports** to see which machines lack daily reports in
the selected range after each machine’s first report.
Yesterday can appear missing on Overview and Field Guide until the nightly runs finish.
A new push might have delivered an old report. Check `lastCollect` with
`node "$client" status` on the machine with the gap. A missing row alone
cannot tell you why it is absent.
The hub cannot attribute tokens to a PR or task, or measure the cost of
individual guidance entries.

**Machines** compares [tool errors and token use by
machine](#errors-and-efficiency-by-machine), for one model at a time. Open it from
the menu, or press **Compare** beside **By machine** on Overview.

**Log** lists recent sessions, review rounds and delegates, each with a short
summary. Press a row for its details: a session's prompts, turns, tool calls and
tokens by model, a round's findings, decisions, models and the other rounds of
its loop, or a delegate's role, provider, restart and follow-ups. Rounds and
follow-ups outside the selected dates are not included. The page gets counts,
dates, fixed categories and listed model names, and no title, text, path or
identifier.

#### Where new tokens went

**Flow** draws one path for each machine, model, and main agent or sub-agents.
Every column adds up to the **New tokens** card for the same dates and machine. A
session that used several models counts each model's own tokens.

With more than six models, the largest five have a name and the rest share
**Other**, with how many it stands for. The drawing leaves out `claude-` from
model names, so they fit a phone. **Counts** lists every model by its whole name,
on each machine.

A machine says "No data" when it sent no report, or when its sessions have no
token record. One that reported and ran nothing shows 0. Tab to the drawing and
use the arrow keys to read it, or press the table icon for its values.

#### Errors and efficiency by machine

**Machines** puts each machine's figures for one model side by side. **Model**
sets what every number on the page is for: one model, or everything on one host.
Each host lists all of its models together first, then each one by new tokens.
Claude and Codex are never in the same comparison.

The page opens on the model with the most new tokens, of those that at least two
machines used for 100 results or 20 turns. `codex-auto-review`, which Codex starts
by itself to check its own requests, comes first only when no other model can be
compared. The choice is in the page address, so you can link to it.

| Figure | How it is counted |
| --- | --- |
| Setup errors per 1,000 tool results | Failed commands and file calls whose message names a gap in the machine's setup, divided by the results of sessions that looked for one. They are also in the errors below |
| Errors per 100 tool results | Command, file, MCP, refused and other errors, divided by `results`. Harmless and unknown results are listed apart and are not errors |
| New tokens per tool result | Input, output and cache writes, divided by `results`, on days with counts only |
| New tokens per turn | Input, output and cache writes, divided by turns, on every reported day |

**At a glance** names the machines with the lowest and highest error rates, of
those with 1,000 results, and only when the gap is more than three standard errors.
Otherwise it says that there is no clear difference.

The sample size is beside each figure. A machine needs 100 results, or 20 turns,
for one, and 1,000 results for setup errors. Otherwise its row says why, and a dash is never a zero:

| Row says | Meaning |
| --- | --- |
| No reports | The machine sent nothing for these dates |
| No sessions on this model alone | It reported, but no session used only this model. A session that used several models is under **Several models**, not under each one |
| No such sessions | It reported no session of several models, or of an unknown model |
| No Claude sessions, No Codex sessions | It reported, but ran nothing on this host |
| No counts yet | No session with counts has arrived. Update its client, or wait for its next report |
| No causes yet | Its counts come from before setup errors. Update its client, or wait for its next report |
| Not counted those days | It ran this only on days without counts |
| No tokens recorded | Its sessions here have no token record, which is not the same as 0 tokens |
| Only 40 results | Too few to compare |

When no machine has counts for the choice, one line says so in place of the error
and per-result figures, and tokens per turn is all there is to compare. When only
some of a machine's days have counts, the card says how many, such as
"Results counted on 2 of 4 days on laptop". **Counts** shows the numbers behind
the rates. Machines do different work, so a gap shows a difference and not its
cause.

The Machines page data has an `efficiency` entry for each machine, day and host
(Claude or Codex), in total and by model. Each entry holds sessions, typed
prompts, turns, tool calls, wall minutes and new tokens, with these counts under
`reliability`:

| Count | Claude | Codex |
| --- | --- | --- |
| `results` | A tool result | A completed item with a tool's status, or a failed script that none of its items explains |
| `errors.command` | A failed Bash or PowerShell call, or one where Claude Code flags a failure that the exit code hides | A command with status `failed` |
| `errors.file` | A failed read, edit or write | A failed file change, or a patch that did not apply |
| `errors.mcp` | A failed MCP call | A failed MCP call |
| `errors.denied` | A call that a person, rule, hook or classifier refused | A declined item, or a fixed refusal message |
| `errors.other` | Any other tool | Any other tool or script |
| `harmless` | A nonzero exit that Claude Code reads as no match or a difference | A failed `rg`, `grep` or `git grep` with exit code 1 |
| `unknown` | A command moved to the background or interrupted | A result without a status or exit code, such as a viewed image or a web search |
| `turnErrors` | An API error message | A turn that completed with an error |
| `abortedTurns` | An interrupted request | An aborted turn |

`reliability.causes` counts the setup errors, and `setup` holds them again with
only the results of the sessions that looked for a cause:

| Cause | The failed call said that |
| --- | --- |
| `shell` | The shell could not read the command, often because it was written for another shell, or a wildcard matched nothing |
| `program` | A program or Python module is missing |
| `permission` | The user may not do this, or `sudo` needs a password |
| `readonly` | The folder is read-only, which can also be the agent's own sandbox |
| `access` | A host name did not resolve, the network is unreachable, or Git or GitHub is not signed in |
| `browser` | A browser, a display or a shared library is missing |
| `storage` | The disk or a quota is full |
| `memory` | There is no memory left |

Read these limits before you compare machines:

- Compare rates only within one host. A Claude Bash call is one result however
  many commands it runs, while each command in a Codex script is a result.
- Divide errors by `results`, not by tool calls, because one Codex tool call can
  be a script with several results.
- A nonzero exit can be harmless, and `harmless` is a minimum. A search inside a
  longer command still counts as a command error when that command fails.
- Setup errors are a minimum, because they need a known message. MCP, refused and
  other errors have no cause, and neither does a Codex script that failed by itself,
  unless a patch in it did not apply.
- A command that failed for another reason can count as a setup error when it also
  prints a line that reads exactly like a program's own message.
- A pipe can hide a failed command. Those that Claude Code does not flag count as
  successes, and its sub-agent transcripts often lack the flag.
- A missing file or a timeout is not a separate kind, because Codex has no
  dependable signal for either.
- Claude Code leaves out the error flag when most tools succeed, so a result
  without the flag is a success.
- A session belongs to its one model that day, or to `several` when it used more
  than one, or to `unknown` when it recorded no tokens.
- Wall minutes add up sessions that ran at the same time and include idle time.
- A result counts once, in the transcript that holds it earliest. A copy without
  a fork mark can count again when its original has not changed since three days
  before the measured day.
- Tokens and turns have no such check. A copy without a fork mark adds its tokens
  and turns again but not its results, so new tokens per tool result can double.
- The token figures leave out sessions with no token record, but their turns and
  results stay in **Counts**. The hub groups sessions by day and model, so on a
  day when `unknown` also holds a session with tokens from an unlisted model,
  those sessions stay in.

Only these counts leave the machine. No command, path, tool name, output or error
text is sent. Older reports have no `reliability`, which means not recorded, not
zero. Upgrade the hub before collectors, because an older hub rejects days with
the new field. After upgrading, retry those days with `push --retry-rejected`.

#### Review loops

On **Review loops**, **Loops by model** groups loops by who built the change
and who reviewed it. **Went to arbiter** is the share of those loops with at
least one arbiter call, so a retried arbiter counts once.

- The implementer is an implementation delegate whose brief or reply names the
  loop's branch or pull request, or the only one that shares an issue with it.
  Without one it is the model that ran the session. When a delegate of another
  model may have built it, it is Unknown.
- The reviewer is the model that the review launch asked for.
- A loop whose rounds used different models is under Several models.
- An arbiter joins the loop that its title, pull request or branch names.
  Otherwise it joins the loop reviewed last in that session, unless they name
  different work. The page counts the rest apart.
- A loop with a round from before models were recorded is left out. The card
  compares two periods only when neither has one.

Only listed model names leave the machine, and any other name is sent as
`unknown`. No title or brief text is sent. Upgrade the hub before collectors,
because an older hub rejects days with the new rows.

The charts estimate new findings from reviewer text
within the selected dates. When Claude marks a review call as copied into a
fork, later rounds can still refer to its findings. Only the original session
counts that call. Previously saved days keep their counts until collected again.
The hub distinguishes loops from panels. When both have rounds, switch between
them above the tiles.
It cannot identify critics separately or split councils from other panels.

A loop hits its budget if it uses all allowed rounds without approval
or arbitration. The usual limit is two rounds. Older runs on code allowed
three. Retries of the same round do not use another round.
Stored rounds lack the agreed limit and the final approval, so budget hits
remain unknown.

The table counts the lead's decisions in titled review rounds. Accepted bugs
and regressions caused by earlier fixes are separate. Rejected, duplicate
and unrelated findings each have their own count. A pending finding's
status check adds nothing. **Decisions recorded** counts summaries out of all titled
attempts, including timeouts and retries. A timeout followed by a successful
retry shows 1 of 2. A dash means no decision summary, while zero means the
lead reported none in that category.

A delegated implementer who launches a titled review also counts as a lead
for that review. Receiving a review brief alone never starts a round.
The collector matches the lead's summary to the exact review title before
local midnight. A Claude fork with the same launch can supply a missing
decision or verdict on the original round. Conflicting copies stay unknown.
T3 can deliver reviewer findings inline or in a task status result. The
collector matches the child thread and task suffix for inline reports,
or the task ID for status reads. A Codex code call that combines several
tools cannot reliably attribute its output to one reviewer, so it is skipped.
A reviewer's approval alone never supplies the lead's decision counts. Only the five counts (0–99 each) or
`null` for a missing summary go into the new field. Untagged rounds and
older records stay out of the table. Upgrade hubs before collectors.
Older hubs reject days with the new field. After upgrading, retry those
days with `push --retry-rejected`.

### Set up the hub

The hub runs on one always-on Linux machine with systemd and Tailscale. Set
`server` to the path of the plugin's `scripts/workflow-analytics-hub.mjs`.
Write a config file with the hub host and its own HTTPS port, the logins
allowed to read the pages, a map of Tailscale node IDs to machine labels, and
a socket and database in a folder that only the analytics hub uses. The
optional `labels` map gives a machine label a display name for the pages; the
hub still stores and checks the label:

```json
{
  "host": "hub.example.ts.net:8443",
  "logins": ["user@example.com"],
  "machines": { "nodeid-a": "machine-a", "nodeid-b": "machine-b" },
  "labels": { "machine-a": "Machine A" },
  "socket": "/home/user/.local/state/workflow-analytics-hub/hub.sock",
  "database": "/home/user/.local/state/workflow-analytics-hub/hub.db"
}
```

```sh
node "$server" setup --config hub.json --dry-run
node "$server" setup --config hub.json
```

Setup installs the runner, the `workflow-analytics-hub` service, and a daily
backup timer that keeps seven verified snapshots in `backups/` beside the
database. It restarts the service only when the runner, a unit, or the config
changed. It refuses while Tailscale Funnel is on anywhere on the node, and
when anything else uses the port under any name: another handler, a path other
than `/`, a TCP forward, a foreground session, or a service. It also refuses a
database or socket path that it manages itself, such as `config.json`,
`backups/`, or a unit file, even when a link or a `.` segment spells it, and
any configured path with a `..` segment. When the Serve route is
missing, setup reports `route: missing` and prints the command to run once on
the hub host, for example
`sudo tailscale serve --bg --https=8443 unix:<socket>`. Setup never runs it.
Rerun setup until it reports `route: ready`. The hub makes its database and
WAL files owner-only each time it starts, and its bare address redirects to
`/overview`.

To link to Overview from a trusted HTTPS directory on the same hostname,
add the directory's port to the hub config, for example `"directoryPort": 8445`.
Use a different port from the hub. Trust every page on that port before you
enable it. Omit the setting to keep directory links disabled.

Link directly to `/overview`. Send only the directory origin so the hub can
check the hostname and port without receiving the path or query.

```html
<a href="https://hub.example.ts.net:8443/overview" target="_blank"
   rel="noopener" referrerpolicy="strict-origin">Workflow Analytics</a>
```

The reader still needs an allowed login. In Safari and other browsers that
[omit the click header](https://webkit.org/b/247697) (`Sec-Fetch-User`), tap
**Open Analytics** to continue. The first request still returns 403, with a
confirmation page that contains no dashboard data. The second tap opens
Overview from the hub itself. If the browser also hides the referrer, paste
the Overview address into the address bar.

### Review memories on the hub

Open **Field Guide** in the menu and choose **Memories** to list the memories of
the Field Guide on the hub machine. You can promote a suggestion, remove a
memory, and undo a removal. Memories is off until you add this block to the hub
config and rerun `setup`:

```json
"memories": { "guideRoot": "/home/user/.field-guide", "machines": ["machine-a"] }
```

- `guideRoot` is the absolute guide root on the hub machine. The hub runs the
  Field Guide command installed in its `runner/` folder, so set up Field
  Guide's nightly report or hub sync there first.
- `machines` lists the labels, from the `machines` map, that may open the page.
  An allowed login on any other machine sees that access is limited, and no
  memory, count or subject.
- Update Field Guide on every synced machine first. A machine with an earlier
  version makes a suggestion active when you undo its removal.

Changes reach your other machines through Field Guide's own sync. Suggestions
that only another machine holds are not listed. **Shown** counts how often Field
Guide gave a memory to an agent on the hub machine in the last three months, not
whether the agent used it. A removal keeps the memory's history. See
[Review memories yourself](plugins/field-guide/skills/field-guide/references/storage.md#review-memories-yourself)
for the rules and the same actions on the command line.

To try the page on a scratch guide, run
`node "$server" serve --dev --memories <guide-root>`.

### Set up a client

Install the client with Node.js 22.13 or newer on Linux or macOS. Set
`client` to the path of the plugin's `scripts/workflow-analytics.mjs`. Set
`first_day` to yesterday's local date in YYYY-MM-DD format.

```sh
node "$client" setup --hub https://hub.example.ts.net --source "$PWD" --since "$first_day" --dry-run
node "$client" setup --hub https://hub.example.ts.net --source "$PWD" --since "$first_day"
node "$client" print --night "$(date +%F)"
```

The collector reads Claude project transcripts and active Codex sessions.
It does not scan Codex’s separate archive. Sessions outside the selected
sources can still contribute to daily totals and exclusions.

Setup installs an hourly user timer. Collection starts on the setup date
unless you give `--since YYYY-MM-DD`. Each hourly run collects the days of the
last four that are still missing, each once it has been over for 30 minutes,
and never collects a saved day again, even one that another run saved while it
was reading; `collect --night <night>` collects the
day before that night again by hand. Use `--source <dir>:work` for a work
source, and repeat `--source` for multiple roots. `print` shows the rows for
the day before the specified night. Add `--push` to setup after you review the
rows. Before you enable push, `outbox` stages the pending rows for inspection
and `status` shows the release, last collection result, and rejected dates.
If collection crashes, the hourly timer reports failure and `status` shows
`lastCollect.status` as `failed`. The timer still tries to upload pending data.
Run `push --retry-rejected` to retry rejected dates. Add `--date YYYY-MM-DD`
to clear only that date's rejection. The next push after a collector release
change also clears the rejections.
Use `--dev --no-enable` for a loopback HTTP hub and pass `--dev` to manual
pushes to it.

### Keep Field Guide history

On a machine where Field Guide's nightly report runs, take the sources and
first day from its config, import its measured days, then collect the days it
skipped:

```sh
node "$client" setup --hub https://hub.example.ts.net:8443 --sources-from-field-guide ~/.field-guide --dry-run
node "$client" setup --hub https://hub.example.ts.net:8443 --sources-from-field-guide ~/.field-guide
node "$client" import-field-guide --guide-root ~/.field-guide
node "$client" backfill
```

Setup copies each source root and its `work` flag, but not deny terms.
History starts at Field Guide's `since` or, without one, at the 180-day
retention limit; an earlier setup's `since` does not carry over. Give
`--since YYYY-MM-DD` to start on another day. Setup records the Field Guide
root, and `import-field-guide` reads only that root, so a mistyped
`--guide-root` is refused. A client set up this way collects nothing, from its
timer or by hand, until the import has run, so no day Field Guide measured is
claimed first. A day with a malformed identifier is skipped and reported. The import reads `dream/metrics.jsonl`, `dream/ledger.jsonl`, and
`dream/review-value.json`, and writes each measured day whole, with
`collectorRelease: unknown`. Only a metrics row with workflow counts
makes a date measured. A date that only a Field Guide release without them
measured is not imported, so `backfill` and `collect` measure it natively, and
a night such a release replays leaves the earlier release's row for its date in
place. It also copies, once, the pull requests of Field
Guide's review rounds into `ledger.db`, where escaped fixes read them; a client
that imported before this store existed copies them at its next collection.
They stay in that local table, 12 weeks longer than the days, so a kept day
measures again with the same escaped fixes, and never reach a day, the outbox,
or the hub. Measuring a day again only adds to them, so a pull request whose
checkout is gone stays counted. It keeps counts and keyed identifiers only, never
prompt rows or paraphrases, and it never replaces a day that exists. A day
whose rows fail the wire schema stays missing. `backfill` collects each
missing day from the transcripts that still exist, leaves migrated days as
they are, and then pushes when push is on.

### Show Field Guide counts

Field Guide writes `analytics-export.json` in its guide root after each nightly
run and each successful sync: counts of eligible and scored prompts,
corrections, captures, misses, and the store, and its last sync, with no text.
`setup --sources-from-field-guide <guide-root>` records that file when it
exists; rerun setup after Field Guide first writes it. A plain `setup` keeps
the setting, and `setup --source <dir>` turns it off. `--dry-run` shows
`integrations` when it is on.

Each push then sends the export on its own route,
`/ingest/v1/integrations/field-guide`, one date per request, from
`outbox-field-guide/` with its own receipts. The core days are never changed
by it. An export that is missing or fails its closed schema sends nothing. A
hub that answers 404 does not support the section: the lane reads
`unsupported` in `status` and tries again the next day. With every date sent,
the lane still sends its newest date once a day, so it notices a hub that was
rolled back. A 400 rejects only that date. `push --retry-rejected` also forgets the section's receipts and sends
every date in the export again, for example after `drop --integration
field-guide` on the hub. It also repairs stale hub counts after a lost
acknowledgement followed by an export that reverted to earlier counts.

The hub keeps the rows in their own table and shows them under **Field Guide**
in the menu, as **Activity**, only while a machine has sent rows inside the
180-day window. With [Memories](#review-memories-on-the-hub) on too, a switch
under the title moves between the two. Choose a range to see checked prompts, captures and
misses through yesterday by the hub clock. Press a tile to chart it. The daily
counts, previous period, weekly misses and machines open below the chart.
Scoring means checking eligible prompts for corrections to the agent. Its
coverage percentage tells you how many were checked. The 180-day view uses
the entire retention window, so there is no earlier period to compare.
A missing day has no counts, a partial day has counts from only some machines,
and zero is a measured value. Totals include partial reports. Trend lines skip
partial and missing days. Changes compare equal periods only when every machine
with a retained Field Guide report supplied counts every day in both periods.
Days before a machine’s first report count as missing on this page.
A new, retired or sync-only machine can therefore hide comparisons for as
long as its reports remain in the 180-day window.

Check **Machines** for the last measured day, last sync and reported revision.
Counts are stale when the latest measured day is older than yesterday.
The weekly table keeps the individual miss categories. For confirmation of
a sync, use `field-guide.mjs hub status`. `drop --config hub.json --machine <label> --integration field-guide`
deletes only that machine's Field Guide rows.

### Check parity, upgrade, and remove

`parity --from <date> --to <date>` on a client and
`parity --config hub.json --machine <label> --from <date> --to <date>` on the
hub print the page figures, the Log entries, and the Overview's weekly rows for
those dates as sorted lines.
Both refuse a migrated date. Add `--field-guide <guide-root>` on the client to
print Field Guide's own numbers for the same dates. Compare the outputs with
`diff -u`: an empty diff with the hub means the hub shows what the client
collected, and an empty diff with Field Guide means the new collector counts
what Field Guide counted. Field Guide no longer counts review rounds,
delegates, or sessions, so `--field-guide` refuses a date only a later release
measured; compare the dates an earlier release measured. The hub prints the summary it stored for its pages,
so a stored figure that differs from the stored rows also fails the diff.

Both readers measure a day from the transcript rows written by its end, and
from the pull requests merged by its end, so rows or merges that come later
never change it. A row's time is the latest timestamp at or before it in its
transcript. A day reads the transcripts with a row in the three days before it
or on it. A session that runs past midnight gets a row on each day it has
rows on, holding that day's tokens, turns, and prompts. A review result or a
delegate's launch result written after midnight is not counted, on either day,
and a later send to that delegate counts as a send to another thread.
Each day carries the escaped fixes of the 12 weeks up to it. When `gh` fails,
`lastCollect` in the client's `status` shows `escaped: unmeasured`, and the
hourly run leaves the day unsaved and measures it again each hour until the
day after it ends. Then it saves the day without escaped fixes. To measure
such a day once `gh` works again, run
`workflow-analytics.mjs collect --night <the day after the date>`; the next
push sends the new body. Days that either reader saved before this rule keep their
numbers, so compare dates that both readers measured under it.

After Field Guide misses a night, its next run scores the newest date before
it catches up on the missed one, so that date's escaped-fix row leaves out the
pull requests reviewed on the missed date and differs from the collector's.
Field Guide keeps that row. To measure the date again from Field Guide's full
ledger, run `field-guide-dream.mjs run --night <the day after the date>`; the
row it adds is the one that counts.

A day measured with an empty reviewed-PR store counts escaped fixes only for
the pull requests reviewed on that day; the Field Guide seed and the hourly
order, which collects each day after the one before it, fill the store first.
A transcript whose modification time was set back before its last row can be
left out of a day, since the collector uses that time to narrow its search.

Rerun `setup` after a plugin update. It keeps the previous runner. Use
`setup --rollback` to return to it and hold the install: later `setup` runs
report `held` and change nothing until `setup --resume`. After an update that
failed part way, `setup --rollback` returns to the state before it. A runner
set up before `setup.json` existed is replaced, not kept, so the first setup
on this release has no earlier state to roll back to. If a setup run stopped
part way, the next `setup` finishes it with the config that run recorded,
checks the hub route against that config, and reports `finished` without
applying its own options; rerun it to apply them. A remove that cannot
confirm the timer stopped fails before it changes anything; a rollback that
cannot confirm it stays pending, and the next `setup` or `setup --rollback`
finishes it. `status`
shows the hold, the previous release, and the release of the last
collection. The hub `setup` takes the same flags.

Once the ledger contains T3 counts or `reliability`, rolling back to a client
that predates them pauses all core uploads. The reports stay in the ledger. Run
`setup --resume` and upgrade the client to send them again.

`setup --remove` on a client removes its timer, runners, config, and receipt,
and keeps `ledger.db` and `wire.key`. On the hub, `setup --remove --config
hub.json` keeps the database and backups. When the route is confirmed to be
this hub's, it prints the `sudo tailscale serve --https=<port> off` command
that retires it. `drop --config hub.json --machine <label>` deletes one
machine's rows from the hub, its Field Guide rows included; running it again
deletes nothing.

Two time zones can be up to two calendar dates apart. The hub accepts a day up
to two days older than its 180-day window or ahead of its own date, and the
client accepts a report night up to two days after its own date, so a client
and hub in any two time zones agree at both edges.

Keep `wire.key` with its ledger when moving a client. If the key is lost,
restore it from backup or set up a fresh client root.

The client keeps its ledger, queue, and `hub.json` under
`~/.workflow-analytics`. Use `--root <dir>` for a separate client root. The
startup hook uses the default root or the value of `WORKFLOW_ANALYTICS_ROOT`.
The optional `classifiers.json` in the client root can override any pattern
in `plugins/workflow-analytics/defaults/classifiers.json`. The hub accepts
the shipped category names and the client keeps the patterns local.

[Workflow Analytics page](https://filipgutica.github.io/filip-stack/workflow-analytics/)

## Guardrails

Guardrails is a separate, optional plugin. At startup, resume, clear and
compaction, Claude Code and Codex get a short hint about the hook's platform,
nearby Git marker, common tools visible on its PATH and any explicit Codex
network restriction. It sends no paths, repository text or credentials,
starts no probes against services and saves no state. The agent checks the
actual target when access or identity matters. A listed tool alone cannot
establish sign-in or permission.

Its `PreToolUse` hook checks every
shell command your agent runs, including inside `bash -c` and `zsh -i -c`
wrappers. Its `PermissionRequest` hook runs only when a command is about to
ask for your approval.

Add the marketplace first, as [Try Workflow](#try-workflow) shows:

```sh
claude plugin install guardrails@filip-stack   # Claude Code
codex plugin add guardrails@filip-stack        # Codex, then restart Codex
```

| Rule | Commands | Decision |
| --- | --- | --- |
| No AI attribution | `git commit`, `gh pr` and `gh issue` `create`, `edit`, and `comment`, and `gh api` writes to pull requests or issues | Deny when a whole line of the message is a `Co-Authored-By` naming an AI or a "Generated with" footer. Lines inside fenced code blocks pass. |
| 1Password needs approval | `op` in command position | Ask |
| Explain before asking (Claude Code) | Any shell command about to show you an approval prompt | Send it back to the agent unless it opens with a `#` comment that says what it does, why, and what it leaves alone. Never approves anything. |

- **Errors:** If the hook hits an internal error or Node.js is missing, it steps
  aside and your normal permission prompts apply.
- **Codex:** Review and trust plugin hooks to enable them. Because Codex hooks
  cannot ask yet, the 1Password prompt comes from
  `~/.codex/rules/filip-stack.rules` (installed by Host config), which matches
  only a plain `op ...` command; the hook denies wrapped or chained `op` calls
  and asks the agent to run the plain form.
- **Explanations are for Claude Code only:** In Codex an opening comment can stop
  an approval rule from matching, and a prompt can follow a partly run command.
  The global guidance asks Codex to explain in its approval reason instead.
- **T3 Code with Claude:** T3 can show the unexplained prompt for a moment before
  the hook withdraws it.
- **Antigravity:** Prompts on every 1Password call, even one approved earlier. It
  has no hook for approval prompts, so explanations rely on the global guidance.

## Host config

Host config gives every machine the same global guidance, agent profiles, and
output styles. The `filip-stack` CLI applies it from a local checkout of this
repository.

Agents make routine decisions using your preferences and project conventions.
If the goal is clear but guessing your preferred approach risks substantial
rework, only the main thread asks Astra for advice, once. If Astra already
runs the main thread, it decides directly. Delegates return questions to
the main thread. You settle unclear goals and grant any missing authority.
Changes to what agents can decide for you or when they must ask need
your explicit approval on the PR before merge.

### Set up a machine

Clone the repository onto `main`, install the CLI, and apply:

```sh
git clone https://github.com/filipgutica/filip-stack.git ~/code/filip-stack
brew install filipgutica/tap/filip-stack
filip-stack apply
```

See the [CLI page](https://filipgutica.github.io/filip-stack/cli/#install) for
another checkout path, running without Homebrew, or resolving a shadowing
symlink.

### What apply installs

`filip-stack apply` copies `host-config/` into `~/.claude`, `~/.codex`, and
`~/.agents`:

- Global guidance in `~/.agents/AGENTS.md` (for T3 Code, with Claude Code and
  Codex fallbacks), imported by a managed block in `~/.claude/CLAUDE.md` and
  copied into a managed block in `~/.codex/AGENTS.md`.
  A clear build request covers routine work and checks within its scope.
  Delegates get the same limits. Agents merge only with your
  approval, or where the repository's instructions or Field Guide allow it.
- Claude agent templates and output styles. Claude and Codex profiles carry
  their own instructions. Give delegates a task, inputs, write limits and
  expected evidence. No separate role file is needed.
- The default Claude output style. Apply sets `outputStyle` in
  `~/.claude/settings.json` to `Brief`, from `host-config/claude-settings.json`.
  Brief keeps replies short: outcome first, full sentences, proof linked
  instead of pasted. Other settings, the indent unit, line endings and key
  order stay. Apply backs the file up before it changes it.
- Built-in agent memory, off. Apply sets `autoMemoryEnabled` to `false` in
  `~/.claude/settings.json`, and `features.memories` and
  `features.external_agent_memory_import` to `false` in `~/.codex/config.toml`.
  Field Guide holds durable learning instead, where you can read and edit it.
  Apply changes these settings only. It leaves saved memory files in place.
- Shared Claude auto mode rules, from `autoMode.allow` in the same file. Apply
  adds each one to `autoMode.allow` in `~/.claude/settings.json` with a
  `[filip-stack]` prefix, and later updates or removes only the rules with that
  prefix. A machine's own rules stay. The shared rules are public, so keep
  private details and machine-specific rules in the machine's own settings.
- Codex defaults in `~/.codex/config.toml` come from `host-config/codex-defaults.toml`.
  The context window is 400,000 tokens. On supported providers, experimental
  background compaction can start at 65% (260,000 tokens) for both main agents
  and subagents. Apply removes any top-level `model_auto_compact_token_limit`
  so Codex chooses the fallback limit. Profiles and unrelated settings stay local.
- Codex agent profiles and `~/.codex/rules/filip-stack.rules` (1Password prompt
  and sandbox exceptions for the usage and CI status readers).
- Delegation tables in `~/.agents/delegation/`, one file per lead provider, with
  model names from `host-config/models.json`. Threads read their provider's file
  before they delegate, so the global guidance stays short.
- Helper scripts `~/.agents/scripts/ci-status.mjs`, `~/.agents/scripts/model-usage.mjs` and
  `~/.agents/scripts/check-secret-exposure.mjs`.

Text outside a managed block stays local and wins on conflict. `apply` removes
previously managed files the repository no longer ships, including unchanged
files from older `~/design-system` and `~/design-language` installs.

**GitHub Actions status.** When the host has no matching tool, use the exact
Node and script paths in the installed guidance. For example, replace `REPO`
with `filip-stack` and omit `[FULL_SHA]` for the ten latest runs, or supply a
40-character lowercase commit SHA to filter them. The command returns run
and workflow IDs, commit, status and conclusion. It cannot certify all
required checks or fetch logs and artifacts.

Claude auto mode receives a scoped rule. Codex binds the installed script
and Node paths. Apply uses Homebrew's stable formula path only when it
resolves to the running Node executable. If you move to a different
runtime, reapply. The reader validates every argument, accepts only repository names
under `filipgutica` and sends one GET to GitHub's Actions API with redirects
disabled. It can read public status without signing in. It uses an existing
`GH_TOKEN` or `GITHUB_TOKEN` if supplied, and never runs a login or shell.
Keep the installed runtime and scripts under your control.

**Design system:** For UX and visual work, guidance points to the repository's
design system first, then to the separate
[design-system plugin](https://github.com/filipgutica/design-system). Install
the plugin with the commands below. Without it, agents apply no house style
and mention once that it is missing.

**Model usage (`model-usage.mjs`):** Threads run `model-usage.mjs` before
delegating and shift work to the other provider when one runs low. It needs
[CodexBar](https://codexbar.app) (`brew install --cask codexbar` on macOS,
`brew install steipete/tap/codexbar` on Linux) and uses
[claude-swap](https://github.com/realiti4/claude-swap) when active; without
CodexBar, threads follow the routing tables as written. Because it needs network
and Keychain access, it runs outside the sandbox (configured automatically on
Codex; on Claude Code, add this to `~/.claude/settings.json` with your home
directory):

```json
{
  "permissions": { "allow": ["Bash(node /Users/you/.agents/scripts/model-usage.mjs)"] },
  "sandbox": { "excludedCommands": ["node /Users/you/.agents/scripts/model-usage.mjs"] }
}
```

**Secret files (`check-secret-exposure.mjs`):** Keep secrets out of shell
environments so agent logs and Codex shell snapshots never capture them. Put
each secret in its own file under `~/.config/secrets/` (mode `700` folder, `600`
files), such as `~/.config/secrets/cliproxy-client-key` for eval runners.
`check-secret-exposure.mjs` fails if your shell exports a stored value or if
permissions are wrong; `--scan` also lists Claude, Codex, and T3 logs containing
a value, printing names only.

### Commands

```sh
filip-stack status                 # applied commit and each target's state
filip-stack apply [--force]        # write targets and import shared Field Guide preferences
filip-stack update [--force]       # on main only: git pull --ff-only, apply, then field-guide-sync if configured
filip-stack field-guide-sync       # import, then export local shared Field Guide guidance
```

Host config has no version; run `filip-stack update` to pull from `main`. If you
edited managed text locally, `apply` prints the diff and stops. See the
[CLI page](https://filipgutica.github.io/filip-stack/cli/) for `--force`
recovery and CLI upgrades.

### Install the design-system plugin

```sh
claude plugin marketplace add filipgutica/design-system
claude plugin install design-system@design-system --scope user
codex plugin marketplace add filipgutica/design-system
codex plugin add design-system@design-system
```

### Share Field Guide preferences

Sync `~/.config/filip-stack/field-guide.json` and
`field-guide-annotations.json` beside it (confirmations and event triggers) with
a dotfile manager. `apply` imports them, `field-guide-sync` imports and exports
them, and `update` runs `field-guide-sync` after `apply` when the file exists.
A machine whose `~/.field-guide/hub.json` names a Field Guide hub syncs through
the hub, and these commands leave both files untouched.
Run `field-guide.mjs hub status` to see each machine's receipt and the hub
revision. See the [hub service reference](plugins/field-guide/skills/field-guide/references/storage.md#hub-service).

See the [CLI page](https://filipgutica.github.io/filip-stack/cli/#sync) and
[CONTRIBUTING.md](CONTRIBUTING.md#share-field-guide-preferences).

## Contributing

Read [CONTRIBUTING.md](CONTRIBUTING.md) for local setup, checks, skill budgets,
releases, and guidance tests.
