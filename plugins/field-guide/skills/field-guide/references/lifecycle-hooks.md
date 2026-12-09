# Field-guide hook lifecycle

## Purpose

The Field Guide plugin injects bounded stored guidance at session start, on
each typed prompt, and at the events that guidance is tagged for, and adds a
short lifecycle instruction for Claude and Codex agents.
Command details remain in the field-guide skill and do not appear in hook output.
The adapter reads only the event fields listed under Privacy boundary.

## Host selection

Claude and Codex discover the default `hooks/hooks.json` file. Its host-neutral
shell command uses `PLUGIN_ROOT` when Codex sets it and falls back to
`CLAUDE_PLUGIN_ROOT` for Claude.

The adapter accepts `PLUGIN_ROOT` for Codex or `CLAUDE_PLUGIN_ROOT` for Claude.
Codex can set both variables for plugin compatibility. An unknown host returns
no output.

## Lifecycle behavior

Claude and Codex register the `SessionStart`, `UserPromptSubmit`, and
`PostToolUse` hooks. On a prompt the user typed in a main thread, the
`UserPromptSubmit` hook instructs the agent to evaluate `capture`, `ask`, or
`skip` before its final response. Prompts in delegates and subagents, and
prompts a host or agent wrote, get no such instruction; see
[Typed prompts](#typed-prompts). The `PostToolUse` hook matches `Bash` and
injects event-tagged guidance; see [Event injection](#event-injection).

## Guidance injection

The `SessionStart` hook matches `startup`, `clear`, and `compact`. It skips
`resume` and `fork` because their transcripts already hold earlier injections.
It injects these sections, in order. Sizes are characters of the rendered
section, header included, as the hook log counts them:

1. **Standing guidance**: up to eight active shared records from
   `retrieval.json`, in the order the user set with `standing set`, within
   1,280 characters. `config.json` `standingChars` replaces that allowance; 0
   turns the section off. The section exists for rules that share no words
   with the tasks they govern, so prompt matching would never find them.
2. **Project guidance**: up to three of this repository's newest active
   project records, within 512 characters.
3. **Restored guidance**, after a compaction only: the active shared records
   the session received from prompts, events, or an earlier restore, that are
   not standing, within 1,280 characters (the prompt and event allowances
   together), at their current text and markers. A retired or suppressed
   record is skipped.
4. **Subject index**: one line that lists the subjects of the other applicable
   active records, within 512 characters, so the agent can retrieve one when a
   task needs it. A record that did not fit its section is listed here.

Outside a Git repository, or in a directory Git cannot resolve, only shared
records apply: the standing section within at most 512 characters, and the
restored section after a compaction. No project section or index is injected.

Every `UserPromptSubmit` for a typed prompt uses the prompt as a retrieval
query. It injects up to two matching active records that are not already in
context. A session may receive at most 768 characters of prompt-matched
guidance in total, header lines included; a record that no longer fits is not
injected. Outside a repository, prompts match shared records only. A prompt
with no session start, such as one in a session that began before the plugin
was installed, is matched the same way. A failed retrieval injects nothing and
the next prompt tries again.

The allowances belong to the session. Session state carries the characters
spent, and a compaction keeps them, so a compaction re-emits the start
sections but restores no prompt or event allowance. A subagent prompt, which
carries `agent_id`, keeps its own state under the session ID and agent ID:
Codex subagents reuse the parent's session ID, and a child's matches must not
count as in the parent's context or spend its allowance.

### Typed prompts

The hook sorts each prompt by who wrote it, from the whole first line a host
writes, so a prompt the user types that only starts with the same words stays
typed:

- **Notice**: gets no matched guidance and no lifecycle instruction. These
  first lines, with any values:
  - `Delegated task node:<id>` (a T3 Code delegate completion)
  - `Update on pull request #<n> (<url>) which T3 Code is watching for you:`
    and `Pull request #<n> (<url>) …, so T3 Code stopped watching it.` (T3 Code
    pull request notices)
  - `[T3 Code: scheduled task "<name>" sent this prompt, not the user typing in
    this chat.]` (a T3 Code scheduled task)
  - `Note: the T3 server restarted, and this background work was cancelled
    before it finished.` and `Your turn ended while … still running.` (T3 Code
    notices)
  - `Another Claude session sent a message:` followed by `<agent-message`, a
    `[SYSTEM NOTIFICATION - NOT USER INPUT]` line, and `<task-notification>`
    followed by `<task-id>` (Claude hand-backs and task notifications)
- **Agent message**: matched, because it carries task content such as a
  delegate's brief, but gets no lifecycle instruction. T3 Code marks it with a
  first line `[T3 Code: the agent in T3 thread "<id>" sent this message, not the
  user.]` or `[T3 Code: this message came through T3 Code's tools, not from the
  user typing in this chat.]`.
- **Typed**: everything else. Matched, and in a main thread the first typed
  prompt of a session, and the first after each compaction, gets the lifecycle
  instruction; it stays in context, so later typed prompts do not repeat it.
  Without a guide or a session ID, every typed main-thread prompt gets it.

The patterns live in `noticePatterns` and `agentPatterns` in
`field-guide.mjs`. Hook input carries no field that says who wrote a prompt, so
these first lines are the only provenance. Known gap: a scheduled task or other
automation on a host that writes no such line counts as typed.

### Suppressed guidance

`suppressed.json` lists records under review because they conflict with live
guidance; see [storage](storage.md#standing-guidance-and-suppression). Every
path leaves them out: session start, prompts, events, the `retrieve --event`
echo, the CLI's `retrieve`, and confirmation. Suppression applies before the
rule that hides a shared record whose text a project record repeats, so
suppressing the project copy shows the shared copy, and hiding both needs both
listed. A session that already received a record that is now suppressed gets
one line at its next prompt, typed or not, saying those lines are under review
and not to be followed. The record then leaves the session state, so the line
appears once. An exact confirm prompt carries that line too, and a record a
confirmation displays counts as in the session's context, so a later
suppression retracts it.

A `startup` event for a session that already has state injects nothing and keeps
that state. Codex subagent hooks reuse the parent's session ID, so this stops a
subagent start from resetting the parent session. A session start whose input
carries `agent_id` injects nothing and neither reads nor writes session state,
so a native subagent's compaction cannot restore the parent's records into the
child or overwrite the parent's state.

`retrieval.json`, `suppressed.json`, and `config.json` are read without
following a symlink and without waiting on a FIFO, and only as regular files;
see [storage](storage.md#standing-guidance-and-suppression).

Each injected record is one line: its subject and its learning. Injection never
includes evidence. Without an initialized guide, the hooks inject nothing.

In a main thread, a line starts with markers from `annotations.json`:
`[confirmed]` for a user confirmation, then one `[<trigger>]` per event trigger,
then the subject, as in
`- [confirmed] [pr-merged] [git-cleanup] After a merge, remove its worktrees.`
Only these lines show confirmation; `retrieve` never reports it. Stored text
that uses a marker word in brackets is escaped. A subject named `confirmed` or
like a trigger renders as `\[confirmed]`, a marker word anywhere in the
learning renders with a backslash, and a learning that starts with `[` renders
with a leading backslash. Unicode line separators render as spaces.
Delegates and subagents receive the same lines without markers.

[Codex supports plugin-bundled hooks and `UserPromptSubmit` additional
context](https://learn.chatgpt.com/docs/hooks#plugin-bundled-hooks). Codex parses
`suppressOutput` but does not implement it. Codex can therefore show the hook
run and injected developer context.

[Claude accepts `suppressOutput` without acting on it](https://code.claude.com/docs/en/hooks#json-output). An isolated local Claude Code check also showed that a blocking Stop reason remains model-visible. The adapter therefore returns an empty object for direct Stop input.

The UserPromptSubmit instruction preserves agent judgment. Every decision
preserves the normal task response. The instruction permits these visible
results:

- `capture`: show the concise field-guide change notice.
- `ask`: append one focused learning question without delaying or replacing the task result; write no memory while awaiting the answer.
- `skip`: write nothing and show no field-guide text.

The end-of-task evaluation is instructed but not enforced. Hook errors and
unknown hosts fail open. If a host disables or has not trusted the hook, agents
use the Field Guide through normal skill routing.

When local analytics is enabled, the adapter appends one `hook_invoked` event
for a supported `UserPromptSubmit` call and one `injection` event with the
trigger and guidance IDs for each session-start or prompt injection. A
compaction restore counts as a session-start injection. Event injections
record no analytics, because a plugin copy that has not been updated rejects
an unknown trigger in the shared event log. This records invocation activity only.
It does not prove that the host delivered the context or that the agent used
guidance. Analytics write failures do not change the hook output.

## Event injection

The `PostToolUse` hook, with a `Bash` matcher, injects guidance tagged for an
event after a main-thread shell command in a form it recognizes, when the
result shows the command ran and succeeded:

| Command | Event |
| --- | --- |
| `gh pr merge`, `gh stack merge` | `pr-merged` |
| `gh pr create` | `pr-created` |
| `op read`, `op item get`, `op inject`, `op run` | `secret-read` |
| The Field Guide CLI's `retrieve --event <trigger>`, run directly or as the script of `node`, `sh`, or `bash` | `<trigger>` |

The hook splits the Bash input into simple commands at `&&`, `||`, `;`, `|`,
`&`, and newlines, and skips leading `NAME=value`, `env`, and `command`. Quoted
text is one word, so `echo "gh pr merge"` matches nothing. The script of a
`sh`, `bash`, or `zsh -c` wrapper is checked one level deep. A command counts
only when the input has no `||` and only `&&` follows it, so a zero exit proves
it succeeded: `gh pr merge 5 || true`, `| tail`, and `; git pull` count as
nothing. A secret read follows looser rules, described below. The hook reads past two command substitutions, each as one word:
`$(cat <<'EOF'` with its body up to the first `EOF` line and a `)` on the next,
and a one-line `$(…)` without quotes, parentheses, `$`, redirects, or
separators. A heredoc body is never a command, and the rest of the input is
checked as usual, so `"$(date)" || echo failed` counts as nothing. Any other
heredoc, substitution, or backtick (except one that reads a secret, below), a `#` comment, a parenthesis, a wrapper
with a `-n` or `-o` option or a word before `-c`, a `GH_REPO=` or `GH_HOST=`
anywhere in the input, `--help`, `--dry-run`, `--web`, and `--disable-auto`
also count as nothing. So do an attached or `=` spelling such as `-Ro/r`,
`-sb`, or `--auto=true`, and a substitution or `$` in the PR position; a
substitution is never a literal path for `cd` or `--repo-root`. Any form the
hook does not recognize falls back to the skill's retrieval rule. The adapter
loads the Field Guide modules only when the input names `gh`, `op`, or the
Field Guide script, and makes no network calls.

The records come from the repository the command acted on: `cwd`, changed by
each `cd <literal path> &&` before the command, or a retrieve's `--repo-root`.
Any other `cd`, a PR URL or `--repo` outside that repository's `origin`, or
events in different repositories inject nothing. A secret read names no
repository, so its records come from the session's directory, `cwd`, like the
session's other injections, whatever `cd` ran before the read; outside a Git
repository it injects nothing. A read counts only when the command's other
events, if any, act in `cwd` too. So `op read op://… && cd ../other && gh pr merge 5`,
or the same with `cd packages`, injects the merge's guidance as if the read
were absent, and the read stays pending for the next one. All events in one
command share one block of up to three active records tagged with any of them:
records tagged for a `gh` event first, then records tagged only
`secret-read`, and within each, project records first, then shared, with the
markers described above. When the shared block shows no `secret-read` record, or its longer header would
show fewer of the `gh` event's records than that event shows alone, the hook
shows the `gh` block alone and the read stays pending. A `gh` or `op` event
skips records already in context and draws on its own session allowance of 512
characters, so a later PR or secret-read event still fits after prompts spent theirs. A
`retrieve --event` command gets these lines because the CLI never reports
confirmation, so a footer that retrieves `handoff` guidance sees which of the
first three records are confirmed. That echo shows every tagged record within
1,536 characters, even ones already in context, every time, also after the
same event injected automatically; its characters are
counted in session state apart from the event allowance, and it is never
refused. When one command holds both, the echo and the `gh` or `op` events get separate
blocks: the `gh` or `op` block leaves out records already in context or in the echo, and
only its characters count against the event allowance. For `gh pr merge --auto`, the text says the merge may only be
queued and to confirm that the PR merged before acting on the guidance.

A `gh pr merge` that names its PR by number or URL as its positional argument
injects once per PR per session; a URL in an option value such as `--body` is
not the PR. A `--auto` merge leaves the PR pending. The PR's key is
`host/owner/repo#number`, from the URL or from `--repo` or `origin` with the
number, so both forms of one PR match.
`gh repo set-default` can name another repository than `origin`; that affects
only this key. Session state stores only a SHA-256 hash of the event and key,
and keeps it through compaction. An event spends its key only when its block
showed a record tagged with that event, so a read in the same command as a
merge, with only the merge tagged, leaves the read pending. A secret read injects once per session,
whichever secret it reads: its key is the event alone, and nothing from the
command, such as an `op://` reference, reaches session state or the hook log.
Other events inject every time.

A secret read is `op` followed by `read`, `item get`, `inject`, or `run`. Global
options may come first, so `op --account x read`, `op --format json item get`,
and `op --vault v item get` count. `op signin`, `op whoami`, `op item list`,
`op vault list`, and other subcommands that read no secret count as nothing.
The words after `--`, or from the first word after `run` that is not an
option or its value, belong to `op run`'s child command, so
`op run --env-file .env -- gh --help` counts and `op run --help` does not.
Because a missed read costs more than one extra reminder, the hook counts a
read in three places a zero exit does not prove it succeeded:

- Piped on, as in `op read op://… | gh auth login --with-token`. Only `&&` or
  `|` may follow the read.
- Inside a `$(…)` or backtick substitution anywhere in the command, as in
  `TOKEN=$(op read op://…)`, `export TOKEN="$(op read …)"`, or
  `curl -H "Authorization: Bearer $(op read …)"`. The substitution's own
  script follows the same rules, so `$(op read … | tr -d '\n')` counts and
  `$(op read … || echo none)` does not. Only a substitution with no
  parentheses or backticks inside is read.
- Inside a `zsh -i -c '…'` or other wrapper's script, with either of the above,
  or in a substitution in the wrapper's other words, as in
  `bash -c '…' "$(op read …)"` or `TOKEN=$(op read …) bash -c '…'`.

`||` anywhere in the input, `;` or a newline after the read, a trailing `&`,
and `--help` still count as nothing. The hook reads a substitution without
regard to quotes, so a single-quoted literal such
as `echo '$(op read op://…)'` counts as a read; a quoted `"op read"` with no
substitution, a grep pattern, and a heredoc body do not. A here-string
(`<<< "$(op read …)"`) and a process substitution (`<(op read …)`) count as
nothing. The hook does not track escapes either, so an escaped `\$(` counts as
a read: rightly in `bash -c "TOKEN=\$(op read …)"`, whose wrapper runs the
substitution, and falsely in `echo "\$(op read …)"`.
A read outside a Git repository injects nothing, as every event does.

The hook injects nothing, and changes no state, when:

- The command ran in the background, by `run_in_background` or a
  `backgroundTaskId` in the result, because the result arrives when it starts.
- A retrieve names another `--guide-root`.
- The command did not succeed. Claude reports a failed call as
  `PostToolUseFailure`, which the plugin does not register, and the hook also
  skips an interrupted or error result and a non-zero exit code. Codex sends
  failures to `PostToolUse` too, so a Codex event needs a zero exit: a first
  `Exit code: 0` or `Process exited with code 0` line, or an exit code field
  of 0.
- The call runs in a subagent or a T3 Code delegate. See
  [Main-thread detection](#main-thread-detection). A delegate's merge leaves
  the main thread's event pending.
- No guide exists, the repository is unknown, nothing is tagged with the
  event, or, for a `gh` or `op` event, every tagged record is already in context or
  none fits the event allowance left.

The hook does not see a merge done through a GitHub tool or MCP server instead
of a shell command; the skill tells the agent to retrieve the event's guidance
then.

[Codex supports `PostToolUse` for shell commands, matched as `Bash`, and adds its
`additionalContext` as developer context](https://learn.chatgpt.com/docs/hooks).
Codex 0.169's bundled hook schema confirms `agent_id`, `session_id`, `cwd`, and
`hookSpecificOutput.additionalContext` in the output; the command and response
shapes come from the documentation. A live Codex probe has not
been run. Claude's per-handler `if` filter matches each subcommand and could
skip unrelated commands before a process starts. It takes one rule per handler,
so it would need one handler per command form. One `hooks.json` serves both
hosts, and Codex does not document `if`; if Codex ignored it, each of those
handlers would run on every shell command. The plugin therefore sets no `if`.

## Main-thread detection

A hook runs in a main thread unless one of these holds:

- The hook input has `agent_id`. Claude and Codex set it for subagents.
- `T3CODE_THREAD_ID` starts with `thread:delegated-task:` (a local T3 Code
  delegate) or `mcp:launch:` (a remote one). Main T3 Code threads have a plain
  UUID, and other hosts set no value.

## Confirmation prompt

A `UserPromptSubmit` prompt that, trimmed, is exactly `confirm fg:<id>` in a
main thread confirms one active record. `<id>` is a full guidance ID or an
unambiguous hex prefix of at least eight characters. The hook writes the
confirmation to `annotations.json`, bound to the record's fingerprint, and
shows the confirmed text twice: as `systemMessage`, which the user sees, and
as context, which the model sees. Both hosts support `systemMessage` on
`UserPromptSubmit` and `SessionStart`.

Anything else confirms nothing: extra text, a quoted ID, several IDs, a pasted
report, an unknown or ambiguous ID, a record that is not active, a suppressed
record, which the hook reports as under review, and every prompt in a delegate
or subagent. A prompt in that exact shape gets one short
reason. Any other prompt in a main thread that mentions `confirm fg:` keeps
its normal output and gains one context line, for the model only, that says nothing was
confirmed; the user sees no message. A confirm prompt gets no
lifecycle instruction and no prompt-matched guidance, and spends none of the
prompt allowance. It does carry a pending retraction line, and the record it
shows joins the session's context.

A prompt that, trimmed, is exactly `confirm fg:proposal:<id>` in a main thread
approves one stored proposal in `proposals.json`, by the same rules. `<id>` is
an unambiguous hex prefix of at least eight characters. The hook stores the
time and the host on the proposal and shows the proposed text. An expired or
applied proposal is not approved. The agent then applies it with
`consolidate --approval`, which confirms the replacement.

The hook cannot tell who sent a prompt. An agent that sends the exact prompt
to a main thread through a host tool is barred by guidance, not by the hook.
No Field Guide command creates a confirmation or an approval; import copies
confirmations from the synced file, which the user trusts like the store.
`consolidate --approval` confirms only the replacement of a proposal that the
hook approved.

## Version line

When `memory.md` or `annotations.json` has a schema version newer than the
plugin reads, `SessionStart` returns one `systemMessage` line that asks the user
to update the Field Guide plugin. Guidance from a newer `memory.md` is not
injected; with newer annotations, guidance is injected without markers.
Commands that write annotations, including a capture that creates a record,
retirement, and delete, stop with an error until the plugin is updated. A
malformed `annotations.json` stops them the same way, and `validate` reports
it.

## Nightly report

When the nightly job has published a report, the first prompt the user types
in a main thread claims it by creating a claim file under
`~/.field-guide/dream/claims/` exclusively, and returns the report as its
`systemMessage`, after any confirmation message. Two prompts at once produce
one claim. A host notice, an agent's message, a subagent prompt, and an exact
confirm prompt never claim it. A failed read or claim shows nothing; the report
stays in `history.md`. See [nightly report](nightly-report.md#report-and-dashboard).

## Privacy boundary

Besides `hook_event_name`, the adapter reads only the `session_id`, `cwd`, `source`,
`prompt`, `agent_id`, `tool_input.command`, and `tool_response` fields, and the
`T3CODE_THREAD_ID` environment variable. It runs Git in `cwd`, or the directory a command's `cd` or `--repo-root` names, to identify the repository and reads the
local guidance store, including `retrieval.json`, `suppressed.json`,
`config.json`, and the nightly `dream/report.json`. It does not access source files or files referenced by
the event. It uses the prompt only as an in-memory retrieval query, to
recognize a confirmation prompt, and to tell a typed prompt from one a host
wrote, and never emits or persists it. It uses the
Bash command only in memory to recognize an event and its target, and reads
`tool_response` only to detect a failure; it never emits or persists either. A
confirmation stores an entry ID, the time, the host, and the revocation IDs it
saw, some derived from retirement IDs, keyed by the record's fingerprint. Hook
output contains static text and stored guidance only.

Session state lives in `~/.field-guide/sessions/`, one file per SHA-256 hash of
the session ID, or of the session ID and agent ID for a subagent prompt. It
holds only injected guidance IDs, the IDs of shared records the session
received, SHA-256 hashes of the events and targets already injected, and the
characters spent on prompt guidance, event guidance, and `retrieve --event`
echoes, and a `reminded` flag that records the capture reminder is in context.
A new session, a clear, and a compaction reset the flag; if that reset fails to
write, the reminder waits for the next successful reset. The adapter writes the state before it returns
guidance, so a failed write prevents repeated injection. It writes each state
file to a new temporary file and renames it into place, so it never follows a
symlink at the state path. If `sessions/` is not a local directory, for example a
symlink, the adapter writes no state and injects nothing. Each session start
removes state files older than seven days and leaves other files in place. Without an initialized guide, the adapter writes no state.

The adapter appends one line to `~/.field-guide/hook-log/<YYYY-MM>.jsonl` (UTC
month) for each session-start, prompt, and recognized event call that runs past
host and input checks, including calls that return no guidance. A line holds
the time, the SHA-256 hash of the session ID, the host, whether the thread is a
main thread, the event, the character counts of the model context and the
visible message, the IDs of records retrieval injected, and, for a prompt,
whether the user typed it. A retraction line counts toward the character
counts but adds no ID. A session-start
event names its source only when it is `startup`, `resume`, `clear`, or
`compact`. Text a confirmation prompt returns counts toward the character
counts but adds no ID. A line never holds prompt text, commands, paths, or
guidance text. Each line starts with a newline, so a line cut short by a failed
write stays separate; readers skip blank and unparseable lines. A PostToolUse
call for an unrelated or failed command returns before logging. After a
session start writes its line, it removes log files older than the current UTC
month and the two before it, on a best-effort basis. The log is always on,
local, and never synced. Without an initialized guide, or when `hook-log/` is
not a local directory, the adapter writes no log. A log failure never changes
the hook output.

If analytics is enabled, the adapter also reads the local analytics setting and
writes event metadata: timestamp, event ID, event type, host, project key,
trigger, and guidance IDs. It never writes prompt text.
