// Unit tests for the nightly job's pure parts: eligibility, scrubbing, the model reply check,
// review metrics, queue rules, and the audit import.
import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtempSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { eligibility, pathWords, scopeFor, sessionKind, toolKind, typedPrompts, userSource } from '../../plugins/field-guide/skills/field-guide/scripts/dream-reader.mjs'
import { namesWorkContext, scrubField } from '../../plugins/field-guide/skills/field-guide/scripts/dream-text.mjs'
import { batchBody, caps, nightSpend, packBatches, parseClassification, payloadItem } from '../../plugins/field-guide/skills/field-guide/scripts/dream-model.mjs'
import { escapedBugs, findingYield, findingsIn, preventableTheme, reviewKindOf, reviewRows, reviewSummary } from '../../plugins/field-guide/skills/field-guide/scripts/dream-reviews.mjs'
import { auditRows, dailyRow, missAndCapture, nextQueue, proposalScope } from '../../plugins/field-guide/skills/field-guide/scripts/dream-metrics.mjs'
import { dateBefore, isoWeek } from '../../plugins/field-guide/skills/field-guide/scripts/dream-state.mjs'
import { renderDashboard } from '../../plugins/field-guide/skills/field-guide/scripts/dream-dashboard.mjs'

const root = join(homedir(), 'code')
const work = join(homedir(), 'work')
const sources = [{ root, work: false, denyTerms: [] }, { root: work, work: true, denyTerms: ['Globex'] }]
const at = '2026-12-02T10:00:00.000Z'
const session = ({ cwd = join(root, 'app'), events = [], subagent = false } = {}) => ({ host: 'claude', id: 's1', cwds: [cwd], events, subagent })
const typed = (text) => ({ kind: 'user', id: `u-${text.length}`, at, text })
const tool = (name, input = {}) => ({ kind: 'tool', id: `t-${name}`, at, name, input })
const decide = (events, cwd) => {
  const value = session({ cwd, events: [typed('Fix the bug'), ...events] })
  return eligibility({ session: value, kind: sessionKind(value), sources })
}

test('eligibility rule 1: the working directory must be inside an opted-in source', () => {
  assert.equal(decide([], join(root, 'app')).eligible, true)
  assert.equal(decide([], join(homedir(), 'elsewhere')).reason, 'outside-sources')
})

test('rule 2 works per event: a read outside the roots withholds the excerpt after it; writes and text that reads nothing do not', () => {
  const cwd = join(root, 'app')
  const scope = scopeFor({ sources, source: sources[0] })
  const excerpts = (calls) => {
    const events = [typed('Start'), ...calls.flatMap((input, index) => [
      { ...tool(input.name, input.input), cwd }, { kind: 'assistant', id: `a${index}`, at, text: `After ${index}`, cwd }, { ...typed(`no, ${index}`), id: `u${index}`, cwd },
    ])]
    return typedPrompts({ ...session({ events }), cwds: [cwd] }, scope).slice(1).map(({ before }) => before !== null)
  }
  const reads = [
    { name: 'Read', input: { file_path: join(homedir(), '.field-guide', 'memory.md') } },
    { name: 'Read', input: { file_path: '../../secrets.txt' } },
    { name: 'Grep', input: { pattern: 'x', path: join(homedir(), '.claude') } },
    { name: 'Bash', input: { command: 'cat $TMPDIR/notes.txt' } },
    { name: 'Bash', input: { command: 'cd /tmp && cat notes.txt' } },
    { name: 'Read', input: { file_path: join(work, 'svc', 'a.js') } },
  ]
  assert.deepEqual(excerpts(reads), reads.map(() => false), 'each read outside the roots withholds the next excerpt')
  const kept = [
    { name: 'Read', input: { file_path: join(root, 'app', 'a.js') } },
    { name: 'Write', input: { file_path: '/tmp/fg-scratch/out.txt', content: 'x' } },
    { name: 'Bash', input: { command: 'mkdir -p /tmp/fg-scratch && echo done > /tmp/fg-scratch/log' } },
    { name: 'Bash', input: { command: 'ls src > /dev/null && /usr/bin/env node -v' } },
    { name: 'Bash', input: { command: 'node build.js > /tmp/fg-scratch/build.log 2>&1' } },
    { name: 'Bash', input: { command: `echo "see ${join(homedir(), 'private', 'notes.md')}"` } },
  ]
  assert.deepEqual(excerpts(kept), kept.map(() => true), 'writes and text that reads nothing keep the excerpt')
  // Rule 2 no longer excludes a whole session.
  assert.equal(decide([tool('Read', { file_path: join(homedir(), '.ssh', 'config') })]).eligible, true)
})

test('tool kinds: no tool kind excludes a session; connector, web, and unknown tools only withhold the excerpt after them', () => {
  for (const name of ['mcp__claude_ai_Slack__slack_read_channel', 'mcp__atlassian-2__getJiraIssue', 'mcp__claude_ai_Google_Drive__read_file_content', 'mcp__github__get_issue', 'mcp__other__tool', 'WebFetch']) {
    assert.equal(toolKind(name), 'connector', name)
  }
  for (const name of ['mcp__t3-code__delegate_task', 'mcp__t3-code__t3_thread_read', 'mcp__t3-code__pull_request_read', 'mcp__t3-code__ci_logs']) assert.equal(toolKind(name), 'local', name)
  assert.equal(decide([tool('mcp__t3-code__t3_thread_read'), tool('mcp__t3-code__pull_request_merge', { number: 3 })]).eligible, true)
  for (const name of ['WebSearch', 'web_search', 'mcp__claude_ai_Slack__slack_read_channel', 'Artifact', 'ArtifactData', 'mcp__other__tool', 'SomeNewTool']) {
    assert.equal(decide([tool(name, { query: 'x' })]).eligible, true, name)
  }
  // An unknown tool that names a path outside the roots is still eligible; its excerpt is withheld.
  assert.equal(decide([tool('SomeNewTool', { file_path: join(homedir(), 'elsewhere', 'x') })]).eligible, true)
})

test('eligibility rule 3: only an interactive main thread is eligible', () => {
  const kindOf = (text, extra = {}) => sessionKind({ ...session({ events: [typed(text)] }), ...extra })
  assert.equal(kindOf('Fix the login bug'), 'interactive')
  assert.equal(kindOf('[T3 Code: scheduled task "x" sent this prompt, not the user typing in this chat.]\nrun'), 'scheduled')
  assert.equal(kindOf('[T3 Code: the agent in T3 thread "a" sent this message, not the user.]\nFix the flaky test in the login suite'), 'agent-launched')
  assert.equal(kindOf('Act as the implementation sub-agent for this task.'), 'delegate')
  assert.equal(kindOf('[T3 Code: the agent in T3 thread "a" sent this message, not the user.]\n\nAct as the reviewer.'), 'delegate')
  assert.equal(kindOf('Fix it', { subagent: true }), 'subagent')
  assert.equal(decide([], undefined).eligible, true)
  const delegate = session({ events: [typed('Role: Reviewer. Review the diff.')] })
  assert.equal(eligibility({ session: delegate, kind: sessionKind(delegate), sources }).reason, 'delegate')
})

test('typed prompts drop system reminders, skip host text, and mark long and pasted turns', () => {
  const events = [
    { kind: 'assistant', id: 'a1', at, text: 'Earlier answer' },
    typed('Add tests<system-reminder>host guidance text</system-reminder>'),
    typed('<task-notification>\n<task-id>x</task-id>'),
    typed('x'.repeat(1501)),
    typed('Look at this [Pasted text #1]'),
  ]
  const prompts = typedPrompts(session({ events }))
  assert.deepEqual(prompts.map(({ text, dropped }) => [text.slice(0, 9), dropped]), [['Add tests', null], ['xxxxxxxxx', 'long'], ['Look at t', 'pasted']])
  assert.equal(prompts[0].before, 'Earlier answer')
  assert.equal(userSource('<system-reminder>only</system-reminder>'), 'host')
})

test('before is left out when the turn that wrote it read outside text, and kept otherwise', () => {
  const result = (name) => [tool(name), { kind: 'result', id: `r-${name}`, at, text: 'OUTSIDE thread text' }]
  const assistant = (text) => ({ kind: 'assistant', id: `a-${text}`, at, text })
  const events = [
    typed('Start'), ...result('mcp__t3-code__t3_thread_read'), assistant('The other thread said OUTSIDE'), typed('no, after a thread read'),
    ...result('Bash'), assistant('Tests pass'), typed('no, after a local tool'),
    ...result('mcp__t3-code__t3_thread_send'), assistant('Sent; it answered OUTSIDE'), typed('no, after a thread send'),
    ...result('mcp__t3-code__pull_request_merge'), assistant('Merged'), typed('no, after a merge'),
    ...result('Agent'), assistant('The subagent found OUTSIDE'), typed('no, after a subagent'),
    { kind: 'user', id: 'n1', at, text: '<task-notification>\nOUTSIDE delegate result' }, assistant('The delegate says OUTSIDE'), typed('no, after a hand-back'),
    ...['mcp__claude_ai_Slack__slack_read_channel', 'WebSearch', 'Artifact', 'mcp__other__tool', 'SomeNewTool']
      .flatMap((name) => [...result(name), assistant(`After ${name} OUTSIDE`), typed(`no, after ${name}`)]),
  ]
  const items = typedPrompts(session({ events })).map((prompt) => payloadItem({ prompt, guideRoot: '/tmp/guide', denyTerms: [] }))
  assert.deepEqual(items.map((item) => ('before' in item ? item.before : null)), ['', null, 'Tests pass', null, 'Merged', null, null, null, null, null, null, null])
})

test('pathWords finds absolute, home, variable, and climbing paths only', () => {
  assert.deepEqual(pathWords('cat /etc/hosts ~/x $HOME/y ${TMPDIR}/z ../up src/ok https://example.test/a --file=/abs'), ['/etc/hosts', '~/x', '$HOME/y', '${TMPDIR}/z', '../up', '/abs'])
})

test('a field is scrubbed whole before its cut, so a code block that crosses the cut never leaks', () => {
  const before = `${'a'.repeat(200)}\n\`\`\`\n${'PRIVATE-CODE '.repeat(30)}\n\`\`\`\n${'b'.repeat(150)}`
  const item = payloadItem({ prompt: { eventId: 'ev:1', text: 'no, simpler', before }, guideRoot: '/tmp/guide', denyTerms: [] })
  assert.ok(!item.before.includes('PRIVATE-CODE'))
  assert.ok(item.before.length <= 300)
  // Cut first, then scrub, would keep the block's tail: the end of the text is inside the block.
  assert.ok(before.slice(-300).includes('PRIVATE-CODE') || before.slice(-300).includes('```'))
})

test('every field loses emails, URLs, UUIDs, IPs, long numbers, and deny terms before any cut', () => {
  const text = 'Ask ana@globex.example about https://jira.example/T-1 for 123e4567-e89b-12d3-a456-426614174000 on 10.0.0.12 order 12345678 at Globex'
  const scrubbed = scrubField({ text, guideRoot: '/tmp/guide', denyTerms: ['Globex'] })
  for (const secret of ['ana@globex.example', 'https://jira.example', '123e4567', '10.0.0.12', '12345678', 'Globex']) assert.ok(!scrubbed.includes(secret), secret)
  assert.equal(scrubField({ text: 'order 12345678', guideRoot: '/tmp/guide', denyTerms: [] }), 'order [number]')
  assert.equal(scrubField({ text: `see ${join(homedir(), 'a')}`, guideRoot: '/tmp/guide', denyTerms: [] }), 'see ~/a')
})

test('a work proposal stays project-scoped unless it is general and names nothing of the work context', () => {
  const source = { work: true, denyTerms: ['Globex'] }
  assert.equal(proposalScope({ source: { work: false, denyTerms: [] }, generality: null, paraphrase: 'x' }), 'shared')
  assert.equal(proposalScope({ source, generality: 'general', paraphrase: 'Keep PR descriptions short.' }), 'shared')
  assert.equal(proposalScope({ source, generality: 'repo-specific', paraphrase: 'Keep PR descriptions short.' }), 'project')
  for (const paraphrase of ['Name the globex owner.', 'Link ABC-123 in the PR.', 'See https://x.example/a.', 'Ask a@b.example first.']) {
    assert.equal(proposalScope({ source, generality: 'general', paraphrase }), 'project', paraphrase)
  }
  assert.equal(namesWorkContext({ text: 'plain words', denyTerms: [] }), false)
  assert.equal(namesWorkContext({ text: 'Ask the [term] team', denyTerms: [] }), true)
})

test('batches keep every body under the byte cap and at most 40 items', () => {
  const items = Array.from({ length: 300 }, (_, index) => ({ id: `ev:${index}`, prompt: 'p'.repeat(1400), before: 'b'.repeat(300) }))
  const { batches } = packBatches({ model: 'm', records: [], themes: [], items })
  assert.ok(batches.length > 1)
  for (const list of batches) {
    assert.ok(list.length <= caps.itemsPerBatch)
    assert.ok(Buffer.byteLength(batchBody({ model: 'm', records: [], themes: [], items: list })) <= caps.bodyBytes)
  }
  const body = JSON.parse(batchBody({ model: 'm', records: [], themes: [], items: batches[0] }))
  assert.equal(body.max_tokens, caps.maxTokens)
  for (const key of ['tools', 'tool_choice', 'functions']) assert.ok(!(key in body), key)
})

test('the model reply is schema-checked: unknown IDs and duplicates are dropped and unknown records become null', () => {
  const content = '```json\n' + JSON.stringify({
    items: [
      { id: 'ev:1', correction: true, durable: true, theme: 'docs', recordId: 'r9', confidence: 'high', paraphrase: 'x'.repeat(400) },
      { id: 'ev:1', correction: false, durable: false, theme: null, recordId: null, confidence: 'low', paraphrase: '' },
      { id: 'ev:other', correction: true, durable: true, theme: 'docs', recordId: null, confidence: 'high', paraphrase: 'y' },
      { id: 'ev:2', correction: 'yes' },
    ],
  }) + '\n```'
  const parsed = parseClassification({ content, itemIds: ['ev:1', 'ev:2'], recordIds: new Set(['r1']) })
  assert.equal(parsed.length, 1)
  assert.equal(parsed[0].recordId, null)
  assert.equal(parsed[0].paraphrase.length, 160)
  assert.equal(parseClassification({ content: 'not json', itemIds: [], recordIds: new Set() }), null)
})

const brief = ({ text, model = 'gpt-6.2-sol', id, title = text.split('\n')[0], role = 'review' }) => ({ kind: 'tool', id, at, name: 'mcp__t3-code__delegate_task', input: { title, role, task: text, target: { model } }, toolUseId: id })
const handback = (text) => ({ kind: 'user', id: `h-${text.length}`, at, text: `<task-notification>\n${text}` })

test('review rounds group into runs, and yield counts only new blocker and should findings per round', () => {
  const events = [
    brief({ id: 'b1', text: 'sol-loop review of example/app#12 round 1' }),
    handback('B1 [blocker] README still says the old flag; docs stale\nS1 [should] add a test\nN1 [nit] rename'),
    brief({ id: 'b2', text: 'sol-loop review of example/app#12 round 2' }),
    handback('B1 [blocker] README still says the old flag; docs stale\nS2 [should] the PR description claims a check that did not run\nS1 [should] add a test - fixed'),
    brief({ id: 'b3', text: 'sol-loop review of example/app#12 round 3' }),
    handback('VERDICT: APPROVE'),
    brief({ id: 'c1', text: 'council on the storage design', model: 'claude-opus-5-5' }),
  ]
  const rows = reviewRows({ session: { host: 'claude', id: 's1', hash: 'h', events }, night: '2026-12-03' })
  assert.deepEqual(rows.map(({ reviewKind, round }) => [reviewKind, round]), [['sol-loop', 1], ['sol-loop', 2], ['sol-loop', 3], ['council', 1]])
  assert.deepEqual(rows.map(({ newFindings }) => newFindings.blocker + newFindings.should), [2, 1, 0, 0])
  assert.equal(rows[0].pr, 'example/app#12')
  const solRows = rows.filter(({ reviewKind }) => reviewKind === 'sol-loop')
  const yieldValue = findingYield(solRows)
  assert.deepEqual([yieldValue.rounds['1'].perRound, yieldValue.rounds['2'].perRound, yieldValue.rounds['3+'].perRound], [2, 1, 0])
  assert.equal(yieldValue.round1PreventableShare, 0.5)
  const summary = reviewSummary(rows)
  assert.equal(summary.sol_loop_runs, 1)
  assert.equal(summary.council_runs, 1)
  assert.equal(summary.share_hit_budget, 0)
  assert.equal(summary.prs_reviewed, 1)
})

// Run IDs of the rows of several sessions, each given as [session id, events].
const runsOf = (sessions) => sessions.flatMap(([id, events]) => reviewRows({ session: { host: 'claude', id, hash: id, events }, night: '2026-12-03' }))
  .map(({ run, round, reviewKind }) => ({ run, round, reviewKind }))

test('sol-loop rounds with an explicit marker join one run by repo and branch, across sessions', () => {
  const rows = runsOf([
    ['s1', [brief({ id: 'm1', title: 'Review the export', text: 'Round 1 of a sol-loop. Review branch `feat/export` in workspace/app.' })]],
    ['s2', [brief({ id: 'm2', title: 'Recheck', text: 'Round 2/3. Recheck branch feat/export in workspace/app.' }),
      brief({ id: 'm3', title: 'Other', text: 'Round 1 of a sol-loop. Review branch `feat/other` in workspace/app.' })]],
  ])
  assert.deepEqual(rows.map(({ round }) => round), [1, 2, 1])
  assert.equal(rows[0].run, rows[1].run, 'the same repo and branch join across sessions')
  assert.notEqual(rows[2].run, rows[0].run, 'another branch is another run')
})

test('sol-loop rounds without a marker join by pull request, then by repo and branch within a session', () => {
  // A workstream code such as R2.1 is neither a round nor dropped from the title.
  const codes = runsOf([['s1', [
    brief({ id: 'w1', title: 'R2.1 Sol review', text: 'sol-loop review of the R2.1 change' }),
    brief({ id: 'w2', title: 'R2.2 Sol review', text: 'sol-loop review of the R2.2 change' }),
  ]]])
  assert.deepEqual(codes.map(({ round }) => round), [1, 1])
  assert.notEqual(codes[0].run, codes[1].run)
  // A bare #n with a guessed repository joins only within its session.
  const bare = runsOf([['s1', [brief({ id: 'n1', title: 'apps PR #20 round 1', text: 'Review PR #20 in workspace/app.' })]],
    ['s2', [brief({ id: 'n2', title: 'apps PR #20 round 2', text: 'Review PR #20 in workspace/app.' })]]])
  assert.notEqual(bare[0].run, bare[1].run)
  const byPr = runsOf([['s1', [
    brief({ id: 'p1', title: 'Sol review: rectangular buttons', text: 'Review example/app#54, round 1.' }),
    brief({ id: 'p2', title: 'Sol review r2: PR #54 buttons', text: 'Recheck PR #54 in workspace/app, round 2.' }),
  ]]])
  assert.deepEqual(byPr.map(({ round }) => round), [1, 2])
  assert.equal(byPr[0].run, byPr[1].run, 'owner/repo#54 and #54 in workspace/app are one pull request')
  const byBranch = runsOf([
    ['s1', [brief({ id: 'r1', title: 'Critic r1: spec', text: 'Review round 1 on branch feat/spec in workspace/app.' }),
      brief({ id: 'r2', title: 'Critique the revised spec r2', text: 'Review round 2 on branch feat/spec in workspace/app.' })]],
    ['s2', [brief({ id: 'r3', title: 'Critic r3: spec', text: 'Review round 3 on branch feat/spec in workspace/app.' })]],
  ])
  assert.deepEqual(byBranch.map(({ round }) => round), [1, 2, 3])
  assert.equal(byBranch[0].run, byBranch[1].run, 'repo and branch join different titles in one session')
  assert.notEqual(byBranch[2].run, byBranch[0].run, 'repo and branch alone never join across sessions')
})

test('a review round needs a review role, and a round 1 after a later round starts a new run', () => {
  const rows = runsOf([['s1', [
    brief({ id: 'f0', text: 'sol-loop review of example/app#7 round 1' }),
    brief({ id: 'f1', role: 'implementation', text: 'Fix the sol-loop round 1 findings on example/app#7' }),
    brief({ id: 'f2', text: 'sol-loop review of example/app#7 round 2' }),
    brief({ id: 'f3', text: 'sol-loop review of example/app#7 round 1' }),
  ]]])
  assert.deepEqual(rows.map(({ round }) => round), [1, 2, 1])
  assert.equal(rows[0].run, rows[1].run)
  assert.notEqual(rows[2].run, rows[0].run)
})

test('a round reads its number and PR from the title first, joins its loop by any shared key, and skips arbiters', () => {
  const rows = runsOf([['s1', [
    brief({ id: 'k1', title: 'devchat M2 Critic round 1 (Sol)', text: 'Review example/devchat#8 on branch feat/m2 in workspace/devchat.' }),
    // Round 2 names no PR or branch and quotes round 1, so only its title joins it to the loop.
    brief({ id: 'k2', title: 'devchat M2 Critic round 2 (Sol)', text: 'Recheck the round 1 findings.' }),
    brief({ id: 'k3', title: 'Fable arbiter devchat M2', text: 'Rule on the disputed sol-loop round 2 item for example/devchat#8.' }),
    brief({ id: 'k4', title: 'devchat M2 Critic round 3 (Sol)', text: 'Recheck example/devchat#8, round 3.' }),
    // A retry repeats its round in the same run.
    brief({ id: 'k5', title: 'devchat M2 Critic round 3 retry (Sol)', text: 'Recheck example/devchat#8, round 3.' }),
    // A title that names another pull request is another loop, even with the same stem.
    brief({ id: 'k6', title: 'devchat M2 Critic round 4 (Sol) #9', text: 'Recheck example/devchat#9 on branch feat/m2 in workspace/devchat.' }),
  ]]])
  assert.deepEqual(rows.map(({ round }) => round), [1, 2, 3, 3, 4])
  assert.equal(new Set(rows.slice(0, 4).map(({ run }) => run)).size, 1, 'rounds 1-3 and the retry are one run')
  assert.notEqual(rows[4].run, rows[0].run, 'a pull request named in the title that differs is another run')
})

test('council members of one question share a run and their round; a run id joins across sessions', () => {
  const member = (id, model, title) => brief({ id, model, title, text: `${title}\nQuestion: which board stack?` })
  const rows = runsOf([
    ['s1', [member('c1', 'gpt-6.2-sol', 'Council: board stack (Sol 6.2)'), member('c2', 'claude-opus-5-5', 'Council: board stack (Opus 5.5)'),
      member('c3', 'gpt-6.2-sol', 'Council: board stack round 2 (Sol 6.2)'), member('c4', 'gpt-6.2-sol', 'Council: export format (Sol 6.2)')]],
    ['s2', [brief({ id: 'c5', title: 'Council member', text: 'Council run storage-7, round 1.' })]],
    ['s3', [brief({ id: 'c6', title: 'Council member', text: 'Council run storage-7, round 2.' })]],
  ])
  assert.deepEqual(rows.map(({ reviewKind, round }) => [reviewKind, round]), [['council', 1], ['council', 1], ['council', 2], ['council', 1], ['council', 1], ['council', 2]])
  assert.equal(new Set(rows.slice(0, 3).map(({ run }) => run)).size, 1, 'one question, one run')
  assert.notEqual(rows[3].run, rows[0].run)
  assert.equal(rows[4].run, rows[5].run, 'a council run id joins across sessions')
})

test('finding labels, settled lines, preventable themes, and review kinds', () => {
  assert.deepEqual(findingsIn('S1 (should) fix x\n- [blocker] crash\nB2 [blocker] resolved now\nplain line').map(({ severity }) => severity), ['should', 'blocker'])
  assert.equal(preventableTheme('Focus ring missing at phone width'), 'viewport-a11y')
  assert.equal(preventableTheme('The new test would pass without the fix'), 'tests-without-fix')
  assert.equal(preventableTheme('Off-by-one in the loop'), null)
  assert.equal(reviewKindOf({ text: 'council designer brief' }), null)
  assert.equal(reviewKindOf({ text: 'Review the diff, round 2' }), 'sol-loop')
  // A single review without sol-loop or round wording is not a sol-loop run.
  assert.equal(reviewKindOf({ text: 'Review the diff' }), null)
})

test('escaped bugs count fix PRs within 7 days that touch a reviewed PR\'s files, per ISO week', () => {
  const rows = [{ pr: 'example/app#10', reviewKind: 'sol-loop' }, { pr: 'example/app#10', reviewKind: 'sol-loop' }, { pr: 'example/app#20', reviewKind: 'council' }]
  const list = [
    { number: 10, title: 'feat: add export', mergedAt: '2026-11-02T10:00:00Z', files: [{ path: 'src/export.js' }], labels: [] },
    { number: 11, title: 'fix(export): handle empty rows', mergedAt: '2026-11-04T10:00:00Z', files: [{ path: 'src/export.js' }], labels: [] },
    { number: 12, title: 'fix: unrelated', mergedAt: '2026-11-04T11:00:00Z', files: [{ path: 'src/other.js' }], labels: [] },
    { number: 13, title: 'chore: tidy', mergedAt: '2026-11-05T10:00:00Z', files: [{ path: 'src/export.js' }], labels: [{ name: 'bug' }] },
    { number: 14, title: 'fix: too late', mergedAt: '2026-11-12T10:00:00Z', files: [{ path: 'src/export.js' }], labels: [] },
    { number: 20, title: 'feat: b', mergedAt: '2026-11-03T10:00:00Z', files: [{ path: 'src/b.js' }], labels: [] },
  ]
  const result = escapedBugs({ rows, since: '2026-10-01', now: Date.parse('2026-12-01T00:00:00Z'), listMerged: () => list })
  assert.equal(result.status, 'measured')
  assert.deepEqual(result.weeks.map(({ week, reviewedPrs, escapedFixes, pending }) => [week, reviewedPrs, escapedFixes, pending]), [['2026-W45', 2, 2, 0]])
  assert.deepEqual(result.weeks[0].prs.find(({ pr }) => pr === 'example/app#10'), { pr: 'example/app#10', kinds: ['sol-loop'], rounds: 2, fixes: 2 })
  assert.equal(escapedBugs({ rows, since: '2026-10-01', listMerged: () => null }).status, 'unmeasured')
})

const record = ({ id, createdAt, scope = { kind: 'shared' }, status = 'active', subjectKey = 'docs' }) => ({ id, createdAt, updatedAt: createdAt, scope, status, subjectKey, fingerprint: `fp-${id}` })

test('a durable correction is a miss when its record predates it, and a capture when the record follows within a day', () => {
  const records = new Map([
    ['g:old', record({ id: 'g:old', createdAt: '2026-11-01T00:00:00Z' })],
    ['g:new', record({ id: 'g:new', createdAt: '2026-12-02T20:00:00Z' })],
  ])
  const hooks = new Map([['h-shown', [{ at: '2026-12-02T09:00:00Z', ids: ['g:old'] }]], ['h-plain', [{ at: '2026-12-02T09:00:00Z', ids: [] }]]])
  const row = (extra) => ({ durable: true, at, host: 'claude', ...extra })
  assert.equal(missAndCapture({ row: row({ recordId: 'g:old', session: 'h-shown' }), records, hooks }).miss, 'shown')
  assert.equal(missAndCapture({ row: row({ recordId: 'g:old', session: 'h-plain' }), records, hooks }).miss, 'not_shown')
  assert.equal(missAndCapture({ row: row({ recordId: 'g:old', session: 'h-none' }), records, hooks }).miss, 'unknown')
  assert.equal(missAndCapture({ row: row({ recordId: 'g:old', session: 'h-shown', host: 'codex' }), records, hooks }).miss, 'unknown')
  assert.equal(missAndCapture({ row: row({ recordId: 'g:new', session: 'h-plain' }), records, hooks }).captured, true)
})

const promptLedgerRow = (extra) => ({ kind: 'prompt', at: '2026-12-02T10:00:00Z', date: '2026-12-02', durable: true, correction: true, recordId: null, captured: false, confidence: 'high', source: 'personal', scope: 'shared', paraphrase: 'Explain simply.', ...extra })

test('the queue holds at most five open items, expires them after 30 days, and skips withdrawn themes', () => {
  const now = Date.parse('2026-12-03T12:00:00Z')
  const snapshot = { guidance: [record({ id: 'g:w', createdAt: '2026-11-20T00:00:00Z', status: 'withdrawn', subjectKey: 'withdrawn-theme' })], standing: [], suppressed: new Set() }
  const ledger = [...Array.from({ length: 7 }, (_, index) => promptLedgerRow({ theme: `theme-${index}` })), promptLedgerRow({ theme: 'withdrawn-theme' })]
  const old = { id: 'capture:old', kind: 'capture', createdAt: '2026-10-01T00:00:00Z' }
  const queue = nextQueue({ queue: { schemaVersion: 1, items: [old], expired: [] }, ledger, snapshot, now })
  assert.equal(queue.items.length, 5)
  assert.deepEqual(queue.expired.map(({ id }) => id), ['capture:old'])
  assert.ok(!queue.items.some(({ theme }) => theme === 'withdrawn-theme'))
  assert.deepEqual(queue.items[0].submission.evidence.pointers, [{ kind: 'manual', sourceLabel: 'Nightly report' }])
  const again = nextQueue({ queue, ledger, snapshot, now })
  assert.equal(again.added, 0)
})

test('a shared record missed while not shown in two sessions becomes a standing proposal; work misses need a general judgment', () => {
  const now = Date.parse('2026-12-03T12:00:00Z')
  const shared = record({ id: 'guidance:v1:aaaaaaaaaaaaaaaa', createdAt: '2026-11-01T00:00:00Z' })
  const snapshot = { guidance: [shared], standing: [], suppressed: new Set() }
  const miss = (extra) => promptLedgerRow({ recordId: shared.id, miss: 'not_shown', theme: 'docs', ...extra })
  const proposals = (rows) => nextQueue({ queue: { schemaVersion: 1, items: [], expired: [] }, ledger: rows, snapshot, now }).items.filter(({ kind }) => kind === 'standing')
  assert.equal(proposals([miss({ session: 'a' })]).length, 0)
  assert.equal(proposals([miss({ session: 'a' }), miss({ session: 'b' })]).length, 1)
  assert.equal(proposals([miss({ session: 'a' }), miss({ session: 'b', source: 'work', generality: 'repo-specific' })]).length, 0)
  assert.equal(proposals([miss({ session: 'a' }), miss({ session: 'b', source: 'work', generality: 'general' })]).length, 1)
})

test('audit import marks rows and turns Monday dates into ISO weeks', () => {
  const rows = auditRows({ file: { weeks: [{ week: '2026-W45', durable: 4 }, { week: '2026-10-19', durable: 3 }] }, label: 'laptop' })
  assert.deepEqual(rows.map(({ week, instrument, machine }) => [week, instrument, machine]), [['2026-W45', 'audit', 'laptop'], ['2026-W43', 'audit', 'laptop']])
  assert.throws(() => auditRows({ file: { weeks: [{ week: 'soon' }] }, label: 'x' }), /neither an ISO week nor a date/u)
})

test('ISO weeks and local date steps', () => {
  assert.equal(isoWeek('2026-12-03'), '2026-W49')
  assert.equal(isoWeek('2027-01-01'), '2026-W53')
  assert.equal(isoWeek('2026-01-01'), '2026-W01')
  assert.equal(dateBefore({ date: '2026-03-01', days: 1 }), '2026-02-28')
})

test('the dashboard names each tile\'s week, separates thousands, writes lone points as text, and keys charts with swatches', () => {
  const row = {
    instrument: 'nightly', date: '2026-12-02', week: '2026-W49', night: '2026-12-03', target_theme_corrections: 1200, eligible_prompts: 40, scored_prompts: 40,
    captured: 1, capture_base: 2, hook_chars: [{ host: 'claude', bucket: '6+', sessions: 1, median: 55810 }], model: { dispatches: 4, probes: 2, body_bytes: 192000 },
  }
  const yieldOf = ({ first, share }) => ({ rounds: { 1: { perRound: first }, 2: { perRound: null }, '3+': { perRound: null } }, round1PreventableShare: share })
  const review = {
    weeks: [
      { week: '2026-W48', sol_loop_runs: 0, rounds_per_run: { mean: null }, yield: yieldOf({ first: 2, share: 0.5 }) },
      { week: '2026-W49', sol_loop_runs: 3, rounds_per_run: { mean: 1.33 }, yield: yieldOf({ first: 1.3, share: 0.25 }) },
    ],
    escaped: { status: 'unmeasured', weeks: [] },
  }
  const html = renderDashboard({
    paths: { dashboard: join(mkdtempSync(join(tmpdir(), 'fg-dashboard-')), 'dashboard.html') },
    state: { days: { '2026-12-03': { status: 'finished' } } }, metrics: [row], ledger: [], queue: { items: [] }, review,
  })
  const text = html.replace(/<[^>]+>/gu, ' ').replace(/\s+/gu, ' ')
  for (const label of ['Target-theme corrections, W49 so far 1,200', 'Capture share, W49 so far 50%', 'Hook characters per session, all events, W49 so far 55,810',
    'median of 1 Claude session with 6+ prompts', 'Sol rounds per run, W49 so far 1.33 3 runs', '192,000']) assert.ok(text.includes(label), label)
  assert.ok(text.includes('Classify requests Probes Request bytes') && text.includes('finished 40 of 40 2 2 192,000'), 'the nights table splits classify requests from probes')
  assert.ok(text.includes('1.33 in W49'), 'a series with one point is written out')
  assert.ok(text.includes('100% 0%') && text.includes('share 25%'), 'the preventable share is a percent with its value')
  assert.ok(html.includes('<span class="swatch second"></span>round 2') && text.includes('round 1 1.3'), 'a legend keys each series by its swatch and latest value')
  assert.ok(!/<text\b/u.test(html), 'no text inside an SVG, where it would shrink with the chart')
})

test('hook characters count only the activity date\'s events, so a session that continues later does not change a past night', () => {
  const line = ({ at: time, event = 'UserPromptSubmit', chars }) => ({ at: time, host: 'claude', mainThread: true, event, typed: event === 'UserPromptSubmit', contextChars: chars })
  const hooks = new Map([['s1', [
    line({ at: '2026-12-02T09:00:00Z', event: 'SessionStart', chars: 2000 }), line({ at: '2026-12-02T09:01:00Z', chars: 500 }),
    line({ at: '2026-12-03T09:00:00Z', chars: 9000 }),
  ]]])
  const deterministic = { sessions: [], prompts: [], scheduledRuns: 0, typedPrompts: 0, excluded: {}, unjoined: 0 }
  const row = dailyRow({ date: '2026-12-02', night: '2026-12-03', deterministic, scored: [], reviews: [], hooks, store: {}, model: {} })
  assert.deepEqual(row.hook_chars.map(({ bucket, median }) => [bucket, median]), [['1', 2500]])
})

test('night spend counts probes apart from classify requests, and both against the cap', () => {
  const dispatch = (bodyBytes) => ({ night: '2026-12-03', status: 'ok', bodyBytes, outputTokens: 1, maxTokens: 16 })
  const state = { batches: {
    'probe:claude:2026-12-03': { kind: 'probe', dispatches: [dispatch(1197)] },
    'probe:codex:2026-12-03': { kind: 'probe', dispatches: [dispatch(1191)] },
    b1: { kind: 'classify', dispatches: [dispatch(5000)] },
  } }
  const spend = nightSpend({ state, night: '2026-12-03' })
  assert.deepEqual([spend.dispatches, spend.probes, spend.bodyBytes], [3, 2, 7388])
})
