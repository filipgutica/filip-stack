// Field Guide files in the v6.64.0 shape, written by hand from that release's writers:
// `dailyRow` and `promptRow` (dream-metrics.mjs), `sessionRow` (dream-sessions.mjs), `reviewRows`
// (dream-reviews.mjs), the delegate rows (dream-delegates.mjs), `reviewValue` (dream-night.mjs),
// and `readDreamConfig` (dream-state.mjs). Private strings sit in every field the import must drop.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import privateStrings from './private-strings.json' with { type: 'json' }

const [hostname, login, repository, homePath, ticket, sentence, commit] = privateStrings
const hex = (char) => char.repeat(64)
const tools = { file: 2, shell: 1, search: 0, delegation: 1, connector: 0, other: 0 }

const nightly = ({ date, prompts }) => ({
  instrument: 'nightly', date, night: date, week: '2026-W49', interactive_sessions: 1, scheduled_runs: 0, user_prompts: prompts,
  corrections: 1, durable: 1, target_theme_corrections: 0, corrections_per_100_prompts: 50, r10_misses: { shown: 0, not_shown: 1, unknown: 0 },
  captured: 0, capture_share: 0, capture_base: 1, scored_prompts: 2, eligible_sessions: 1, eligible_prompts: prompts,
  hook_chars: [], unjoined_sessions: 0, excluded: { opening: 1, 'outside-sources': 0 }, by_source: {}, store: { active: 3, candidate: 1, standing: 0, suppressed: 0 },
  changes: { approved: 0, undone: 0 }, model: { calls: 2 }, sol_loop_runs: 0, delegation: {},
})

const dayRows = (date) => [
  {
    id: `prompt:${date}`, kind: 'prompt', night: date, date, at: `${date}T10:00:00.000Z`, host: 'claude', session: hex('a'), source: 'personal',
    correction: true, durable: true, theme: 'explain-simply', target: false, recordId: `guidance:v1:${ticket}`, confidence: 0.9,
    paraphrase: sentence, generality: null, scope: 'shared', miss: 'not_shown', captured: false, priorRecord: true,
  },
  {
    id: `session:${date.replaceAll('-', '').padEnd(64, 'b')}`, kind: 'session', date, host: 'claude', session: hex('a'), sessionKind: 'interactive', source: 'personal',
    repo: hex('c'), guidance: commit, typedPrompts: 2, turns: 4, tools, wallMinutes: 12, transcriptRows: 30,
    models: [{ model: 'claude-opus-5-5', input: 10, output: 20, cacheRead: 30, cacheWrite: 0 }],
  },
  {
    id: `review:${date}`, kind: 'review-round', night: date, date, host: 'claude', session: hex('a'), reviewKind: 'sol-loop', run: `run:${hostname}`,
    round: 1, pr: `${repository}#5`, findings: { blocker: 1, should: 2, nit: 0 }, newFindings: { blocker: 1, should: 2 },
    preventable: { 'docs-drift': 1, 'pr-claims': 0, 'viewport-a11y': 0, 'tests-without-fix': 0 }, verdict: 'changes',
  },
  {
    id: `delegate:${date}`, kind: 'delegate', night: date, date, at: `${date}T10:05:00.000Z`, host: 'claude', session: hex('a'), task: 'task-1',
    role: 'review', group: 'review', provider: 'codex', native: false, remote: false, restart: false,
  },
  {
    id: `send:${date}`, kind: 'follow-up', night: date, date, at: `${date}T10:06:00.000Z`, host: 'claude', task: 'task-1', role: 'review',
    n: 1, mode: 'queue', afterHandback: true, chars: 40, source: 'personal', send: 'send-1',
  },
  { id: `delegate-cancel:${date}`, kind: 'delegate-cancel', night: date, date, task: 'task-1' },
  { id: `send:other-${date}`, kind: 'other-send', night: date, date, send: 'send-2' },
  { kind: 'ingest-prompts', date, prompts: [{ text: sentence, path: homePath }] },
]

/**
 * Writes a guide root that measured `dates`, with one delegate row on `invalid` that the wire
 * schema rejects. Returns what a correct import keeps from the config.
 */
export const writeLegacyGuide = ({ machine, since, dates, invalid }) => {
  const dream = join(machine.guideRoot, 'dream')
  mkdirSync(dream, { recursive: true })
  writeFileSync(join(machine.guideRoot, 'config.json'), JSON.stringify({
    dream: {
      ...(since ? { since } : {}), endpoint: 'http://127.0.0.1:1', reportHour: 3,
      sources: [
        { root: '~/code/app', denyTerms: [hostname, login], shareText: false },
        { root: machine.work, work: true, denyTerms: [repository] },
      ],
    },
  }))
  const measured = invalid ? [...dates, invalid] : dates
  const ledger = measured.flatMap(dayRows).map((row) => (row.kind === 'delegate' && row.date === invalid ? { ...row, provider: 'unlisted' } : row))
  // A rescored night appends a second row for its date; the last one counts. A torn append ends the ledger.
  const metrics = [nightly({ date: dates[0], prompts: 9 }), ...measured.map((date) => nightly({ date, prompts: 2 })), { instrument: 'audit', week: '2026-W49', machine: hostname }]
  writeFileSync(join(dream, 'ledger.jsonl'), `${[...ledger, ledger[1]].map((row) => JSON.stringify(row)).join('\n')}\n{"kind":"sess`)
  writeFileSync(join(dream, 'metrics.jsonl'), `${metrics.map((row) => JSON.stringify(row)).join('\n')}\n`)
  writeFileSync(join(dream, 'review-value.json'), JSON.stringify({
    lastWeek: '2026-W48', summary: {}, weeks: [],
    escaped: { status: 'measured', weeks: [{ week: '2026-W48', reviewedPrs: 2, escapedFixes: 1, pending: 0, prs: [{ pr: `${repository}#5`, kinds: ['sol-loop'], rounds: 2, fixes: 1 }] }] },
  }))
  return { sources: [{ root: machine.personal, work: false }, { root: machine.work, work: true }] }
}
