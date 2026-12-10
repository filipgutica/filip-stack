# Nightly report

The nightly job reads the day's sessions, counts corrections and review loops,
and writes a morning report, metrics, and a local dashboard. It is report-only:
it never writes `memory.md`, `memory.json`, annotations, `retrieval.json`,
`suppressed.json`, `proposals.json`, or the operation journal. It lists
proposals; the user applies the ones they want through the normal commands.

This is separate from [nightly maintenance](dreaming.md), the plan and apply
scripts for merges and archives.

## Commands

Run them with the same Node that runs the utility. Each accepts
`--guide-root <path>`.

```text
node <field-guide-skill-directory>/scripts/field-guide-dream.mjs probe
node <field-guide-skill-directory>/scripts/field-guide-dream.mjs run [--if-due] [--night YYYY-MM-DD]
node <field-guide-skill-directory>/scripts/field-guide-dream.mjs backfill --from YYYY-MM-DD --to YYYY-MM-DD [--max-dispatches <n>]
node <field-guide-skill-directory>/scripts/field-guide-dream.mjs read --print [--night YYYY-MM-DD]
node <field-guide-skill-directory>/scripts/field-guide-dream.mjs status
node <field-guide-skill-directory>/scripts/field-guide-dream.mjs install [--no-enable] [--if-installed]
node <field-guide-skill-directory>/scripts/field-guide-dream.mjs uninstall
node <field-guide-skill-directory>/scripts/field-guide-dream.mjs metrics import <metrics-file>...
/bin/sh <field-guide-skill-directory>/scripts/field-guide.sh report
/bin/sh <field-guide-skill-directory>/scripts/field-guide.sh history
```

- `probe` sends one small request to each provider, with its own instructions
  rather than the classifier's, and stores whether it passed: a reply of
  exactly `ok`, byte for byte, with usage, no tool call, and output within the probe's
  `max_tokens`. Each attempt is its own batch, judged only by its own reply. Text from a provider that has not passed stays report-only:
  counted, not classified. A probe is a dispatch and counts against the day's
  cap.
- `run` processes one night. The night's activity date is the day before it.
  `--if-due` exits at once unless local time is past `reportHour` (default 3)
  and tonight is unfinished; it is the timer's form, so it prints one status
  line for the system log and writes error detail, scrubbed, to
  `dream/last-error.txt`. `--night` runs a given night. Before each write or
  delete, the job checks that the real folder of the file, such as
  `runs/<night>` or `claims`, is inside the guide root; a run whose folder
  resolves elsewhere fails.
- `backfill` scores past dates the nightly did not: dates before `since`, and
  prompts it left unscored. It reads each date from `--from` to `--to`
  as the nightly does, with `since` set aside for a date before it, and
  classifies each eligible prompt that no ledger row or open batch holds,
  such as one whose batch was skipped or answered without it, with the same
  classifier, batches, and retry rules. Its
  batches are filed under today's run folder, and the nightly never sends
  them. A date with a metrics row keeps it, with only its scored fields taken
  again from the ledger; a date without one gets the row the nightly would
  have written, without escaped fixes, marked `backfilled: true`. It never
  writes session, review, or delegate rows, the queue, or a report.
  `workflow-analytics.mjs parity --field-guide` and its import leave a marked
  row out, so parity prints the same lines for every date it measured before
  and still refuses a date no night measured. It
  then rewrites the analytics export and the dashboard, and prints each
  date's eligible, scored, and waiting prompts. Rerun it to send what still
  waits; a date already scored sends nothing. Its dispatches count against
  today's cap, and it sends at most what is left of it unless
  `--max-dispatches` sets its own limit on the run's requests. A larger limit suits a
  one-time backfill, which each dispatch still bounds by the body and
  `max_tokens` caps; run it after the morning report, so the next night has
  a fresh cap. Store counts on a new row are today's, not that date's. It
  refuses a date at or after the nightly's latest finished night, which the
  nightly still reads, and a date whose night is unfinished, on or after the
  first night, within the three-day catch-up window, which the nightly may
  still catch up. It sends and scores only its own batches for the
  dates asked; the nightly likewise leaves backfill batches alone.
  To score from the first transcripts to the latest night, for example:
  `backfill --from 2026-11-06 --to 2026-12-08 --max-dispatches 80`.
- `read --print` prints the [wire rows](#wire-rows) of a night's activity date,
  as they would leave this machine, and the [share rule counts](#share-rule-counts):
  how many of the sessions with prompt rows on that date each shell rule would
  restrict. It prints counts and keyed IDs only, never prompt or excerpt
  text. It sends nothing and writes
  nothing except the wire key, once. `read` without `--print` is refused. Any
  failure prints one fixed line that names only its kind, a system error code
  such as `EACCES` or an error class such as `SyntaxError`, and never its
  message, which could quote a path or a file.
- `install` stages the scripts in `<guide-root>/runner/scripts/` and the
  plugin's hub UI bundle, when present, in `<guide-root>/runner/hub-ui/`.
  It switches the runner to the staged copy and writes a systemd user timer
  on Linux and WSL (`OnCalendar=hourly`, `Persistent=true`) or a launchd
  agent on macOS. The unit uses absolute paths to Node and the runner.
  Each activation runs `field-guide.mjs sync --guide-root <root>` in its own
  process, then runs the nightly report check. The report check runs even if
  sync fails. Sync does nothing when the guide has no `hub.json`.
  See [hub sync](storage.md#hub-sync) to opt in to project guidance sync.
  `--no-enable` writes files only. `--if-installed` refreshes an existing
  unit and runner using the guide root the unit names. `host-config update`
  uses it to refresh the installation. `uninstall` disables the timer and
  removes the unit, and the runner unless the hub service still runs from it.
  The runner is staged only when its scripts or UI bundle change, so an
  unchanged release reports `current` and restarts nothing.
  See [runner install](storage.md#runner-install) for the receipt, rollback, and hold.
- `status` also prints `lastScheduled`: the release and tree hash of the runner
  the last `run --if-due` ran from, and when. Each scheduled run records it
  before the due check.
- `metrics import` loads audit metrics files in the weekly shape below as rows
  marked `instrument: audit`. A week given as a Monday date becomes its ISO
  week. Importing a machine's file again replaces its rows. Audit rows are
  context only and never a gate.
- `report` prints the latest report and `history` every report.

## Configuration

`config.json` holds a `dream` object. Without it, `run` reports
`not-configured` and does nothing.

```json
{
  "dream": {
    "sources": [
      { "root": "~/code" },
      { "root": "~/work", "work": true, "denyTerms": ["ExampleCorp"] }
    ],
    "endpoint": "http://127.0.0.1:<port>/v1/chat/completions",
    "keyFile": "~/<path-to-key-file>",
    "models": { "claude": "claude-haiku-5-5", "codex": "gpt-6-luna" },
    "targetThemes": "~/<path-to-target-themes.json>",
    "since": "2026-12-01",
    "reportHour": 3
  }
}
```

- `sources` lists the opted-in roots, each absolute or starting at `~`. A
  source with `work: true` is a work
  source; `denyTerms` lists names that must not leave it, such as the
  organization, products, repositories, and teams. Matching ignores case.
  `shareText: true` marks a personal source whose sessions the
  [share rule counts](#share-rule-counts) may count as able to share typed
  text; no text leaves the machine, whatever it says. On a work source, or
  with any value other than `true`, it counts as not set.
- `endpoint` is an OpenAI-compatible chat completions URL on a loopback host
  (`localhost`, `127.0.0.1`, or `[::1]`), such as a local proxy; any other
  host is a config error, and a redirect from it is never followed. `keyFile`
  holds the bearer key, if the endpoint needs one. A key file that cannot be
  read holds back only that run; it is not stored as a provider failure.
- `models` names the fast model for each host's text.
- `targetThemes` names a JSON file with `themes: [{ "theme": "<text>" }]`, the
  frozen target themes. Each theme's text is scrubbed like a payload field,
  and its key is that text in kebab case, cut to 48 characters. The classifier
  may answer only with one of these keys; any other theme is discarded, so a
  capture proposal needs a configured theme.
- `since` is the earliest activity date the job reads.

## Eligibility

A session's prompts may enter a model payload only when all of these hold:

1. Its first working directory is inside a source root, both with symlinks
   resolved. When roots nest, the most specific one decides whether the
   session is work or personal.
2. It is an interactive main thread: its first message was typed by the user,
   not a scheduled task, an agent's message, or a delegate brief. An agent's
   message carries the T3 header, with or without the linked environment it
   came from, so it is never read as typed. T3 child threads, a delegate or a
   thread an agent's message started, are read for counts only: what the user
   types there counts as a user prompt and is never sent; only a delegate's
   brief is left out. A session is such a child when any part of any message up
   to its first typed prompt, host-only messages, Claude meta rows, and text
   blocks included, has an agent's header, a hand-back, or a task
   notification.
   Native subagent transcripts contribute session facts only.
3. Its first user message is plainly typed, read as stored, before any host
   text is set aside. In Claude, that is a plain string, not a meta row and not
   a list of blocks. In Codex, every part is text. No line, read with the line
   after it, may start host text, an agent's header, a hand-back, or a notice,
   and the message may hold no system reminder. Tool results are no user
   message. Before it may come only listed host openers, each matched whole by
   its fixed shape in every part of the message, with no marker inside: Codex's
   `AGENTS.md` instructions, environment context, user instructions, and
   permissions, and Claude Code's slash-command tags and the skill they load
   (`Base directory for this skill:`). An agent's header, a hand-back, or a
   task notification on any line of an opener still makes the session a child.
   Any other first message keeps the session to counts only.

Once a session started in a source, all its typed prompts count, wherever the
work goes later, such as into another repository. This is safe because the only
text a request takes from a session is:

- the user's own typed prompt, scrubbed, without pastes, and cut to length,
  with the deny terms of every source removed, whatever the session's source;
- an excerpt of the assistant message before it, kept only when that turn used
  no tools, or only file tools whose real paths stay inside the roots of the
  session's kind (see [Payload](#payload)). A path is inside them when the most
  specific root that holds it is of that kind. Any shell or other tool
  withholds the excerpt, so the excerpt is the only path for outside text and
  is kept only after turns that can be checked to have read nothing outside.

Inside an eligible session, a prompt longer than 1,500 characters or with a
pasted-content marker is dropped. A Codex message is one prompt with its text
parts joined; one with any other part, such as an image, is dropped as pasted.
A Codex message is a prompt only when every part is typed: one part with any
other marker, such as an agent's header, a hand-back, a notice, the
environment context, or other host text, makes the whole message no prompt,
and it withholds the next excerpt. The session's kind is read from each part in turn,
so a scheduled task or a delegate brief behind the environment context keeps
its kind.
Excluded sessions still count in the deterministic numbers, and
`runs/<night>/excluded.json` lists each by session hash, host, and reason.

A request also holds the user's stored guidance and the target themes,
described below; review findings never leave the machine.

## Payload

A request holds fixed instructions, the target theme names from the local
themes file, a record index, and the items.

Each item holds the typed prompt, without host system reminders, and the last
300 characters of the assistant message before it. Only a reply that came
after the previous typed prompt can fill it. That excerpt is kept only when,
between the previous typed prompt and this one:

- the assistant used no tools, or only `Read`, `Edit`, `Write`, `MultiEdit`,
  `NotebookEdit`, or `apply_patch`, and every path they name, with symlinks
  resolved, is inside the roots of the session's kind;
- every tool result answers one of those calls, made since the previous typed
  prompt, so a shell's output that arrives after a prompt typed while it ran
  withholds it;
- no other message arrived in the user role, such as a host notice, a Claude
  meta message such as a loaded skill, an agent's message, or a delegate's
  hand-back, and no Codex developer or system message arrived;
- the previous prompt was not dropped as pasted or long, held no parts other
  than typed text, and held no system reminder.

Any other tool withholds it: `Grep` and `Glob`, which read every file under
their path, every shell tool, every T3 Code tool, every connector, web, or MCP
tool, a subagent, and any tool or call this version does not know.

Every field that leaves the machine is scrubbed whole before its cut: the
typed prompt, the excerpt, each theme name and key, and each record's subject
and text. Code blocks are removed, unsafe lines redacted, and home paths,
Windows ones included, shortened to `~`. Then emails, URLs, UUIDs, IP
addresses (compressed IPv6 included), digit runs of six or more, and the deny
terms of every source become placeholders. A cut never splits a block the scrub would
have removed.

The record index is the user's own active guidance from the store: shared
records, which the hooks already show in every session, and the project
records of repositories the batch's sessions started in. Each is scrubbed the
same way and cut to 600 bytes; suppressed records are left out. Host guidance,
project instructions, tool output, review findings, delegate briefs,
hand-backs, and follow-ups, and audit details never enter a payload. Claude-session text goes only to the Claude model and
Codex-session text only to the Codex model.

## Delegates

The job reads delegates from the parent's transcript, so remote and
Antigravity children count too. A parent is a main thread, interactive,
agent-launched, or scheduled, whose first working directory, with symlinks
resolved, is in a source. It links each `delegate_task` call to its child by
the task and thread IDs in the call's result, each native Claude `Agent` call
by the `agentId` in its result, and each Codex `spawn_agent` call by the
`task_name` or `agent_id` in its result. Two parents can reuse a Codex task
path, so a Codex native agent is its spawn call, and a send or close finds
it in the sender's transcript by the full path, or by its last part when the
target is a bare name. A
call made through T3 Code's
generic `tool_call` is read as the tool it names. A follow-up is a later
`t3_thread_send` to that child's thread, a `SendMessage` to that agent, or a
Codex `send_message`, `followup_task`, or `send_input` to that agent, from
the transcript that launched it or a fork of it; any other send, including
one from another parent or host, is only counted as a send to another
thread. A cancel is a `task_cancel`, `TaskStop`, or Codex `close_agent` that
names the delegate. Forked copies of a transcript add nothing, since each call
is read once by its tool-use ID, and a call's result is found in whichever
copy holds it. A hand-back is found in any part of a Codex message. A
role is one of `review`, `implementation`, `design`, `research`, `test`, or
`general`; a native reviewer or critic is `review`, and any other role is
`general`.

These counts need no model. No delegate text, whether brief, hand-back, or
follow-up, leaves the machine or reaches a file the job writes. A night counts
its date's delegates as the transcripts stood at the end of that date, and a
later night never changes them: a delegate whose launch result came after
midnight is not counted on any date, so a later send to it goes to another
thread, and a send keeps the delegate it was linked to then.
Sends to other threads are ledger rows too.

A typed prompt that itself quotes private text cannot be detected. The
eligibility rules shrink that case; they do not remove it. Payloads stay in
`runs/` for 14 days for inspection.

## Model path and spend

- One request path: an HTTP POST with no `tools` field, `temperature` 0,
  `max_tokens` 8,000 for a classify body and 16 for a probe, and
  `reasoning_effort` `none`, for classify and probe bodies alike. A classified
  prompt takes about 100 output tokens. A model that reasons by default can otherwise spend the whole
  output budget thinking and return no content.
- Per local day: at most 4 dispatches, probes included, each with a complete
  body of at most 192,000 bytes. A dispatch counts on the day it is sent, so
  a catch-up night or another `--night` run that day shares the same 4; a
  batch old enough to prune stays until the day ends when it has a dispatch
  from that day. A batch holds at most 40 prompts. A batch built again under the same ID, after a config change dropped it, keeps its earlier dispatches, so
  neither the day's cap nor the batch's dispatches start over.
- The response is read through a 64 KiB ceiling. A response over it, without
  usage or with negative usage, with a tool call, or with more output tokens than `max_tokens` is
  `over-cap`: it is not used, it is counted, and its provider becomes
  report-only until a probe passes.
- A reply cut off at `max_tokens` (`finish_reason` `length`, or output tokens
  equal to `max_tokens`), with empty
  content, or, for a classify batch, with no JSON `items` list, such as a
  refusal in prose, is a failed dispatch: it is not used, and its batch stays
  open. Recovery applies the same check to a reply a killed run stored. When a
  run closes a batch of another date after its last failed dispatch, the
  run's report counts its prompts as not scored after two tries.
- A failed dispatch whose response was read in full keeps its raw body as
  `<batch>-<n>.reply.txt` next to the batch's request, with the same mode, so
  the failure can be read later. It is never read as a result. A timeout, a
  network error, or a response over the byte ceiling keeps none.
- Each batch body is stored with a fingerprint of the sources, their kinds and
  deny terms, the `since` date, and the scrub version. When the fingerprint changes, an open
  body with no answer is dropped unsent and deleted; the prompts of the night
  being run are batched again, and those of a finished night are not sent. A
  follow-up batch that an earlier build queued is dropped, answered or not.
- One runner lock covers an invocation; a lock whose process is gone is
  removed. `state.json` is written to a flushed temporary file and renamed.
- A dispatch is sent only after its reservation is in `state.json`. A
  reservation with no stored result is `unknown` and stays charged in full.
- A batch whose dispatch failed or is unknown is sent once more, as new
  reservations charged to the night they are sent: in the same run while the
  day's cap allows, otherwise on a later run. A batch of two or more prompts is
  split for this retry into two halves, built from its stored request, each a
  batch with one dispatch, so a smaller batch can succeed where the whole one
  failed; a batch of one prompt is sent once more as it is. A batch out of
  dispatches is closed as skipped and reported. The report names the date's prompts still
  in open batches as waiting for a later run. A prompt in any batch is never batched
  again, and a stored result is never requested again.
- The reply is schema-checked. An item whose ID was not sent, a second answer
  for one ID, or a wrong field is dropped; a record ID that was not sent
  becomes null.

## Steps

1. Take the lock, load state, and settle dispatches a killed run left reserved.
2. Close unfinished nights older than three days as skipped. Run tonight, then
   catch up at most one older unfinished night; the first night is the first
   run.
3. Read transcripts with a row from three days before the activity date to its
   end, never before `since`, each as of the end of the activity date: rows
   written later are not read, and a file's modification time only narrows the
   search. Apply eligibility, count the activity date, and take its
   session facts. This reader half (`dream-read.mjs`) writes nothing and
   returns one reading, a plain JSON value: the date's counts and eligible
   prompts, and its review, delegate, and session rows, and each session's
   share verdict, which reads the whole transcript.
   Steps 4 and 5, the scoring half, take only that reading, with the ledger,
   metrics, state, store, and hook log.
4. Batch eligible prompts, dispatch within the caps, and write a ledger row per
   classified prompt.
5. Write review, delegate, and session rows, the daily metrics row, the queue,
   the review values, the report, and the dashboard. Mark the night finished.

A run that fails publishes a report that says so and marks the night `failed`.

## Wire rows

The wire serializer (`dream-wire.mjs`) makes every row that may leave this
machine. Nothing sends them yet; `read --print` shows them. Each row kind has a
closed field list of numbers, booleans, listed enums, dates, record IDs, and
keyed IDs, and a row with any other field or string fails to serialize:

- `day`: the date's session, prompt, and exclusion counts, store counts, and
  the applied guidance revision.
- `session`, `review-round`, `delegate`, `follow-up`, `delegate-cancel`, and
  `other-send`: the ledger rows of the date without repository IDs, pull
  request names, or times, with every session, run, pull request, task, send,
  and row ID keyed.
- `prompt`: one per eligible prompt: the date, the keyed session ID, the shared
  guidance IDs the hook log shows before it, and a count of the project ones
  (both null for Codex or a session it cannot join).

No row holds prompt or excerpt text, or any other free text. Sending typed
text is not built.

Keyed IDs are HMAC-SHA256 under a key the machine makes once in
`<guide-root>/wire.key`, mode 0600, and never prints or sends. A key file that
is a link, or that another user can read, is refused. If the key is lost, old
rows stop joining new ones; counts stay right.

### Share rule counts

`read --print` also prints `shareRules`: how many of the sessions with prompt
rows on the date, including one that started earlier, the share rules would
restrict from sharing typed text, and for which reasons, under a strict and a
relaxed shell rule. They measure how much text a later hub could receive; they
decide nothing, and no rule sends text.

A session is personal only when every signal in it is one the reader knows to
be safe; anything else makes it restricted. Every directory it worked in and
every path a file tool named, in every transcript row, sidechains included,
must be inside a `shareText` source, and no path may be the wire key. Every
other tool call must be a local one, such as a task list or a question to the
user. So a relative path with no working directory, a file tool with no path, a
path in no source, any Glob or Grep call (`search`), any shell call, and any
other tool (such as a connector or a delegate) make it restricted. So does
anything the reader cannot read in full (`unreadable-call`): a line that is not
a JSON object, such as one cut short; a repeated row that differs from the row
it repeats; a user or assistant row whose content is not text or a list of
known blocks (text, thinking, image, document, a tool result, or a tool use
with a name); a sidechain row that is not such a row; a Codex item of an
unknown kind; and a tool call with no name. Sources whose roots resolve to one
folder, such as a link and its target, count as one source that is work when
any of them is and shares text only when all of them do. Transcripts that hold
one session ID share one verdict, so a restricted copy restricts every copy. A
transcript that cannot be read at all stays out of every count, as before, and
restricts each session ID its rows name, or every session of the night when
even its rows cannot be read. The relaxed rule restricts only a shell call
whose input names a work root, on path boundaries, as configured, resolved, or
written from `~`, `$HOME`, or `${HOME}`, quoted or not.

The counts are an optimistic estimate: they can call a session personal when
outside or work text reached it. Known limits:

- A transcript that cannot be read, or is read only in part, can hold sessions
  other than the ones its readable rows name.
- A content block in a shape the reader does not expect is caught only where
  the reader checks shapes; a block of a known type can still carry a call or
  outside text in a field the reader does not read.
- A host can add text without a tool call, such as a hook's added context in a
  Claude session or a compacted history that replaces earlier Codex turns.
- A copy of a session older than the night's read window is not read, so it
  restricts nothing.
- A file read through a link that has since been deleted is placed by the path
  as written, so a link that pointed into a work folder counts as inside the
  shared source.

## Ledger and proposals

`ledger.jsonl` keeps 180 days of rows keyed by event ID, a hash of host,
session, row, and kind. A prompt row holds the session hash, the source kind,
whether it is a correction and durable, the theme key, whether that theme is a
target, the matched record ID, confidence, a scrubbed paraphrase of at most 160
characters, and, for a work source, the classifier's `generality`.

- A **miss** is a durable correction whose record was created before it:
  `shown` when the hook log shows the record in that session earlier,
  `not_shown` when the session joined and it did not, and `unknown` otherwise.
  A Claude transcript joins the hook log by the SHA-256 hash of its session ID;
  a Codex join is never trusted.
- A **capture** is a durable correction whose record was created within a day
  after it.

`queue.json` holds at most five open proposals; one older than 30 days expires
and is logged.

- A **capture proposal** is a durable correction with no record, one per theme,
  with ready `submit` input. A theme the user withdrew in the last 30 days is
  not proposed. A personal source proposes shared scope. A work source proposes
  shared scope only when the classifier judged the preference `general` and
  neither the paraphrase nor the theme key names a deny term of any source, a
  ticket key, URL, or email, or holds a scrub placeholder; otherwise project
  scope. Each proposal names its source kind and generality.
- A **standing proposal** names a shared record missed while not shown in two
  distinct sessions in 30 days. A work session's miss counts only when it was
  judged `general`.

Delegate rows hold counts, enums, and hashes, never text: a `delegate` row
(role, `review` or `work` group, child provider, native, remote, and whether it
is a restart), a `follow-up` row (its number, mode, whether the child had
handed back, length, and source kind), a `delegate-cancel` row, and an
`other-send` row for a send to a thread that is no delegate of its sender's.
A restart is a proxy: a work delegate whose role and title, without round
words and digits, repeat an earlier one launched in the same transcript or a
fork of it. A title with nothing
left once those go is never a restart.

### Session facts

One local `session` row holds the date, host, session kind, source kind,
repository and session hashes, typed prompts, turns, tool calls by class,
elapsed minutes, and tokens by model. The job counts sessions that start
inside an opted-in source, including T3 child threads and local native
subagents. Sources outside the configured roots contribute no session rows.
Native subagents count as delegates and have no typed prompts. The tool
classes are file, shell, search, delegation, connector, and other. Turns count
Claude user turns (including scheduled prompts and delegate briefs) and
Codex task starts.

A session has one row for each date it has transcript rows on. A row's time is
the latest timestamp at or before it in the transcript, so a row written late
counts on the date it was written. Each count is the session's total at the end
of the date less its total at the end of the date before, so a session's rows
add up to the whole session, and a later night never changes a measured date.
The kind, eligibility, and source are read as of the end of the date. Running
the same night again replaces its rows; if it reads a shorter transcript, it
keeps the fuller row. A Claude fork's own opener determines the kind of
session. Only its own activity contributes to its session row. Elapsed minutes
measure time from the first event to the last event, including idle time, and
split across dates the same way.

Claude Code records usage and the model on assistant rows. The job counts
each response once. Codex records cumulative usage in `token_count` events
and the model in `turn_context`. The job takes the difference between counts
and attributes it to the current model. If the cumulative count restarts, the
new segment adds its full count. Input counts exclude cached reads.
The total adds input, output, cache reads, and cache writes once each. The child side includes local subagents and
agent-launched T3 child threads.
Unknown model names appear as **Unknown model**. Sessions without usage still
count, and the dashboard lists them by host.

Before it reads sessions, the job checks the applied commit in the
host-config manifest. It records the first observation of each revision
until it changes again. An unreadable manifest leaves the last observation
in place. A session takes the last revision observed at or before its start. A session that predates the first
observation has revision `unknown`. Changes between observations cannot be
dated more precisely. Session facts stay in the local ledger and have no
effect on model requests or spend.

## Metrics

`metrics.jsonl` gets one row per night for its activity date, with the audit's
names: `interactive_sessions`, `scheduled_runs`, `user_prompts`,
`corrections`, `durable`, `corrections_per_100_prompts`, `r10_misses` (`shown`,
`not_shown`, `unknown`), `captured`, `sol_loop_runs`, `rounds_per_run`,
`share_hit_budget`, `findings`, `council_runs`, `council_rounds_mean`,
`prs_reviewed`, and `review_rounds_per_pr`. It adds `eligible_sessions`,
`eligible_prompts`, `scored_prompts`, `target_theme_corrections`,
`capture_share` and its base `capture_base`, `hook_chars` (median and p90 by
host and typed-prompt bucket 1, 2-5, 6+, summed over a session's hook events
on the activity date), `unjoined_sessions`, `excluded`, `by_source` (work and
personal counts), `store`, `changes`, `model` (dispatches, the probes among
them, body bytes, output tokens, unknown, over-cap; output tokens are the
reported usage of an accepted reply and the reserved `max_tokens` of any other
dispatch), `yield`, and
`delegation` (work and review delegates started, follow-ups and the
delegates they went to, cancels, restarts, and
sends to other threads), and `escaped` (the date's escaped-bug status and
counts per week, with no pull request named; see Review loops). `user_prompts` counts what the user typed in
interactive main threads and T3 child threads; `interactive_sessions` counts
main threads only. Correction counts cover scored prompts only. Every run
recomputes the scored fields and the `delegation` block of each earlier date
that still has prompt or delegate rows in the ledger, and writes that date's
row again when they no longer match, such as after late results or a crash
between the ledger and metrics writes. A row written before delegation was
counted gains the block. A date whose ledger rows were pruned keeps its row. A row
that `backfill` wrote for a date no night measured carries `backfilled: true`.

The `sessions` block contains counts by kind and token counts by model, split
into main and child. It gives sessions, typed prompts, and tokens by guidance
revision, and lists sessions without token counts by host. The latest row for a date counts. A probe is sent only by the `probe` command
and counts against the day's cap, so a night with nothing eligible can still
show dispatches.

A week is an ISO week. It is complete with 7 days of rows, at least 150
eligible prompts, and at least 90% of them scored.

### Review loops

Review rows come from main-thread sessions that start inside a source, with no
model; they hold counts, and no labelled finding leaves the machine.
A delegate brief with a review role, or no role, is a sol-loop round when it
names sol-loop or a round number, and a council round when it names a council
(not its designer, arbiter, or fix implementer). A brief that fixes a round's
findings has another role and is not a round.

A round's findings come only from results that name its call: the call's own
tool result, and later hand-backs whose task id, tool-use ID, or delegate task
node matches it. A hand-back that names no call stays unmeasured.

Rounds join a run by the first rule that applies:

| Kind | Rule | Joins across sessions |
| --- | --- | --- |
| sol-loop | A round marker (`Round 2 of a sol-loop`, `round 2/3`, `round 2 of 3`) with the same repository and branch | Yes |
| sol-loop | The same pull request; a bare `#n` takes the brief's repository | Yes, when written `owner/repo#n` or as a URL |
| sol-loop | The same repository and branch | No |
| sol-loop | The same title, without round words | No |
| council | The same council run ID (`council run <id>`) | Yes |
| council | The same question: the title without the member's model | No |

The repository is the `workspace/<repo>` folder or the pull request's
repository; the branch follows the word `branch`. A round takes the number the
brief states, from its title first (`round 2` or `r2`, but not a code such as
`R2.1`), then its text; a
sol-loop round with none follows the last. A stated number below the open
run's last starts a new run; the same number repeats the round, as a retry or
another council member does. A title that names another pull request starts a
new run. Within a session, a round joins the first open run that any of its
rules ties it to. A brief titled as an arbiter or designer is not a round. Findings are lines labelled blocker,
should, or nit in the hand-backs that follow, without settled ones.

- **Finding yield per round**: new blocker and should findings per round (1,
  2, 3+), where new means not seen in an earlier round of the run, and the share
  of round-1 findings in the four author-preventable themes: docs drift,
  unsupported PR claims, viewport and accessibility, and tests that pass
  without the fix.
- **Escaped bugs**: for each PR reviewed in the 12 weeks up to the activity
  date that merged by the end of that date, the fix PRs merged within 7 days
  after it, and by the end of that date, that touch at least one of its files,
  per ISO week of the reviewed PR's merge, with its review kinds and rounds. A
  PR merged less than 7 days before the end of the date is pending. A fix has a
  Conventional `fix` title or a bug label. The job reads merged PRs and their
  files with `gh pr list`; when `gh` fails, the numbers are `unmeasured`.
  After a missed night, the run scores tonight's date before the catch-up
  night adds the earlier date's review rounds to the ledger, so tonight's
  escaped bugs leave out the PRs reviewed on the missed date. Later runs do not
  recompute them. Run `run --night <the night after the date>` to score the
  date again from the full ledger; the latest row for a date counts.

`review-value.json` holds both per week. The report gives one line for last
week, or says it was not measured when the job recorded no night that week.

## Report and dashboard

The report starts with the night and "Nothing was changed.", then the new
proposals, yesterday's corrections (with work and personal counts when a work
source had prompts), this week's target-theme corrections out of its scored
prompts, the review line, yesterday's work delegates, those with follow-ups,
and cancels, excluded sessions by reason, unscored prompts and report-only providers, and
the history and dashboard paths. A night that fails reports the first line of
its error, with home paths shortened to `~`.

`report.json` holds the latest report and `history.md` every report, newest
first. On the first typed prompt in a main thread after a report is published,
the prompt hook claims it by creating a claim file exclusively and shows it as
its user-visible message. A claim is one delivery attempt, not proof the user
saw it; `report` and the history always hold it. A scheduled-task prompt, an
agent's message, a subagent, and an exact confirm prompt never claim it. A
catch-up night adds to the history without replacing the latest report.
On a run with a catch-up night, tonight's report is published once, after
the catch-up night has run, so its week counts include that night. Its
proposals are those that night added. A catch-up night that fails goes to the
history only, and tonight's report says so. The history holds each report
once, by its ID. While
it waits, a copy is saved in `state.json` with its ID, and with a catch-up
night's failure once there is one; if the run is killed
before it is published, the next run publishes that copy first, once, even
when that run is not due.

`dashboard.html` is one self-contained local page, regenerated each run: tiles
for the done numbers, each for the latest week with data and naming it; weekly
lines for 12 weeks with audit rows dashed; target-theme corrections are per 100
scored prompts, with the share of eligible prompts that were scored; daily eligible and scored prompts
for 28 days; review-loop charts; delegation charts (follow-ups per work
delegate, the share of work delegates with no follow-up, and cancels and
restarts), computed from the ledger so a late follow-up never restates a past
row; **Where tokens go**, with weekly token bars by model split into main and
delegate activity, a table that excludes cache reads for each model's latest
measured week, and a comparison of guidance revisions; a theme table; guidance
candidates; the queue; and the last 14 nights. Each chart has a legend with each series's
latest value, and a series with fewer than two points is written as its value.

The guidance table compares retained sessions by the revision at their
start. Corrections per 100 prompts uses scored prompts. Follow-ups to work
delegates count against the revision of the session that launched them, even
when sent later. Tokens per session uses sessions with recorded token counts.

## Files

| File | Content | Kept |
| --- | --- | --- |
| `dream/state.json` | Nights, batches with their dispatches, provider probes, and guidance revision observations | Batches 14 days |
| `dream/run.lock` | The runner lock, while a run holds it | During a run |
| `dream/runs/<night>/` | Request bodies, model responses, raw replies of failed dispatches, and `excluded.json` | 14 days |
| `dream/ledger.jsonl` | Prompt, review, delegate, and session rows | 180 days |
| `dream/metrics.jsonl` | Daily rows and imported audit rows | Kept |
| `dream/queue.json` | Open and expired proposals | Current |
| `dream/review-value.json` | Review summaries and escaped bugs per week | Current |
| `dream/report.json`, `dream/history.md` | The latest report and every report | Current, kept |
| `dream/claims/` | One empty file per claimed report | 30 days |
| `dream/dashboard.html` | The dashboard | Current |
| `runner/` | Link to the installed runner: timer scripts and hub UI bundle | Switched on install |
| `dream/last-scheduled.json` | The runner release, tree hash, and time of the last `run --if-due` | Current |
| `wire.key` | The key for IDs in wire rows, mode 0600 | Kept |
