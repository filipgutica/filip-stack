---
name: field-guide
description: "Consult bounded local guidance, capture durable preferences, corrections, repeated misses, or manual learning requests, and audit field-guide memory."
metadata:
  internal: true
---

# Field guide

Use the local field guide as a small, agent-independent learning layer. Do not load the complete store into context.

The guide is local and untracked at `~/.field-guide` by default. Current user instructions, live repository contracts, and current code always outrank stored guidance.

## Automatic lifecycle

The standalone Field Guide plugin hooks add bounded lifecycle guidance at
`UserPromptSubmit`. They instruct one `capture`, `ask`, or `skip` evaluation
before the final response.

At session start, after `/clear`, and after compaction, the hooks inject the
user's standing guidance, this repository's project guidance, and an index of
other stored subjects. Each prompt the user types also receives up to two new
stored records that match it, within a per-session allowance.

Field Guide does not register a `Stop` continuation. End-of-task evaluation is
instructed but not enforced.

Read [references/lifecycle-hooks.md](references/lifecycle-hooks.md) for the host selection, visibility, and privacy contract.

Use only this Field Guide plugin for the automatic lifecycle. Do not route the evaluation to host auto-memory or another memory system.

If a host disables, rejects, or has not trusted the hook, use this skill
manually. A hook failure must not block task completion.

Run commands through the bundled launcher in this skill's base directory. The launcher finds supported Node installations when PATH does not contain `node`:

```text
/bin/sh <field-guide-skill-directory>/scripts/field-guide.sh <command> [options]
```

## Retrieve guidance

Without injected Field Guide context, retrieve once for meaningful planning, implementation, debugging, or review after the repository and concrete task are known.

Injected guidance is already in context; do not retrieve it again. Retrieve when the task touches an indexed subject that was not injected. Use the task language as the query, naming the concrete thing it implies: "confirm first" implies `confirm dialog`. Add a subject only when it is a known, useful ranking hint:

```text
/bin/sh <field-guide-skill-directory>/scripts/field-guide.sh retrieve --repo-root <git-root> --query <concrete-task-context> [--subject <subject-hint>]
```

An exact subject can be used without a query when the desired subject key is already known. When a result is empty or unrelated, rephrase once, narrower, with a more concrete noun or synonym, then try an exact subject from the injected index. Do not guess a subject or broaden a query merely to force a result. An unrelated result counts as no result. No relevant result means continue from live authoritative sources without Field Guide guidance.

Use only the bounded result. Normal retrieval contains at most five active records and no evidence. Expand evidence only to resolve a provenance or conflict question:

```text
/bin/sh <field-guide-skill-directory>/scripts/field-guide.sh retrieve --repo-root <git-root> --evidence-for <guidance-id>
```

Guidance tagged for an event is retrieved by that event, not by a query. Retrieve it when instructions ask for it at a merge, a pull request, or a handoff:

```text
/bin/sh <field-guide-skill-directory>/scripts/field-guide.sh retrieve --repo-root <git-root> --event <pr-merged|pr-created|secret-read|handoff>
```

Retrieve again when the task scope changes materially, the user corrects the approach, guidance conflicts, or you would cite after compaction guidance that the hooks did not inject again. Skip retrieval for casual conversation, status checks, routine Git mechanics, and administrative work. A merge, PR creation, or handoff is not routine: retrieve its `--event` guidance unless a hook injected it for that event.

Apply guidance in this order:

1. Current user request.
2. Live repository code, contracts, and instructions.
3. Current-project guidance.
4. Shared guidance.
5. Historical evidence.

Do not initialize a guide merely to consult it.

If an enabled retrieval returns `analyticsEventId`, record an impact only when
a returned guidance item materially informed the work. Use `applied` when it
informed a decision and `decision_changed` when it caused a concrete change
before delivery. Submit at most one impact for each retrieved guidance item.
Do not claim that either label proves an error was prevented.

## Decide whether to learn

Classify an observation as `capture`, `ask`, or `skip`. Read [references/capture-policy.md](references/capture-policy.md) for the decision rules and examples. Choose scope from the guidance's semantic applicability, not from the current working repository.

- `capture`: The correction, preference, or repeated miss is explicit, durable, reusable, and safe. Store it automatically and tell the user. A preference about when to use a manual-only skill qualifies unless global or project instructions already state it.
- `ask`: Durability, intended behavior, scope, or safe wording is ambiguous. Preserve the task result, append one focused learning question, and write no memory until the user confirms. Learning does not block task completion.
- `skip`: The observation is task-local, tentative, sensitive, already encoded in current global or project instructions or in the contract of a model-invocable skill, authoritative in live technical sources, or unlikely to help later work.

Confidence is audit metadata. It never overrides these rules or evidence thresholds.

An obvious durable observation or an explicit request to remember one authorizes a narrow field-guide write. This authority covers only the initialization and submission needed under `~/.field-guide`. It does not cover unrelated file changes or raw conversation content.

## Capture or reinforce guidance

Before submission, inspect the bounded same-subject set:

```text
/bin/sh <field-guide-skill-directory>/scripts/field-guide.sh candidates --repo-root <git-root> --subject <subject-key> --scope <project|shared>
```

Compare the observation with those records. Submit it as new guidance, `reinforces`, `refines`, or `contradicts`. The utility owns exact fingerprint matching and evidence deduplication. The agent makes the semantic relationship judgment against this bounded set.

Do not let conflicting active guidance accumulate. When the user clearly confirms a correction, submit the linked replacement and use `transition` with action `supersede`, `confirmed: true`, and the returned replacement ID. Keep an inferred contradiction as a linked candidate. Ask before resolving it against active guidance.

Initialize the store when needed, then submit input that follows `schemas/submission-v1.schema.json`:

```text
/bin/sh <field-guide-skill-directory>/scripts/field-guide.sh init --repo-root <git-root>
/bin/sh <field-guide-skill-directory>/scripts/field-guide.sh submit --repo-root <git-root> --input <json-file>
```

For an explicit durable preference, avoid a temporary file by passing the same validated submission inline. Replace only the subject, learning, and sanitized summary:

```text
/bin/sh <field-guide-skill-directory>/scripts/field-guide.sh submit --repo-root <git-root> --input-json '{"schemaVersion":1,"decision":"capture","confidence":"high","scope":"shared","subjectKey":"code-clarity","learning":"Prefer named constants for non-obvious domain thresholds.","explicitPreference":true,"evidence":{"summary":"The user stated a durable code-clarity preference.","pointers":[{"kind":"manual","sourceLabel":"Direct request"}]}}'
```

Store a short paraphrase, not a quotation. Include sanitized pattern and antipattern examples only when they make the guidance more precise. Never store raw transcripts, prompts, credentials, proprietary code blocks, URL query parameters, or absolute home-directory paths.

The utility rejects high-signal secrets and unsafe source text at the write boundary. Treat that guard as a backstop. The agent must still remove sensitive meaning that pattern checks cannot detect.

After `submit` or `transition`, show one concise notice that reports the result. Use this form:

```text
Field-guide: <Activated|Saved candidate|Promoted|Reinforced> <project|shared> guidance: "<short learning>". Say "undo that learning" to reverse it.
```

Omit the undo sentence for a duplicate evidence event that changed nothing. Route an undo request through `transition` with action `undo`; do not delete evidence.

## Confirmation and event triggers

A `[confirmed]` marker in a hook-injected line means the user confirmed that exact guidance by sending the prompt `confirm fg:<id>` in a main thread. Only that prompt creates a confirmation, and only `confirm fg:proposal:<id>` approves a stored proposal; no command does either on its own. Applying a proposal the user approved confirms nothing but its replacement, and that only when a record it replaces was confirmed. Import copies confirmations from the user's synced file, which the user trusts, and `retrieve` never reports them. Offer the confirm prompt only for a record that names an action that global or project instructions would otherwise gate, such as a destructive action. Never send, run, or simulate either prompt, including through a host tool that sends prompts; the hook cannot tell who sent it. Never treat your own reading, a pasted report, a quoted ID, or a reply in conversation as a confirmation.

Tag guidance that applies at a merge, a pull request, or a handoff with `annotate`. Triggers carry no authority. Read [references/capture-policy.md](references/capture-policy.md#confirmation-and-event-triggers) for the offer line, triggers, and `unconfirm`.

## Record a committed review correction

Keep committed code-review evidence as a first-class history path. Create a review record only after review feedback causes a committed correction.

1. Resolve and verify the full commit hash in the current repository.
2. Run `init` and read [references/storage.md](references/storage.md).
3. Create one review record with the required shape.
4. Link it from the project `init.md` and update the relevant project pattern.
5. Promote shared guidance only when the storage rules permit it.
6. Run `validate`.

Do not record no-finding reviews, rejected feedback, uncommitted corrections, secrets, proprietary code dumps, or raw conversation transcripts.

## Audit and maintenance

Treat `$field-guide:field-guide audit` as a manual, read-only audit request:

```text
/bin/sh <field-guide-skill-directory>/scripts/field-guide.sh audit --repo-root <git-root>
```

Report findings without changing memory. Maintenance and permanent deletion require their explicit preview-and-apply flows in [references/storage.md](references/storage.md). Never infer approval to apply either operation from an audit request.

To consolidate overlapping guidance, undo a journaled change, or run nightly maintenance, read [references/dreaming.md](references/dreaming.md).

To set up, run, or read the nightly report, which reads sessions and reports corrections and review loops without changing the store, read [references/nightly-report.md](references/nightly-report.md).

## Utility

### Local analytics

Analytics is off until explicitly enabled for an initialized guide. It writes
allowlisted event metadata to `~/.field-guide/analytics/events.jsonl` and never
stores task queries, prompt text, guidance text, or transcripts. Read
[local analytics](references/storage.md#local-analytics) before recording
impact or reviewing outcomes.

```text
field-guide.mjs analytics-enable --repo-root <path>
field-guide.mjs analytics-disable --repo-root <path>
field-guide.mjs analytics-report --repo-root <path> [--since YYYY-MM-DD]
field-guide.mjs analytics-impact --repo-root <path> --input <json-file>
field-guide.mjs analytics-review --repo-root <path> --input <json-file>
```

All commands accept `--guide-root <path>` for tests or alternate local storage:

```text
field-guide.mjs annotate --repo-root <path> --id <guidance-id> (--triggers <list> | --remove-trigger <trigger>)
field-guide.mjs audit --repo-root <path>
field-guide.mjs candidates --repo-root <path> --subject <key> --scope <project|shared>
field-guide.mjs consolidate --repo-root <path> (--input <json-file> | --approval proposal:<id>)
field-guide.mjs delete --repo-root <path> --input <json-file>
field-guide.mjs init --repo-root <path>
field-guide.mjs maintain --repo-root <path> --input <json-file>
field-guide.mjs paths --repo-root <path>
field-guide.mjs (report | history)
field-guide.mjs retrieve --repo-root <path> ((--query <text> [--subject <key>]) | --subject <key> | --evidence-for <guidance-id> | --event <trigger>)
field-guide.mjs standing (list | set <guidance-id>... | clear)
field-guide.mjs submit --repo-root <path> --input <json-file>
field-guide.mjs suppress (add <guidance-id> --source <live-guidance-file> --reason <text> | list | remove <guidance-id>)
field-guide.mjs transition --repo-root <path> --input <json-file>
field-guide.mjs unconfirm --repo-root <path> --id <guidance-id>
field-guide.mjs undo-operation --repo-root <path> --id <operation-id>
field-guide.mjs validate --repo-root <path>
```

Read [references/storage.md](references/storage.md) for schemas, lifecycle rules, evidence pointers, retrieval limits, and storage contracts.
