# Field guide storage

Use `~/.field-guide` unless the utility receives an explicit `--guide-root`.

Use these terms:

- A **review record** stores evidence for one correction commit.
- A **project pattern** stores durable project guidance.
- **Shared guidance** stores a promoted cross-project preference.

```text
~/.field-guide/
├── analytics/          # Optional local event log and opt-in setting
│   ├── config.json
│   └── events.jsonl
├── analytics-export.json  # Counts for other local tools; see "Analytics export"
├── .obsidian/          # Optional client-owned vault settings
├── annotations.json    # Optional user confirmations and event triggers
├── annotations-watermark.json  # Memory revision and fingerprints of the last annotation-aware write
├── config.json         # Optional local settings, such as standingChars and the nightly job's dream settings
├── dream/              # Nightly report: state, ledger, metrics, queue, report, history, dashboard
├── hook-log/          # Hook output sizes by UTC month; the current and two previous kept
├── init.md
├── memory.lock         # Present only while a write runs
├── memory.md           # Canonical readable and machine-recorded memory
├── memory.json         # Validated machine cache
├── operations.jsonl    # Local write-ahead journal of reversible operations
├── proposals.json      # Local proposals that wait for the user's approval
├── retrieval.json      # Standing guidance: the current list and the one it replaced
├── runner              # Link to the installed runner's scripts
├── .runner-<id>/       # The current runner and, after an upgrade, the previous one
├── setup.json          # The runner's install receipt
├── sessions/           # Hook session state; pruned after seven days
├── shared/
├── suppressed.json     # Records under review because they conflict with live guidance
└── projects/
    └── <repo-key>/
        ├── init.md
        ├── patterns.md
        └── reviews/
```

See [hook lifecycle](lifecycle-hooks.md#privacy-boundary) for session state details,
and [nightly report](nightly-report.md#files) for the files under `dream/`.

## Indexes

Every Markdown file below the guide root must be reachable from the nearest index:

- Root `init.md` links each shared topic and project `init.md`, with a one-line description.
- Project `init.md` links `patterns.md` and every review record, with a one-line description.
- Keep indexes concise. Do not copy the linked file contents into the index.

`init` creates an empty canonical `memory.md`, links it from the root index, and
creates `memory.json` as its validated machine cache. Both views follow
`schemas/memory-v1.schema.json`. Submit observations only after initialization.

`memory.md` includes readable guidance and one complete JSON block with
evidence, pointers, source keys, transitions, and timestamps. The utility writes
canonical Markdown before it replaces the cache. A cache write failure cannot
remove the new canonical record. Validation reports a missing, stale, or changed
view and never replaces malformed state.

## Observation submissions

Use `submit --input <json-file>` after initialization. The input must follow
`schemas/submission-v1.schema.json`. The agent decides whether an observation is
clear enough to submit. The utility owns all behavior after submission.

Run `candidates --subject <subject-key> --scope <project|shared>` before
submission. It returns at most ten active or candidate records from the same
scope and subject, with a 6 KB limit and no evidence. Use this bounded set for
semantic duplicate and relationship decisions.

The utility normalizes Unicode, case, whitespace, and terminal punctuation for
exact fingerprints. It never creates two records with the same scope, subject,
and normalized learning. A repeated source returns `duplicate-evidence`. A new
independent source reinforces the existing record.

An explicit user preference becomes active immediately. An inferred project
record becomes active after two independent evidence events. An inferred shared
record also needs evidence from two repository identities and `generic: true`.
Confidence is audit metadata. It does not count as evidence.

An explicit confirmed correction can supersede active guidance through
`transition`. The replacement must link to the target with `refines` or
`contradicts`. An inferred contradiction remains a linked candidate until the
user confirms how to resolve it.

Evidence pointers use a closed allowlist:

- `conversation`: client, thread ID, one optional message or turn ID, and one optional safe URL.
- `review`: provider, repository identity, pull-request number, comment ID, and one optional safe URL.
- `commit`: repository identity and one full lowercase commit hash.
- `local-artifact`: repository identity, repository-relative path, optional heading, and SHA-256 content digest.
- `manual`: one short source label.

The utility derives source keys. Inputs cannot set evidence IDs or source keys.
Manual evidence and conversation evidence without an occurrence ID do not count
for promotion. URLs must use HTTPS. They cannot contain user information,
queries, local hosts, or IP hosts. Only review URLs can contain fragments.

Guidance can include one sanitized pattern and one sanitized antipattern. Each
example must identify its language and contain at most 40 lines. Both examples
can contain at most 6 KB of UTF-8 text.

Submissions fail closed on high-signal secrets and unsafe source content. The
guard rejects credential assignments, common token formats, private-key
markers, transcript or prompt markers, URL query strings, and absolute home
paths. This structural guard does not replace the agent's semantic redaction.

## Lifecycle

Guidance uses `candidate`, `active`, `superseded`, `withdrawn`, and `archived`.
Each change appends an immutable transition. Normal guidance retrieval can use
only `active` records.

Use `transition --input <json-file>` for an explicit lifecycle decision. The
input follows `schemas/lifecycle-v1.schema.json`. A confirmed correction can
supersede one active record with a same-scope, same-subject
replacement. The command activates a candidate replacement and stores its ID on
the superseded transition. `undo` and `withdraw` preserve evidence and move the
target to `withdrawn`. When the target is the replacement of a superseded
record, they also move that record back to `active`. Archive uses the maintenance dry-run path. Age never
causes archive.

### Review memories yourself

`memories` is for a person, or a page such as the Workflow Analytics hub's
**Memory**, and needs no checkout. `memories list` prints every record with its
status, evidence summaries, history, how often a hook showed it on this
machine, and the actions it allows. It writes nothing. Each write needs the
`revision` that `list` printed:

```sh
field-guide.mjs memories list
field-guide.mjs memories promote <guidance-id> --revision <n>
field-guide.mjs memories remove <guidance-id> --revision <n>
field-guide.mjs memories undo <guidance-id> --revision <n>
```

- `promote` activates a candidate. It confirms nothing.
- `remove` withdraws a record and deletes nothing. A merged record is removed
  by undoing its merge, within that merge's 90 days.
- `undo` returns a removed record to the status it had, on the machine that
  removed it, with no time limit. When it had replaced an older record, it
  replaces that record again, whatever happened to that record since. An older
  record whose replacement is active returns as `superseded`. The confirmation
  that the removal revoked does not return.

A refused write changes nothing, exits 1, and gives a `reason`:
`stale-revision`, `not-allowed`, `busy` while another writer holds the lock, or
`older-plugin`. The last covers `remove` and `undo` while an installed plugin
copy lacks `schemas/withdrawal-restore.reader`, because that copy cannot read a
record that returned to `candidate`.

A project record changes at once on this machine. `reach` says who else gets
the change: `synced`, `waiting` until a checkout of that repository is used
here again, or `local`.

### Memory versions

`memory.md` holds version 1 (`schemas/memory-v1.schema.json`) until the store
holds a consolidation link or a journaled transition: its first consolidation,
automated nightly archive, or manual archive of active shared guidance. From then on the store stays version 2, even after an
undo or a `delete` leaves no such record. The utility writes version 2 (`schemas/memory-v2.schema.json`), which adds `consolidates` on a
replacement and `operationId` on a transition. A plugin that reads only version
1 refuses a version 2 store and writes nothing to it, and its hook shows one
line that the store is newer. The commands that write version 2, `consolidate`,
`undo-operation`, `maintain` when it archives active shared guidance, and
`field-guide-dream.mjs apply`, refuse to run while a
plugin copy installed on the machine lacks `schemas/memory-v2.schema.json`.
`apply` also journals run entries, which an older copy rejects with the whole
journal, so every applied run, even one that changes no record, also refuses
while a copy lacks `schemas/dream-apply-v1.schema.json`. An undo of an
archive restores the record through an edge that only such a copy
reads, so it refuses in the same case. They check each Claude Code copy that `installed_plugins.json` names and the
Codex copy that loads: the newest version directory in the plugin cache, for
each marketplace that Codex's `config.toml` lists `field-guide` from, or for
every cached marketplace when it lists none. Codex writes `field-guide@` only
in two header lines: `[plugins."field-guide@<marketplace>"]` and the
`[hooks.state."field-guide@<marketplace>:hooks/hooks.json:<event>:<n>:<n>"]`
line that records a trusted hook. Any other line that holds `field-guide@`,
such as an inline key, a subtable, other quoting, or a trailing comment, can
name a copy the check cannot find, so the commands refuse. So does a TOML
`\u`, `\U`, or `\x` escape anywhere in the file, which can spell the name
without its plain text. The check reads no TOML, so a comment that mentions
`field-guide@` or such an escape also refuses; remove it to proceed.

### Consolidation and undo

Use `consolidate --input <json-file>` to replace 2 to 8 active project records
of one subject with one new record. The input follows
`schemas/consolidation-v1.schema.json`. The default is a dry run; apply
requires its preview token. The replacement keeps the predecessors' evidence
links without adding evidence, takes their triggers, and lists them in
`consolidates`. Each predecessor is superseded. A record that still replaces
superseded records cannot be consolidated. Every string in the input, including
each example's language and code, also refuses user information, as in
`<scheme>://<user>@`, in a URL of any scheme, and a query string: a `?` with
text after it in a token that starts with a scheme and a colon, with or without
`//`, as in `mailto:<address>?subject=<text>`. A `?` in prose, as in
`Ask: why?`, stays allowed. It also refuses a home directory without a trailing
separator, such as `/home/<name>` or `/mnt/c/Users/<name>`. Windows ignores
the case of `Users`, so a drive-rooted form, such as `C:\users\<name>` or
`/mnt/c/USERS/<name>`, matches in any case. Each
example's language must be a name of 1 to 32 letters, digits, or `+#._-`. The
same checks cover every string in a nightly action, a run report, and a stored
proposal. They also cover each new proposal and new journal entry whole,
including the subject key it copies from memory, with the checks its reader
applies, so a legacy subject key that the guard refuses stops the command
before it writes anything. A replacement copies its targets' scope, subject
key, linked subjects, and evidence IDs. `consolidate` refuses, in a preview, an
apply, or an approval, targets whose copied subject key, linked subjects, or
evidence IDs the guard refuses, and nightly maintenance flags such a merge as
`unsafe-overlap`. The scope is copied unchanged: capture already stores it in
every target, including the local repository identity of a repository without
a remote. A proposal stores a digest of its scope, not the repository identity,
which can be a local path, such as the Git directory of a repository without a
remote. Stored records keep the guard that released versions used, so their
stores stay readable.

Shared records are flagged, not consolidated, until a later release.
`consolidate` refuses a shared record in a preview, an apply, or an approval,
because undoing a shared consolidation on every machine needs operation data
that sync does not carry yet. Retrieval leaves out a shared record whose
normalized text a project record of the repository repeats, so `consolidate`
also refuses, in a preview, an apply, or an approval, a replacement whose text
repeats a confirmed live shared record.

When a predecessor is confirmed, `consolidate` changes nothing. It stores a
proposal and returns `confirm fg:proposal:<id>` for the user to send. After the
hook records that approval, `consolidate --approval proposal:<id>` recomputes the
proposal ID from the current records and the stored proposal, and applies it.
A proposal records `confirmedFingerprints`, the predecessors that were
confirmed when the proposal was stored, and its ID covers that list and the
whole replacement, with each example's keys sorted, so their order does not
change it. A new proposal stores its examples with their keys sorted, so 6.15.0,
which hashes them as stored, computes the same ID. `--approval` also accepts the
ID that 6.15.0 computed from the keys in their stored order. The
approved replacement carries `[confirmed]`, set in the same commit. When any predecessor was
confirmed or unconfirmed after the proposal was stored, `--approval` refuses,
names the change, and writes nothing; propose the consolidation again. It also
refuses a set that an undo declined, even when the approval came first. A
proposal expires after 14 days. Every journaled operation writes annotations
before memory. So a crash between the two writes of an approved consolidation
leaves the predecessors' confirmations revoked and the predecessors in place: it
fails closed. Run `consolidate --approval` again to finish it; the journal lists
the revocations of the aborted attempt, so only that loss of confirmation is
excused. An `unconfirm` after the crash still blocks the retry. Until then,
`consolidate` still treats those predecessors as confirmed, and nightly
maintenance treats every record the user ever confirmed as confirmed, while
injected guidance shows them without `[confirmed]`.
`export --annotations` leaves out the replacement that never landed, because it
treats every fingerprint a journaled project operation names as project data. A
released exporter does not read the journal, so after such a crash in the first
approved consolidation, before memory becomes version 2, it exports that
confirmation; the entry holds only IDs, and its project fingerprint can never
match a shared record. Recovery also cancels the triggers that an aborted
consolidation gave its replacement, by the entry IDs that the journal lists, so
a later capture of the same text starts without them, even a capture made
before recovery ran. A trigger that the user added under another entry ID
stays. A crash
after the `memory.md` write but before the watermark write also fails closed:
the next command finds the watermark stale and revokes every confirmation, the
retry reports the proposal as already applied, and the replacement stays
unconfirmed until the user confirms it again.

Use `undo-operation --id <operation-id>` to reverse a consolidation, an
automated archive, or a manual archive of active shared guidance within 90 days. Run it on the machine that made the
operation, because the journal that holds the inverse stays local. It withdraws
the replacement the way a user's undo does and restores each predecessor it
still supersedes. A predecessor that something else retired stays retired, and
the result lists it. Restored predecessors start
unconfirmed, because a restore revokes confirmations; the user confirms them
again if needed. The undone set is recorded as declined: neither nightly
maintenance nor `consolidate` applies or proposes it again, and the undo cannot
itself be undone. Repeating the undo changes nothing. When a later change blocks a clean inverse, the command names
the conflict and changes nothing. `transition` refuses to withdraw or undo a
consolidated replacement and names `undo-operation`.

The undo of an archive restores the record with an
`archived->active` transition that names the undo's operation ID. Reading
memory checks only that this transition and the archive before it carry
operation IDs, as strings. `validate` and `undo-operation` also check the
journal: the archive's operation must be a journaled archive of that record,
and the restore's operation an undo of that archive that names the same record.
Any other restore fails `validate`, and `undo-operation` refuses to run until
memory is repaired; with a journal that cannot be read, a store that holds a
restore fails `validate`.

A manual archive of active shared guidance stores the retirement ID it added
in its journal entry, not on its transition. Its undo acknowledges only that ID.
When another retirement of the record is still outstanding, the undo
writes `archived->active` and then `active->withdrawn` in the same operation,
and the result lists the record as kept retired. Shared sync restores it once
every ID is acknowledged. A shared archive whose entry stores no ID, such as
one an earlier plugin made without a journal entry, is refused and stays final:
the record's set can hold other retirements' IDs, so none is guessed.

### Operation journal

`operations.jsonl` is a local write-ahead journal, and it never syncs. No hook
reads it. The confirm hook takes `memory.lock`, then reads `memory.md` and
`annotations-watermark.json`. When the watermark lags memory, the lock's
reconcile reads and rewrites `annotations.json` and the watermark. A
`confirm fg:<id>` prompt for an active record then reads and may write
`annotations.json`; a `confirm fg:proposal:<id>` prompt reads and may write
only `proposals.json`. An operation appends a `pending` entry, then writes annotations and
memory, then appends a `commit` entry. Every transition the operation makes
carries its operation ID. Before the next journaled command, recovery commits
a pending operation whose ID reached memory and aborts the rest. When it commits
one, it rebuilds `memory.json` from `memory.md`, which a crash between those two
writes left stale. Until that command runs, `validate` reports the stale cache;
`maintain` with `repair-cache` also rebuilds it. An entry holds
IDs, fingerprints, revisions, retirement IDs, a sanitized reason, and the undo
command. It never holds guidance text, user prompts, or paths. A nightly run appends
a `run-intent` entry before it writes memory and a `run` entry after. Both
record, for each subject the run reviewed and left nothing unresolved, its
digest and a digest of all live guidance it was reviewed against, the proposals it
stores with their expiry, and its report, which holds IDs, reasons, undo
commands, and the `confirm fg:proposal:<id>` prompts to offer. Later runs read
the contradictions queued for the user from these reports. `apply` checks both
entries with the plan's reader before it writes either. When a crash leaves an intent whose
operations reached memory, the run counts as finished: a replay returns its
report and writes nothing, the next apply of other input records the run, and
`dream plan` already counts it without writing it. The plan and
`apply` read a `run` or `run-intent` entry only in the exact shape that `apply`
writes, with the writer's target counts, live sources, undo window, and
new-text guard. Its report must name the entry's own operations, in order, each
with the run's time plus the undo window as its deadline, and the entry's own
proposals, in order, with their expiries, each confirming its replacement. Any
other field or value makes the journal unreadable. These checks cannot tell a
forged entry that has exactly the writer's shape from one the writer made.

`proposals.json` is local and never syncs. Each proposal holds a digest of its
scope, the target fingerprints, the replacement text, `confirmedFingerprints`, `confirmsReplacement`, the reason, its
expiry, and the user's approval once the hook records it. Read [nightly maintenance](dreaming.md) for
the nightly pass.

Use `delete --input <json-file>` for permanent deletion. The target must be
`withdrawn` or `archived`. The first call returns a preview token and the orphan
evidence IDs that would be removed. Apply requires the same token at the same
store revision. The utility rejects referenced targets and preserves evidence
that another record uses.

Writes to `memory.md` and `annotations.json` hold `memory.lock`, which records
the writer's PID, PID namespace, and start time. A writer waits up to 1.5
seconds for another writer. It removes a lock older than one minute, or one
whose owner process has exited in the same PID namespace. A lock from an older
plugin has no owner data and becomes stale only by age.

## Confirmations and event triggers

`annotations.json` follows `schemas/annotations-v1.schema.json`. It keys
records by guidance fingerprint and keeps two kinds of entries per record:

- A **confirmation** says the user confirmed this exact text. Only the
  `UserPromptSubmit` hook writes one, for a prompt that is exactly
  `confirm fg:<id>` in a main thread; see
  [hook lifecycle](lifecycle-hooks.md#confirmation-prompt). It stores a random
  entry ID, the time, the host (`claude` or `codex`), and `seen`: the
  record's revocation and retirement IDs known when the user confirmed. It stores no prompt
  text, hostname, user name, or path.
- A **trigger** tags a record for an event: `pr-merged`, `pr-created`,
  `secret-read`, or `handoff`. An agent adds one with `annotate --id <id> --triggers <list>` and
  removes one with `annotate --id <id> --remove-trigger <trigger>`. Triggers
  choose when guidance is retrieved; they carry no authority. A trigger that a
  newer version added is kept on every rewrite but never shown or retrieved,
  and `validate` reports it as a warning; `annotate` accepts only the four.

`--id` takes a full guidance ID or an unambiguous hex prefix of at least eight
characters.

Removing a trigger adds its ID to the record's `acknowledged` set, as
retirement sets do. An entry counts while its ID is not acknowledged.

A revocation adds a random ID to the record's `revocations` set. A
confirmation counts only when its `seen` holds every revocation ID of its
record and every retirement ID that memory keeps for a shared record, even an
acknowledged one, so a retirement or undo by a plugin without annotations
also revokes. A revocation covers a confirmation that its machine has not
seen. Clocks never decide this. When a confirmation and a revocation happen
on different machines before they sync, the revocation wins; the user confirms
again. These actions add a revocation:

- `unconfirm --id <id>`. It needs no approval, because it only removes
  authority.
- A transition or archive, for every record whose status it changes. A
  restored record starts unconfirmed.
- `delete` of a shared record. Delete of a project record drops its
  annotations, which never sync.
- `submit`, when it creates a record, so recaptured text starts unconfirmed.
  An independent capture of the same text on another machine revokes too.

Import mints none. It unions entries, acknowledgments, and revocations, and
adds an ID derived from each exported retirement ID to its fingerprint's
revocations, even without a local record, so machines converge in any delivery
order.

A plugin that predates this rule can retire, restore, delete, or recapture
guidance without touching annotations. `annotations-watermark.json` stays
local and holds the memory revision and record fingerprints of the last
annotation-aware write; a crash between the memory and watermark writes leaves
a mismatch. While memory has another revision, no confirmation counts. The next
locked command of a current plugin, including export and a delete or archive
preview, first revokes every fingerprint in memory, annotations, or the
watermark, then records the revision. That covers confirmations in transit and
records an older plugin deleted, so a deleted record that a later import brings
back stays unconfirmed in any delivery order. The user confirms again, and that
confirmation survives later syncs. A store without the watermark, such as one
from the first annotation release, is treated the same way: confirmations do
not yet grant authority, so voiding them costs one confirm prompt each. Each
machine voids once when it upgrades, and its revocations reach the others when
they sync. A record that an older plugin both imports and deletes between two
current writes leaves no fingerprint, so a confirmation in transit for it can
still count. Nightly maintenance never archives or merges a record the user
ever confirmed: any confirmation entry of its text, or of a record it
consolidates, counts, whatever revoked it later, whether a reconcile of any
version, an `unconfirm`, or a crashed operation. It only flags or proposes that
guidance, and the hook shows it without `[confirmed]` until the user confirms
again. Because the history lives in `annotations.json`, nightly `apply` refuses
when that file is missing while memory holds guidance, or has no entry for a
record that memory holds and a shared import did not create. A reconcile never
creates an entry for a record that the watermark lists, so a lagging watermark
does not hide a lost file. A store from before annotations has no watermark, so
its next capture or confirmation gives every record an entry. A store that
lost `annotations.json` and whose watermark is also missing or unreadable looks
the same, so that write hides the loss. Other writes hide it too: an older
plugin copy, 6.10.1 through 6.17.0, that reconciles after the loss, and an
`unconfirm`, an `annotate`, or a restore of a record whose entry the lost file
held, each write that record's entry and leave no trace. Detecting a lost
`annotations.json` is therefore best effort, and nightly maintenance cannot
protect a record whose only confirmation the lost file held. Restore the file
from a backup before any other write; the planned single-document store removes
this case.

No command adds a confirmation. `submit`, `transition`, `maintain`, and
`import` reject unknown fields such as `confirmed` on a record, and a
supersede's `confirmed: true` records a lifecycle decision, not a
confirmation.

A confirmation binds to the fingerprint, which hashes the scope, subject, and
normalized learning. Changed text is a new record and starts unconfirmed. A
record that is withdrawn, deleted, and captured again with the same text also
starts unconfirmed, because each of those steps adds a revocation.

`memory.md`, its cache, and the shared export keep their versions. A plugin
that predates annotations ignores `annotations.json`: it injects the same
guidance without markers, so it grants no authority.

## Bounded retrieval

Use `retrieve --query <concrete-task-context>` after the repository and task are
known. Add `--subject <subject-key>` only as a known ranking hint. An exact
subject can be retrieved without a query. Retrieval returns only active guidance
and ranks it in this order:

1. Current-project guidance for the subject hint, when provided.
2. Shared guidance for the subject hint, when provided.
3. Current-project or shared guidance from linked subjects.
4. Other active guidance by meaningful complete-term overlap with the query.

Query matching ignores common language and Field Guide boilerplate. A query with
two or more meaningful terms requires at least two complete-term matches. A
single meaningful term requires one complete-term match. Applicability results
with more matching terms rank first. Do not use generic wording or broaden a
query to force a result.

A current-project record hides an identical shared statement. Records in
`suppressed.json` are left out first, so a suppressed project record hides
nothing. Candidates and records for other repositories are excluded. Confidence and evidence count
do not affect rank. Updated time breaks ties after scope and subject rank.

Routing output is at most 2 KB and reports a null subject when no hint was used.
Normal output contains at most five whole
guidance records and 6 KB. It contains no evidence records or transition
history. The utility never truncates a record. It reports the number omitted.
The nullable subject extends the version 1 result only for the new query-only
mode. Existing subject-based calls continue to return the requested subject
string.

Use `retrieve --evidence-for <guidance-id>` only for an explicit provenance or
conflict check. Evidence expansion returns at most two whole records and 6 KB.
The result follows `schemas/retrieval-v1.schema.json`.

`retrieve --event <trigger>` returns the applicable active records tagged with
that trigger: current-project records first, then shared records, newest
first, within the normal limits of five records and 6 KB.

Retrieved records never report confirmation; only hook-injected lines carry
`[confirmed]`. In a main thread, retrieved records carry `triggers` from
`annotations.json`. A command in a T3 Code delegate thread gets records
without them.

## Standing guidance and suppression

These commands act on the guide alone and take no `--repo-root`; they accept
`--guide-root`. Each write runs under `memory.lock`, writes a new file with mode
0600, and renames it into place. Both files are local and never synced.

```text
field-guide.mjs standing list
field-guide.mjs standing set <guidance-id>...
field-guide.mjs standing clear
field-guide.mjs suppress add <guidance-id> --source <live-guidance-file> --reason <text>
field-guide.mjs suppress list
field-guide.mjs suppress remove <guidance-id>
```

`standing set` takes one to eight active shared records, by full ID or a hex
prefix of at least eight characters, in the order the session-start hook shows
them. It refuses project records, retired records, and suppressed records.
`retrieval.json` holds `schemaVersion` 1, `standing` (the current IDs),
`previous` (the list this write replaced), and `updatedAt`. `standing clear`
empties the list and keeps the old one as `previous`. `standing list` shows
each record with the state the hook sees, `eligible` or why it is skipped, and the
standing allowance: 1,280 characters in a repository and 512 outside one by
default, or `standingChars` from `config.json`, a non-negative integer, capped
at 512 outside a repository. An invalid or unreadable `config.json` keeps the
defaults.

`suppress add` puts a record under review because it conflicts with live
guidance, such as a host guidance file. `suppressed.json` holds
`schemaVersion` 1 and `entries`, each with the record's `fingerprint` and
`scope`, the absolute `sourcePath` of the live file, its `sourceSha256`, the
`reason`, and the time `at`. Adding a record again replaces its entry.
`suppress list` shows each entry with the record's ID, subject, and learning,
and `recheck: true` when the source file changed or is gone. Such an entry
stays suppressed until `suppress remove`. A suppressed record is left out of
every retrieval path, and `confirm fg:<id>` for it confirms nothing; see
[hook lifecycle](lifecycle-hooks.md#suppressed-guidance). Suppression does not
remove an earlier confirmation; use `unconfirm` for that.

An `eligible` record still has to fit the standing allowance, and in a
repository a project record with the same text hides it.

The hook reads `retrieval.json`, `suppressed.json`, and `config.json` on every
call, without following a symlink or waiting on a FIFO, and only as regular
files. Only a missing file counts as empty. When it cannot read
`retrieval.json`, it shows no standing section and keeps the rest of the start
block, because that file only adds guidance; an unreadable `config.json` keeps
the default allowances. When `suppressed.json` is anything but a missing file
or a valid list, including a symlink, a FIFO, or a directory, the hook injects
nothing and the CLI's `retrieve` fails, because showing a suppressed record is
the failure that file prevents. `retrieve --evidence-for` refuses a suppressed
record. The commands report each problem.

## Audit and maintenance

Use `audit` for a manual read-only inspection. It reports validation errors,
candidates that already meet evidence thresholds, unresolved refinements and
contradictions, broken local or commit pointers, orphan evidence, oversized
records, and `duplicateCandidates`: groups of live records in one subject whose
terms overlap, without groups the user declined by an undo. It does not fetch stored URLs. It does not use record age as an archive
signal, and it does not change files.

Use `maintain --input <json-file>` for explicit archive or cache-repair
maintenance. The input follows `schemas/maintenance-v1.schema.json`. Archive
accepts candidate, active, superseded, or withdrawn target IDs. An active shared
record or an active project record tracked by hub sync gets its own journaled
operation. The applied result lists the operation ID, target ID, and undo
deadline. Other manual archives stay final. Undo restores an active record or
leaves it withdrawn if another retirement is outstanding. An archive whose
result the store would reject, such as one of a replacement that still
supersedes records, fails in its dry run and changes nothing. `repair-cache`
rebuilds only `memory.json` from a valid canonical `memory.md`; it never changes
malformed canonical data. The default is a dry run. Apply requires the preview
token from the same canonical store and cache state.

## Shared guidance sync

`export --output <json-file>` writes shared guidance in a portable form, version
2. Active records keep their subject, linked subjects, learning, confidence,
`generic`, and examples. The export omits evidence, repository identities,
relationships, and candidates. Retired shared records appear only as a
fingerprint with two sets of retirement IDs: `retirements` and `acknowledged`.
The IDs carry no machine identity or readable time. A withdrawal's ID is derived
from the fingerprint and the time of the withdrawal, so `memories undo` can find
its own ID; the others are random unless a rule below derives them. When the output file
already exists, export keeps the union of its sets and the local sets for each
fingerprint. When the guide has a `sync-state.json` from hub sync, export also
keeps the retirement sets it holds, so removing `hub.json` and exporting again
carries every tombstone back to the dotfile, even one for a fingerprint this
machine never held.

A fingerprint is retired while any of its retirement IDs is not acknowledged.
These rules order retirements and restores across machines:

- A user retirement of shared guidance adds a new ID: `withdraw`, `undo`, the
  target of `supersede`, and archive. The `superseded` transition stores its
  ID as `retirementId`; a manual archive's journal entry stores its ID.
- A user `withdraw` or `undo` of a replacement acknowledges only the ID of the
  supersession it created. A superseded transition with no `retirementId`
  predates the sets and uses the fingerprint's baseline ID.
- `memories undo` acknowledges only the ID of the withdrawal it reverses. The
  record stays withdrawn while another machine's ID is outstanding.
- A replacement that returns to `active` replaces its older record again under
  an ID derived from the two records and the number of earlier returns. When
  that record is `withdrawn` or `archived`, only its sets change, so undoing its
  own removal does not make both active. A record that the replacement never
  released, such as one archived while it was replaced, does not change. The
  next user retirement of the replacement acknowledges that ID, and the record
  returns once nothing else retires it.
- Import only copies IDs. It never adds an ID or an acknowledgment. When it
  restored a replacement, a second local write replaces the older record again,
  and the next export carries that ID.

Withdrawing a replacement, by the user or by import, moves the record it
superseded back to `active` only when none of that record's IDs is
outstanding. Otherwise the record moves to `withdrawn` through
`superseded->withdrawn`. `validate` allows that edge only when the replacement
named on the superseded transition has been withdrawn, and, while it is the
latest transition, only when the record has an outstanding ID.

So an undo reverses only its own supersession, archive or withdrawal. It never
reverses another machine's retirement of the same record, even one it has seen,
except for project guidance that two machines each removed before project sync
was on. Both removals then count as one baseline ID, so undoing one reverses both.

`import --input <json-file>` merges an export by fingerprint, into shared-scope
records only. It accepts version 1 and version 2. Each version 1 retired
fingerprint becomes one baseline retirement ID for that fingerprint. A local
shared record retired before the sets existed counts as the same baseline ID.
Import does these steps:

1. It copies both sets onto the matching shared record.
2. It adds a missing active record as active, with source `shared-sync` and no
   evidence, and promotes a matching local candidate.
3. It withdraws a candidate or active record that the sets retire. When that
   record is the active replacement of superseded guidance, the superseded
   record moves by the rule above. Import acknowledges nothing, so it returns
   to `active` only if a user undo on another machine acknowledged its
   supersession and nothing else retires it.
4. It restores a withdrawn record that the sets no longer retire, through
   `withdrawn->active`. Shared guidance uses source `shared-sync` and project
   guidance uses `project-sync`. A record that was a candidate here when it was
   withdrawn returns to `candidate` instead, unless the export holds it as
   active. It waits, withdrawn, while an installed plugin copy cannot read that.

Export merges the output file's sets with the local sets first. It then leaves
out of `active` any record whose fingerprint has an outstanding ID, so a
machine that has not yet imported a retirement does not publish the retired
text.

Local records store the sets as optional `retirements` and `acknowledged`
arrays. They are written only when a retirement, a restore, or an import
changes them. `validate` rejects an active shared record with an unacknowledged
retirement.

Annotations travel in a second portable file with the `annotations.json`
format. `export --output <json-file> --annotations <json-file>` writes it: it
keeps every entry already in the file and adds the local entries for every
fingerprint that is not a local project record. When `operations.jsonl` cannot
be read, it adds only the entries of shared records in memory, because another
fingerprint may belong to a project operation. `import --input <json-file>
--annotations <json-file>` validates both files before it changes anything,
then unions the entries, acknowledgments, and revocations into
`annotations.json`. Union makes revocations converge in any sync order: once any machine acknowledges an
entry, every machine does after it syncs.

No command creates a confirmation, but import copies confirmations from the
synced file, so their authority rests on that file. Confirmation guards
against agent error, such as an agent treating its own reading or a pasted
report as the user's approval. It does not guard against someone who can edit
the dotfile or the store. The hook cannot tell who sent a confirm prompt in a
main thread, so only guidance bars an agent from sending one through a host
tool.

filip-stack's `host-config` script runs import on apply and import followed by
export on `field-guide-sync`. It keeps the annotations file at
`field-guide-annotations.json` beside `field-guide.json`.

Known limits:

- A restore reaches every machine only after repeated syncs, not in one pass.
- Annotation entries and acknowledgments grow without bound, and every
  captured fingerprint keeps a record for its revocations.
- A retirement or restore whose every copy a dotfile manager overwrote cannot
  be recovered.
- The sets grow without bound.
- A withdrawal can be reversed only with `memories undo` on the machine that
  made it. One made by an earlier plugin has a random ID that no record names,
  so it stays final.
- Update every machine before you use `memories undo`. A machine with an
  earlier plugin makes a restored candidate active.
- A supersession can be reversed only by undoing its replacement on a
  machine that holds the supersede relationship. Export does not carry
  relationships, so a machine that imported the replacement cannot. A manual
  archive of active shared guidance can be reversed only with `undo-operation`
  on the machine that made it, within 90 days, because the journal stays local.
  Any other manual archive, and a shared archive made by an earlier plugin,
  stays final.
- Every retirement made before the sets existed shares one baseline ID per
  fingerprint. Undoing a supersession made before the sets existed
  acknowledges that ID, which also stands for any withdrawal of the same
  fingerprint from that time.
- A checkout that predates version 2 refuses a version 2 dotfile. An older
  plugin cannot read a store that has the new fields and silently stops
  injecting guidance. A retirement made on an older machine can lose to a
  restore made in the same window.
- Any older plugin that writes memory, including the first annotation
  release, voids every confirmation in that store until the user confirms
  again. Other machines see the revocation only after a current plugin writes
  or exports that store and they sync.
- A retirement export that reaches a fresh store before the active record
  leaves the record active there, though unconfirmed, because retirement sets
  apply only to local records.
- Update each machine in this order: refresh the Field Guide plugin, restart
  the host, then run `filip-stack update` (`host-config update`).

### Hub sync

`sync [--guide-root <path>]` exchanges guidance with a hub instead of a
dotfile. It needs no repository and does nothing until `hub.json` in the guide
root names the hub: `{ "url": "https://<hub host>" }`. Include the port when
the hub uses a non-default HTTPS port. Plain HTTP is accepted only for a hub
on the same machine. The [nightly timer](nightly-report.md) runs sync hourly
before checking whether the report is due. The report check still runs if
sync fails. `sync.lock` keeps two runs apart. The memory lock is held only
while the store is read or written, never across a request.

**Project sync.** After every plugin copy on every machine can read project
restores, set `"projects": true` beside `"url"` in `hub.json`. The client checks
installed readers before a project exchange. The switch is off by default. A
session start records the repository's identity and Git common directory in
`sync-checkouts/`. The machine exchanges guidance for checkouts whose Git common
directory still exists and whose current network origin matches the recorded
identity. Locally held records remain after a checkout stops qualifying. Projects
identified only by their Git directory stay local.

Each project block carries its own active records, retirement IDs, and
annotations. A record retired before project sync had an ID uses a
deterministic baseline ID. Once a project is tracked for sync, earlier nightly
archives with empty journal `retirementIds` are final.

Keep and back up `sync-state.json` beside canonical memory. It holds project
retirement IDs, acknowledgments, and history for deleted records that may exist
nowhere else. The file stages ID changes against the new canonical memory so
an interrupted local write can recover. Undo a project archive with a
journaled retirement ID on the machine that made it. Undo acknowledges that
ID only.
Another outstanding ID leaves the record withdrawn. When every ID has been
acknowledged, sync can restore a withdrawn project record with source
`project-sync`.

**Join, leave, and check.** `hub join --url https://<host>[:port] [--projects]`
writes `hub.json`, installs or upgrades the hourly runner through its
[receipt](#runner-install), and runs a first sync. A `hub.json` that already
holds the same settings is kept; one with other settings blocks the join until
`hub leave` removes it. `hub leave [--dry-run]` removes only `hub.json`; `sync-state.json`
stays. `hub join --rollback` and `--resume` act on the runner as `setup` does on
the hub.

`hub status [--expect <label,...>] [--projects-on <label,...>] [--since <time>] [--max-age <n>(m|h|d)]`
reads `GET /sync/v1/status` and prints one row for each machine in the hub's
machine map: its latest exchange and receipt times, the receipt's revision,
whether the receipt matched that exchange, and whether the exchange carried
project subscriptions. It exits non-zero when an expected machine never
exchanged, has no receipt, has a receipt that did not match, or has either time
older than `--since` or `--max-age`. Without either time, a receipt behind the
hub's revision also fails. With one, it passes: the hub answers each exchange
with its newest revision, so another machine may have saved guidance since.
`--since` takes an ISO 8601 time with a time zone, such as `2026-01-31T09:00Z`.
`--expect` narrows the machines checked. `--projects-on` names the machines
with project sync on; each fails unless its latest exchange carried project
subscriptions, since only you know which machines turned it on. Each sync also fetches this status
after its receipt and prints it as `hubStatus`; a hub without the route still
syncs.

Remove the `projects` key from `hub.json` to return to shared-only exchanges.
Older clients require the key to be absent. Local project records and
retirement history remain, and withdrawals and deletions of previously synced
projects still record retirements for a later exchange. After a machine's first
project exchange, the first plugin version with project sync is the oldest
supported version on that machine. This minimum applies even after turning
project sync off because the plugin still reads the saved project history.

Sync state version 3 is the version 2 export with the annotations file inside:
`{ schemaVersion: 3, active, retired, annotations }`. An active record may also
carry its `createdAt`, which a record created by import keeps. Every field is
checked as a store record checks it. `export` still writes version 2, so older
machines and the dotfile route are unchanged.
With project sync on, `projects` may map remote identities to blocks with the
same `active`, `retired`, and `annotations` fields. An annotation for a missing
project record waits in that project's block in `sync-state.json`.

The merge rules in `scripts/sync-merge.mjs` are the dotfile route's merge, used
by the hub and every machine. Active records and retirement sets unite by
fingerprint; when two machines hold one fingerprint with different details,
the record whose serialization sorts first wins. Annotation entries unite by ID,
and one ID with different data is refused. Before a state is sent or digested,
it is projected as import would leave it: an active record that its sets retire
keeps only its fingerprint, and each retirement ID adds its derived revocation.
The digest covers the projected active fingerprints, the retirement sets, and
the annotation entry, acknowledgment, and revocation IDs, but no record
details, so two machines that agree have equal digests.

`sync-state.json` (mode 0600) holds the hub's last answer: its revision,
digest, state, and the machine label of each confirmation's first delivery. It
keeps what the store cannot, such as the retirement sets of a fingerprint this
machine never held, so such a tombstone survives an emptied hub. One run does
these steps in order:

1. If `sync-state.json` is marked pending, import its state first. This replays
   a run that stopped after step 4, even when the hub is down.
2. Send the store's enabled state, united with `sync-state.json`, to
   `/sync/v1/exchange`.
3. Check that the answer's digest matches its state and that it keeps
   everything sent.
4. Under the memory lock, write the answer to `sync-state.json`, marked
   pending, with the list of confirmations that count before import.
5. Import it, then check that the store, with the tombstones the file keeps,
   holds everything the answer held and has its digest. A store that another
   writer changed in the meantime fails this check; the next run repairs it.
6. Clear the mark and send `{ revision, digest }` to `/sync/v1/receipt`. Only
   then does the run report success.
7. Record the exchange in the [analytics export](#analytics-export). A failed
   write is reported as `analyticsExport` in the result and does not fail the
   sync.

When an import changes memory, it saves a hash of the new `memory.md` before
writing it. The next writer can finish the cache and watermark after an
interruption if the document matches that hash. If it differs, normal
watermark reconciliation applies. Sync rejects HTTP redirects.

To return to dotfiles, remove `hub.json` and run
`filip-stack field-guide-sync`. Export replays a pending answer locally before
writing either portable file, so it also works while the hub is offline.
Only shared guidance uses the portable files.

Confirmations, triggers, acknowledgments, and revocations of shared records
travel with the state and merge as the annotations section above describes, so
a confirmation made on one machine carries `[confirmed]` on every machine, and
`unconfirm --id <id>` on any machine removes it everywhere after both sync.

**Seed manifest.** Before a machine's first exchange, while it has no
`sync-state.json` and no verified manifest, the client writes `sync-seed.json`
(mode 0600): the detail hash of every shared record (confidence, linked
subjects, `generic`, and examples), the confirmation, trigger, acknowledgment,
and revocation IDs of every annotation record, and the SHA-256 of
`retrieval.json` and `proposals.json`. Until the manifest is verified, each
exchange also sends the dotfile route's `field-guide.json` and
`field-guide-annotations.json` from `${XDG_CONFIG_HOME:-~/.config}/filip-stack/`.
After the import of step 5, every recorded detail hash and both file hashes
must be unchanged and every recorded ID set kept whole; a sync may only add.
Otherwise the run fails before step 6 and sends no receipt. A passing run marks
the manifest verified and keeps it. To accept a change the manifest refuses,
remove `sync-seed.json` after checking the store; the next sync then runs
without one.

**Arrivals.** Each import, the replay of step 1 included, compares the
confirmations that count for active records in the exchanged scopes before and after it. A
confirmation that counts only afterwards arrived from another machine, even one
that waited in `annotations.json` until its record arrived. The import writes
those to a file in `sync-arrivals/` with the guidance ID, the entry ID,
and the entry's first-delivery machine label from `sync-state.json`.
A replay uses the same file and the saved list from before import. The
lifecycle hook can claim it once the import clears the pending mark. The list
is computed from the store, so a hub can falsify a label but cannot hide an
arrival. The client refuses an answer whose `origins` holds a value that is not
a machine label (`[a-z0-9-]{1,32}`).

At session start in a main thread, never in a subagent or delegate, the
lifecycle hook claims every arrivals file by deleting it and shows the user one
message from a fixed template: per record, the first eight hex characters of
its guidance ID, the machine label, and `unconfirm --id <id>`. A label of any
other shape shows as "another machine", and an entry without a valid guidance
ID is skipped, so no other text from the file or the hub reaches the message.

### Hub service

`scripts/field-guide-hub.mjs serve --config <file>` runs the hub on an
always-on machine. The config is JSON with these fields; it holds the only
personal values, so it lives outside this repository:

| Field | Meaning |
| --- | --- |
| `host` | The hub's tailnet host name as `X-Forwarded-Host` carries it, including a non-default port such as `hub.example.ts.net:10443` |
| `logins` | The Tailscale logins that may call the hub |
| `machines` | Tailscale stable node ID to machine label (`[a-z0-9-]{1,32}`) |
| `socket` | Absolute path of the unix socket `tailscale serve` forwards to |
| `database` | Absolute path of `hub.db` |
| `tailscaleSocket` | Optional; tailscaled's LocalAPI socket |

The hub listens only on the socket, mode 0600, and binds no TCP port. It
refuses to start unless the directories of the socket and of `hub.db` are not
links, belong to its user, and no one else can enter them. The hub stores
`hub.db` in SQLite's write-ahead log (WAL) mode. The database holds the merged
state, the digest of each revision, the machine that first delivered each
annotation entry, and each machine's latest exchange and receipt.

Every request passes the gate before the hub reads its body:

1. Exactly one `Host: localhost`, one `X-Forwarded-Host` equal to `host`, and
   one `Tailscale-User-Login` on `logins`. Headers are counted as received, so
   a repeated or comma-joined gate header is refused.
2. An exact method and path. Machine routes are `POST /sync/v1/exchange`,
   `POST /sync/v1/receipt`, and bodyless `GET /sync/v1/status`. The hub serves
   no pages. Other paths return 404. Other methods return 405.
3. A machine route refuses any `Origin` or `Sec-Fetch-Site` header.
4. One `X-Forwarded-For` address, which tailscaled's `whois` must resolve to a
   `Node.StableID` in `machines`. The label comes from that map, never from the
   body or the node's name.
5. One `Content-Type: application/json`, optionally with `charset=utf-8`, and
   at most 4 MiB of body.

The exchange body is `{ subscriptions, state, digest }`. `state` is sync state
version 3, and `digest` must match it. To send project blocks or subscribe to
projects, the client must also declare `"projectRestore": true`. Every object
in the exchange is closed, so a body that names a
standing, approval, proposal, or origin field is refused. The hub merges the
state in one transaction and records the gate's label as the first delivery
of each new entry. Each entry ID belongs to one fingerprint and kind.
A conflicting state returns 409. A union that could not fit in the next
4 MiB exchange returns 413. Both leave the hub unchanged.
It answers `{ revision, state, digest, origins }` for shared guidance and the
requested projects. The revision grows when the digest of the whole hub state
changes. A receipt `{ revision, digest }` matches the machine's most recent
answer, so two machines can match the same revision with different digests.

No hub module loads the CLI, the lifecycle hook, or the code that creates a
confirmation. The hub stores what machines send and never creates authority.

The hub has no pages. Check machines and revisions with `hub status` (see
[hub sync](#hub-sync)). Workflow numbers, such as review rounds and delegates,
are on the workflow-analytics hub. Run the service from the installed runner:

```text
node <guide-root>/runner/scripts/field-guide-hub.mjs serve --config <file>
```

`serve` still accepts `--ui-dir <dir>` and ignores it, so a unit written by a
release that served the Memory page starts; `setup` writes a unit without it.

`serve --dev [--port <n>] [--machines <label,...>]` is the only TCP mode, for
trying sync on one machine. It binds 127.0.0.1, opens a scratch `hub.db` in a
new temporary directory, prints `{ url, stateDir }`, and names every machine
caller `dev`. With `--machines`, those labels form its machine map, and a
client run with `FIELD_GUIDE_DEV_MACHINE=<label>` sends that label in an
`X-Field-Guide-Dev-Machine` header, so one computer can try several machines.
A configured hub refuses that header.
It requires its own loopback address in `Host` and applies the same route
rules.

**Set up the service.** On the hub host, Linux with systemd:

```text
node <field-guide-skill-directory>/scripts/field-guide-hub.mjs setup --config <file> [--guide-root <dir>] --dry-run
node <field-guide-skill-directory>/scripts/field-guide-hub.mjs setup --config <file> [--guide-root <dir>]
```

`setup` writes the config to `~/.config/field-guide-hub/config.json` (mode
0600), installs the [runner](#runner-install) in the guide root, and writes
`field-guide-hub.service`, which runs `serve` from the runner, and a daily `field-guide-hub-backup` timer that keeps seven
snapshots in `backups/` beside `hub.db`. It creates the config, data, and
socket folders private. It checks the Tailscale Serve route for the host's
port and prints the `sudo tailscale serve --bg --https=<port> unix:<socket>`
command while the route is missing; it never runs it, and it refuses a port
that Funnel or another target uses. Rerun it until it reports `route: ready`.
A hub already running from the same unit texts, config, and runner is adopted:
`setup` reports `adopt`, records it, and restarts nothing. Afterwards an
unchanged run reports `current`. `setup --remove` removes the units and config,
keeps `hub.db` and its backups, keeps the runner while the nightly timer uses
it, and prints the Serve command to retire the route.

**Upgrade from a release that served the Memory page.** On the hub host, run
`setup` before `filip-stack update` or `field-guide-dream.mjs install
--if-installed`. `setup` installs the new runner and rewrites the unit without
`--ui-dir`, with one restart. An install that runs first restarts the hub on
the new runner with the old unit, and the next `setup` restarts it again.

#### Runner install

The nightly timer and the hub
service run one runner, `<guide-root>/runner`, a link to a `.runner-<id>/`
folder. One install function, used by `install`, `install --if-installed`,
`hub join`, `setup`, and `host-config update`, owns it and its receipt,
`setup.json`. The receipt records each runner's release and the tree hash of
its scripts, and of the UI bundle a runner from an earlier release holds, with
the unit texts. A run whose source tree differs
stages a new runner, keeps the previous one, and switches the link. The hub
restarts only when its runner or one of its texts changes, after a snapshot
that passes SQLite's integrity check. `setup --rollback` or `hub join --rollback`
returns to the previous runner and units and holds the install: every later
install, refresh, join, and setup reports `held` and changes nothing until
`--resume`. After a rollback to a release that measured review rounds and
delegates, the nights the newer release already ran count as done, so the
timer reports `not-due` and writes no workflow rows for them. Replay one with
the rolled-back runner:

```text
node <guide-root>/runner/scripts/field-guide-dream.mjs run --night <night> --guide-root <guide-root>
```

The plugin's own copy is the newer release, so running it instead writes a
row without workflow counts.

A runner whose files no longer match the receipt is refused; remove
`setup.json` to install it again. A runner copied by an earlier release, a real
folder with no receipt, is adopted when it matches the plugin, and otherwise
replaced without a rollback target. The nightly timer starts or stops only when
the recorded state turns it on or off or changes its unit, so `setup` leaves a
timer installed with `--no-enable` off. Removing one role stops its units
before it deletes their files, and is refused while the install is held.

Known limitations:

- `--rollback` acts on the shared receipt, so it rolls back both roles. If the
  previous state had only the nightly units, the hub stays off until `--resume`.
  `hub join --rollback` on the hub machine rolls the hub back without a snapshot.
- Concurrent installs are not locked. If two collide, delete `setup.json` and
  run the install again.
- A crash during adoption before the receipt is written leaves no `runner`
  link; rerun `setup`.
- Adoption compares unit texts byte for byte, and they name `process.execPath`,
  `PATH`, and the guide root. Pass `--guide-root` and check `--dry-run` first.
- A prune that runs during an exchange can fail that exchange with HTTP 500;
  the next hourly run retries it.

**Back up and restore the hub.** Run `field-guide-hub.mjs backup --config <file>
--to <dir> --keep <n>` while the service is running. The command uses SQLite's
online backup API to include commits still in the WAL. It requires Node.js
22.16 or later on the 22.x line, or Node.js 23.8 or later.

The command creates the destination if needed. The directory must belong to
the user running the command, have mode 0700, and be a real directory.
Snapshots have mode 0600 and names of the form `hub-YYYY-MM-DDTHH-MM-SS.mmmZ.db`
in UTC. After saving a snapshot, the command keeps the newest `<n>` snapshot
files, where `<n>` is a positive integer. A snapshot must pass SQLite's
integrity check before it is kept. It prints one JSON line with the
`snapshot` path and the `kept` and `removed` counts. After the snapshot it
deletes sync-log rows (`revisions`) older than 90 days, except the current
revision's, and prints their count as `pruned`. It deletes rows only, so the
previous release still opens the database.

To restore a snapshot, follow these steps.

1. Stop the hub service.
2. Copy the snapshot over the `hub.db` file named by the config.
3. Remove `hub.db-wal` and `hub.db-shm` next to that file if they exist.
4. Start the service. Run `hub status` on a client to check the restored
   revision.

The optional `.obsidian/` directory is not part of the index contract. Field-guide
commands ignore all files below it.

## Local analytics

Analytics is disabled by default. `analytics-enable` requires an initialized
guide and writes `analytics/config.json`. `analytics-disable` stops new events
without deleting past events. Analytics files are separate from canonical
`memory.md`, its cache, and indexed review evidence. The event log is local,
append-only JSONL. Its records contain timestamps, event IDs, host or project
keys, guidance IDs, and categorical outcomes. It does not store prompts,
retrieval queries, guidance text, transcripts, or source content.

When enabled, normal guidance retrieval appends an event and may return an
`analyticsEventId`. Logging failures do not block retrieval, submission, or the
hook. A report reads the available events and states missing or insufficient
reviewed data explicitly. Hook events count invocations only. Agent-reported
impact and independent review are separate events; neither changes guidance
status or evidence thresholds. No historical events are synthesized when
analytics is first enabled. The reviewed capture rate depends on which cases
are sampled; use a stable random UUID per case and include eligible misses in
the sample. The report does not infer corrections outside that sample.

An impact input has `schemaVersion: 1`, the retrieval's `analyticsEventId` as
`retrievalEventId`, a returned `guidanceId`, and `effect: applied` or
`decision_changed`. A separate reviewer can confirm or reject a claimed
decision change. A reviewer can also label sampled corrections as
`eligible_captured`, `eligible_missed`, or `not_eligible`. Do not review your
own claimed impact. The report separates activity, agent reports, and reviewed
outcomes. `reviewConfirmationRate` is the fraction of reviewed decision-change
claims confirmed; `captureRate` is the fraction of eligible cases captured in
the reviewed sample. Neither estimates an overall prevention rate. An
invocation event proves the hook ran, not that guidance helped.

## Analytics export

`analytics-export.json` (mode 0600) is a public, versioned file of numbers for
other local tools, such as the Workflow Analytics plugin. Field Guide rewrites
it after each nightly run and each successful sync, never reads it back, and
does not know who reads it. A reader must refuse a file whose fields differ
from the version it knows. Version 1:

```json
{
  "version": 1,
  "days": [{
    "date": "2026-12-06", "eligiblePrompts": 12, "scoredPrompts": 10, "corrections": 2, "captures": 1,
    "misses": { "shown": 0, "notShown": 1, "unknown": 0 },
    "store": { "active": 40, "candidate": 2, "standing": 5, "suppressed": 1 }
  }],
  "sync": { "at": "2026-12-07T09:00:00.000Z", "revision": 42, "current": true, "projects": false }
}
```

- `days` holds the last 180 dates with a nightly metrics row, one per date (the
  last row wins after a rescore), with the counts above only. A row missing one
  of them is left out.
- `sync` is the last successful exchange, or `null`: its time, the revision
  this machine holds, whether that is the hub's current revision (`null` when
  the hub has no status route), and whether project sync is on. A nightly run
  keeps the block it finds when it holds exactly those four valid fields.
- Version 1 leaves out proposals and prompts that had guidance shown; adding
  them means `version: 2`.

## Obsidian compatibility

You can open `~/.field-guide` as an Obsidian vault for read-only inspection and
manual audits. Obsidian stores vault settings under `.obsidian/`.

Treat `.obsidian/` as disposable client state. Do not store guidance, evidence,
schemas, or agent instructions there. Field-guide commands must work without
Obsidian and must not read `.obsidian/` during guidance retrieval.

Obsidian links, plugins, properties, and views are optional. They must not define
field-guide identity, lifecycle, validation, or retrieval behavior.

## Review record

Use one record per correction commit. A record may contain multiple review rounds that led to that commit.

```md
# <concise learning title>

- Date: `YYYY-MM-DD`
- Repository: `<repository name>`
- Branch: `<branch>`
- Commit: `<full 40-character hash>`
- Commit link: <URL or `not available`>
- Review source: <pull-request URL, comment URL, user review, or other concise source>
- Outcome: `accepted` or `modified`

## Review rounds

### Round 1

- Feedback: <what was challenged>
- Evaluation: <why it was valid and how it applied here>
- Change: <what changed>
- Verification: <focused evidence>

## Durable learning

- Lesson: <generalized preference or anti-pattern>
- Scope: `project` or `shared`
- Guidance file: <relative link to patterns.md or shared topic>
```

Replace every placeholder before saving the record.

Use `accepted` when the change applies the feedback as given. Use `modified` when the implementation adapts it.

Omit later review rounds when there was only one.

## Project patterns

Keep `patterns.md` organized by stable topic. Each project pattern states:

- the preferred pattern or anti-pattern
- when it applies
- a link to at least one supporting review record.

When later evidence changes a pattern, update the guidance and retain the historical review records.

## Shared promotion

This section applies to indexed shared Markdown files that use project review records. It does not define scope or activation for machine-recorded guidance in `memory.md`.

For machine-recorded guidance, use the capture policy. An explicit portable user preference becomes active shared guidance immediately. An inferred shared learning requires independent evidence from two repository identities and `generic: true`.

Create a focused file under `shared/` only for cross-project guidance.

Promote an explicit user preference immediately when its semantic applicability is shared. Otherwise, require committed evidence from two project guides.

Record one of these evidence shapes near the top of the shared file:

```md
- Promotion: `explicit-general-preference`
- Preference source: <where the user stated the general preference>
```

```md
- Promotion: `multi-project-evidence`

## Evidence

- [<first project review>](../projects/<repo-key>/reviews/<record>.md)
- [<second project review>](../projects/<repo-key>/reviews/<record>.md)
```

The `explicit-general-preference` label includes an explicit preference whose meaning is portable without a repository-specific contract. The user does not need to state the word "general."

Multi-project evidence must link indexed review records from two project guides. Keep both repositories available during validation.

The utility verifies commits, promotion data, evidence links, and related local Markdown links.

Project-specific contracts and conventions stay in that project's `patterns.md`, even when they recur within one repository.
