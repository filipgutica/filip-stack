# Record one change

Use Node 22.12+ on a POSIX host. No package install, server or build is needed. From the installed skill directory, for a new standalone example:

```sh
node scripts/thread-record.mjs append local example-export <<'JSON'
[
  {"id":"p1","kind":"prompt","title":"Export visible columns"},
  {"id":"s1","kind":"plan-change","title":"Check hidden fields","status":"running","refs":{"messageId":"p1"}}
]
JSON
node scripts/thread-record.mjs append local example-export <<'JSON'
{"id":"s2","kind":"plan-change","title":"Checked hidden fields","status":"done","supersedes":"s1","refs":{"messageId":"p1"}}
JSON
node scripts/thread-record.mjs view local example-export
```

Open the returned `view` path. The sibling `record` JSON is authoritative. Use the host’s actual IDs as separate arguments, never interpolation into shell source. Reuse the pair on this machine after a restart. No automatic cross-machine sync. For a new fork use its own identity and a known source link.

## Entries

See the [example](../example.json) and [JSON Schema](../schema.json). Send entries only. The writer fills omitted UTC times, identity, version and revision. IDs are immutable. Repeat an identical batch after a lost response, including identical explicit times. A changed entry needs a new ID. Use `supersedes` with a prior ID of the same kind for a correction or status transition. Keep the earlier path. New steps and review rounds get their own IDs.

| Kind | What to record |
| --- | --- |
| goal | The thread’s purpose in one short title. Update only when that purpose changes. |
| prompt | A safe summary when no host prompt is available. Use the unique message ID as id or set refs.messageId. For a revision with no new host ID, use a new entry ID with supersedes and omit refs.messageId on the prompt. For a known fork use refs.forkOf with the source entry ID. |
| plan-change, decision, note | One step or choice. Put the observable reason in detail. |
| agent, handoff, result | A role, model and observed start/end or token count in agent on agent entries only. Use refs.subagentId and refs.parentId for the actual hierarchy. Record work passed on, failures and outcomes. |
| review-round | review with round, verdict and findings. Use approve or changes for review loops. Each finding has a title and optional severity (blocker, should, nit), outcome (accepted, rejected, duplicate, unrelated, regression) and resolution. |
| council | council with votes by voter and choice, optional public reason, dissent and final decision. Never invent agreement. |
| delivery | One safe refs.url for an issue, PR, run, ticket, preview, site or related thread. |

Link each entry to its request via refs.messageId. Add runId, planId or subagentId in refs when known. Never guess a relationship. Set status only if observed, using queued, running, blocked, done, failed or cancelled. When direction changes, supersede each abandoned unfinished step with a cancelled entry. For unfinished work, keep the next step queued. Times use UTC with milliseconds. Use plain, single-line titles up to 240 characters and detail up to 2,000. Use HTTP(S) without credentials, query or fragment or a T3 v2 thread link. Secret checks cannot detect every sensitive value.

## Storage and host integration

The private folder is `~/.thread-record`. The filename is the lowercase SHA-256 hex digest of UTF-8 `JSON.stringify([environmentId, threadId])`, then `.json` or `.html`. A batch commits once or leaves history intact. The reader regenerates on each write or view. Retry a busy writer when it finishes. After a crash confirm no writer remains before removing only the empty matching `.json.lock` directory. A projection failure after commit is safe to retry. At 10,000 entries or 1 MiB, stop and report the limit. Never truncate.

For an authorized T3 panel in a trusted, private Git checkout only, run from its root and add `--mirror` on each call. This also writes the JSON to the same relative name under `.thread-record/` there, with a local ignore file. Anyone with workspace read access might read it. Never force-add it. A view with the flag recovers a missing mirror. Without the flag any prior mirror stays at its last revision.

The authenticated client may read that path with projects.readFile on turn changes and reconnect. Verify both IDs, schema, fields and link safety before display. Ignore older revisions. Treat absent, invalid or truncated reads as partial. Show the save time separately from connection state. Join only by explicit references. Read human prompts from user messages, excluding agent senders, and derive work from the current projection. Do not subscribe from the file, contact browser MCP, infer costs from daily usage or persist host transcripts.
