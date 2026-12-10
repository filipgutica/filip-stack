// End-to-end tests for the nightly job: privacy of the request body and every persisted file,
// the spend caps and reservations under kills, the morning report and its one delivery attempt,
// the timer rules, install, and the audit import. A fake endpoint stands in for the model.
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { createHash } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { install } from '../../plugins/field-guide/skills/field-guide/scripts/dream-install.mjs'
import {
  claude, codex, createGitRepo, createMachine, faultPreload, fieldGuideScript, nightDates, runCli, startEndpoint,
  writeClaudeSession, writeCodexSession, writeConfig,
} from './nightly-fixture.mjs'
import { fieldGuidePluginRoot, fieldGuideSkillRoot, repositoryRoot } from './plugin-paths.mjs'

const { appendJsonl, localDate, rewriteJsonl } = await import(new URL('scripts/dream-state.mjs', fieldGuideSkillRoot))

const hookScript = fileURLToPath(new URL('hooks/field-guide-lifecycle.mjs', fieldGuidePluginRoot))
const repoPath = fileURLToPath(repositoryRoot)

const withEndpoint = async (options, run) => {
  const endpoint = await startEndpoint(options)
  try {
    return await run(endpoint)
  } finally {
    await endpoint.close()
  }
}

const json = (result) => {
  assert.equal(result.status, 0, result.stderr)
  return JSON.parse(result.stdout)
}
const dream = (machine, args, options = {}) => runCli({ machine, args: [...args, '--guide-root', machine.guideRoot], ...options })
const initGuide = async (machine, repoRoot = machine.personal) => json(await runCli({ machine, script: fieldGuideScript, args: ['init', '--repo-root', repoRoot, '--guide-root', machine.guideRoot] }))
const submit = async ({ machine, repoRoot, scope, learning, subjectKey = 'docs' }) => json(await runCli({
  machine,
  script: fieldGuideScript,
  args: ['submit', '--repo-root', repoRoot, '--guide-root', machine.guideRoot, '--input-json', JSON.stringify({
    schemaVersion: 1, decision: 'capture', confidence: 'high', scope, subjectKey, learning, explicitPreference: true,
    evidence: { summary: 'The user stated it.', pointers: [{ kind: 'manual', sourceLabel: 'Direct request' }] },
  })],
}))

// Marks both providers as probed, so a test spends no dispatch on a probe.
const markProbed = (machine) => {
  mkdirSync(join(machine.guideRoot, 'dream'), { recursive: true })
  writeFileSync(join(machine.guideRoot, 'dream', 'state.json'), JSON.stringify({ schemaVersion: 1, days: {}, batches: {}, providers: { claude: { ok: true }, codex: { ok: true } } }))
}

const readState = (machine) => JSON.parse(readFileSync(join(machine.guideRoot, 'dream', 'state.json'), 'utf8'))
const readLedger = (machine) => {
  const path = join(machine.guideRoot, 'dream', 'ledger.jsonl')
  return existsSync(path) ? readFileSync(path, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)) : []
}
// The latest nightly metrics row of a date.
const metricsOf = (machine, date) => readFileSync(join(machine.guideRoot, 'dream', 'metrics.jsonl'), 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line))
  .filter((row) => row.instrument === 'nightly' && row.date === date).at(-1)
const allDispatches = (state) => Object.values(state.batches).filter(({ kind }) => kind === 'classify').flatMap(({ dispatches }) => dispatches)

const filesUnder = (dir) => (existsSync(dir)
  ? readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? filesUnder(join(dir, entry.name)) : [join(dir, entry.name)]))
  : [])

const classifyRequests = (endpoint) => endpoint.requests.filter((body) => JSON.parse(body).messages[1].content.startsWith('{'))

// A plain eligible session in the personal source with one typed correction.
const simpleSession = ({ machine, id = 'simple', text = 'no, explain simply' }) => {
  const { at } = nightDates()
  writeClaudeSession({ machine, id, cwd: machine.personal, rows: [claude.user({ text: 'Add a button', at: at(0) }), claude.assistant({ text: 'Added.', at: at(1) }), claude.user({ text, at: at(2) })] })
}

// One night over the simple session; returns the machine and the night.
const simpleNight = async (endpoint) => {
  const machine = await setupMachine({ endpoint })
  simpleSession({ machine })
  const { night } = nightDates()
  json(await dream(machine, ['run', '--night', night]))
  return { machine, night }
}

const setupMachine = async ({ endpoint }) => {
  const machine = createMachine()
  writeConfig({ machine, endpoint: endpoint.url })
  await initGuide(machine)
  markProbed(machine)
  return machine
}

const storeDigest = (machine) => Object.fromEntries(['memory.md', 'memory.json', 'annotations.json', 'annotations-watermark.json', 'retrieval.json', 'suppressed.json', 'proposals.json', 'operations.jsonl']
  .map((name) => [name, existsSync(join(machine.guideRoot, name)) ? createHash('sha256').update(readFileSync(join(machine.guideRoot, name))).digest('hex') : null]))

test('private text in every excluded place reaches neither the request body nor any file the job writes', async () => {
  await withEndpoint(undefined, async (endpoint) => {
    const machine = await setupMachine({ endpoint })
    const { night, at } = nightDates()
    // Delegates: the brief, the hand-back, and every follow-up are counted and never sent.
    delegateSession({ machine, followUps: ['You missed the empty case FOLLOWOK, so add a test for it.', 'Run `PLANTINLINE` and check ~/PLANTPATH/x.js before you hand back.'] })
    delegateSession({ machine, id: 'work-parent', cwd: machine.work, task: 'task-w', followUps: ['You missed the Hooli retry rule WORKFOLLOWOK, so add it to the export and keep the existing tests passing.'] })
    // A project record of a repository outside every source, and a shared record.
    const outsideRepo = createGitRepo(join(machine.outside, 'private-repo'))
    const tempNotes = join(machine.root, 'notes.txt')
    writeFileSync(tempNotes, 'PLANTREADOUT notes')
    await initGuide(machine, outsideRepo)
    await submit({ machine, repoRoot: outsideRepo, scope: 'project', learning: 'Use PLANTPROJECTRECORD naming in this repository.' })
    await submit({ machine, repoRoot: machine.personal, scope: 'shared', learning: 'Keep explanations short and plain.' })
    await submit({ machine, repoRoot: machine.personal, scope: 'shared', learning: 'Page the Hooli on-call before changing ledger 4400123.', subjectKey: 'hooli-paging' })
    const before = `${'Context line. '.repeat(10)}\n\`\`\`\nPLANTCODEBLOCK ${'secret code '.repeat(40)}\n\`\`\`\n${'Tail words. '.repeat(15)}`
    const toolUseId = 'toolu_plant'
    writeClaudeSession({
      machine, id: 'eligible', cwd: machine.personal, rows: [
        claude.user({ text: 'Start the task', at: at(0) }),
        claude.attachment({ text: 'Field Guide: stored PLANTATTACHMENT', at: at(1) }),
        claude.user({ text: 'PLANTMETA hidden caveat', at: at(1), isMeta: true }),
        claude.tool({ name: 'Read', input: { file_path: join(machine.personal, 'README.md') }, at: at(2), id: toolUseId }),
        claude.result({ toolUseId, text: 'PLANTTOOLRESULT file body', at: at(3) }),
        claude.thinking({ text: 'PLANTTHINKING private thought', at: at(4) }),
        claude.assistant({ text: before, at: at(5) }),
        claude.user({ text: `no, explain simply PLANTOK<system-reminder>PLANTREMINDER host guidance</system-reminder> see ${machine.home}/notes`, at: at(6) }),
        claude.user({ text: `nope ${'PLANTLONG '.repeat(200)}`, at: at(7) }),
        claude.user({ text: 'no, [Pasted text #1 +40 lines] PLANTPASTED', at: at(8) }),
      ],
    })
    const excluded = [
      { id: 'outside', cwd: machine.outside, rows: [claude.user({ text: 'no, PLANTOUTSIDE', at: at(10) })] },
      // A connector session is eligible, but the assistant text after the connector's result is never sent.
      { id: 'connector', cwd: machine.personal, rows: [
        claude.user({ text: 'Check the channel', at: at(10) }), claude.tool({ name: 'mcp__claude_ai_Slack__slack_read_channel', input: { channel: 'x' }, at: at(11), id: 'toolu_slack' }),
        claude.result({ toolUseId: 'toolu_slack', text: 'PLANTCONNECTOR channel text', at: at(11) }), claude.assistant({ text: 'The channel says PLANTCONNECTORECHO', at: at(12) }),
        claude.user({ text: 'no, explain simply CONNECTOROK', at: at(13) }),
      ] },
      // Reads of a temp file and of the guide are allowed, but the assistant text after each is never sent.
      { id: 'readout', cwd: machine.personal, rows: [
        claude.user({ text: 'Look at the notes', at: at(10) }), claude.tool({ name: 'Read', input: { file_path: tempNotes }, at: at(11), id: 'toolu_tmp' }),
        claude.result({ toolUseId: 'toolu_tmp', text: 'PLANTREADOUT notes', at: at(11) }), claude.assistant({ text: 'The notes say PLANTREADECHO', at: at(12) }),
        claude.user({ text: 'no, explain simply TMPOK', at: at(13) }),
        claude.tool({ name: 'Bash', input: { command: 'cat ~/.field-guide/memory.md' }, at: at(14), id: 'toolu_guide' }),
        claude.result({ toolUseId: 'toolu_guide', text: 'PLANTGUIDEFILE', at: at(14) }), claude.assistant({ text: 'The guide says PLANTGUIDEECHO', at: at(15) }),
        claude.user({ text: 'no, explain simply GUIDEOK', at: at(16) }),
      ] },
      // A session that started in a source keeps all its typed prompts after the work moves into
      // another repository; the shell turn that moved withholds the excerpt after it.
      { id: 'moved', cwd: machine.personal, rows: [
        claude.user({ text: 'no, explain simply BEFOREMOVE', at: at(10) }),
        claude.tool({ name: 'Bash', input: { command: `cd ${outsideRepo} && git log` }, at: at(13) }),
        claude.assistant({ text: 'The log says PLANTMOVEECHO', at: at(14) }),
        claude.user({ text: 'no, explain simply AFTERMOVEOK', at: at(15) }),
      ] },
      { id: 'agent', cwd: machine.personal, rows: [claude.user({ text: '[T3 Code: the agent in T3 thread "a" sent this message, not the user.]\nno, PLANTAGENTLAUNCHED', at: at(10) })] },
    ]
    for (const session of excluded) writeClaudeSession({ machine, ...session })
    writeClaudeSession({ machine, id: 'child', cwd: machine.personal, subagent: true, rows: [claude.user({ text: 'no, PLANTSUBAGENT', at: at(10) })] })
    writeCodexSession({ machine, id: 'codex-sub', cwd: machine.personal, at: at(10), source: { subagent: 'review' }, items: [codex.user('no, PLANTCODEXSUB')] })
    // Codex names a T3 Code tool by namespace; the session stays eligible.
    writeCodexSession({ machine, id: 'codex-main', cwd: machine.personal, at: at(12), items: [codex.call({ namespace: 'mcp__t3_code_direct', name: 'delegate_task', args: { title: 'x' } }), codex.assistant('Done.'), codex.user('no, explain simply CODEXOK')] })
    // A personal session that used only T3 Code tools: eligible, its identifiers scrubbed, and the
    // assistant text after the thread read left out.
    const threadRead = 'toolu_thread'
    writeClaudeSession({
      machine, id: 't3-only', cwd: machine.personal, rows: [
        claude.user({ text: 'Check the other thread', at: at(14) }),
        claude.tool({ name: 'mcp__t3-code__t3_thread_read', input: { threadId: 'x' }, at: at(15), id: threadRead }),
        claude.result({ toolUseId: threadRead, text: 'PLANTTHREADRESULT', at: at(16) }),
        claude.assistant({ text: 'The thread says PLANTTHREADECHO', at: at(17) }),
        claude.user({ text: 'no, mail bob@home.example via https://notes.example/p about Hooli order 55512345 PLANTT3OK', at: at(18) }),
      ],
    })
    writeClaudeSession({
      machine, id: 'work', cwd: machine.work, rows: [
        claude.user({ text: 'Fix the export', at: at(20) }),
        claude.user({ text: 'no, ask ana@corp.example about https://tracker.example/T-9 for 123e4567-e89b-12d3-a456-426614174000 on 10.1.2.3 order 98765432 at Globex', at: at(21) }),
      ],
    })
    const store = storeDigest(machine)
    assert.equal(json(await dream(machine, ['run', '--night', night])).analyticsExport, 'written')
    assert.deepEqual(storeDigest(machine), store, 'the job changed no store file')
    const exported = join(machine.guideRoot, 'analytics-export.json')
    assert.equal(JSON.parse(readFileSync(exported, 'utf8')).days.length, 1)

    const bodies = classifyRequests(endpoint)
    assert.ok(bodies.some((body) => body.includes('PLANTOK')), 'the eligible prompt was sent')
    assert.ok(bodies.some((body) => body.includes('[email]') && body.includes('[term]')), 'the work prompt was sent scrubbed')
    assert.ok(bodies.some((body) => body.includes('PLANTT3OK')), 'the session that used only T3 Code tools was sent')
    assert.ok(bodies.some((body) => body.includes('CONNECTOROK')), 'the session that used a connector was sent')
    for (const text of ['TMPOK', 'GUIDEOK', 'BEFOREMOVE', 'AFTERMOVEOK']) assert.ok(bodies.some((body) => body.includes(text)), `${text} was sent`)
    // Theme names and record subjects are scrubbed too: no deny term in any case.
    assert.ok(!bodies.some((body) => /hooli/iu.test(body)), 'a theme or subject names a deny term')
    assert.ok(bodies.some((body) => body.includes('term-escalations')), 'the theme key comes from the scrubbed text')
    const persisted = [...filesUnder(join(machine.guideRoot, 'dream')), exported].map((path) => ({ path, content: readFileSync(path, 'utf8') }))
    const planted = ['PLANTATTACHMENT', 'PLANTMETA', 'PLANTTOOLRESULT', 'PLANTTHINKING', 'PLANTCODEBLOCK', 'PLANTREMINDER', 'PLANTLONG', 'PLANTPASTED',
      'PLANTOUTSIDE', 'PLANTCONNECTOR', 'PLANTREADOUT', 'PLANTAGENTLAUNCHED', 'PLANTSUBAGENT', 'PLANTCODEXSUB', 'PLANTPROJECTRECORD',
      machine.home, 'ana@corp.example', 'tracker.example', '123e4567', '10.1.2.3', '98765432', 'Globex', 'Hooli', '4400123',
      'PLANTTHREADRESULT', 'PLANTTHREADECHO', 'PLANTCONNECTORECHO', 'PLANTREADECHO', 'PLANTGUIDEFILE', 'PLANTGUIDEECHO', 'PLANTMOVEECHO', 'bob@home.example', 'notes.example', '55512345',
      'PLANTBRIEF', 'PLANTHANDBACK', 'FOLLOWOK', 'WORKFOLLOWOK', 'PLANTINLINE', 'PLANTPATH']
    for (const text of planted) {
      assert.ok(!bodies.some((body) => body.includes(text)), `request body holds ${text}`)
      const holder = persisted.find(({ content }) => content.includes(text))
      assert.equal(holder, undefined, `${holder?.path} holds ${text}`)
    }
    // Claude text goes only to the Claude model and Codex text only to the Codex model.
    for (const body of bodies) {
      const { model } = JSON.parse(body)
      if (body.includes('PLANTOK')) assert.equal(model, 'claude-haiku-5-5')
      if (body.includes('CODEXOK')) assert.equal(model, 'gpt-6-luna')
      assert.ok(!(body.includes('PLANTOK') && body.includes('CODEXOK')))
      for (const key of ['tools', 'tool_choice', 'functions']) assert.ok(!(key in JSON.parse(body)), key)
    }
    const excludedList = JSON.parse(readFileSync(join(machine.guideRoot, 'dream', 'runs', night, 'excluded.json'), 'utf8'))
    assert.deepEqual(excludedList.map(({ reason }) => reason).sort(), ['outside-sources'])
  })
})

test('a work proposal stays project-scoped when the model\'s words name the work context, even after the scrub', async () => {
  // The classifier echoes a deny term in one paraphrase and a scrub placeholder in another.
  const classify = ({ item }) => ({
    id: item.id, correction: true, durable: true, confidence: 'high', recordId: null, generality: 'general',
    theme: item.prompt.includes('first') ? 'name-owners' : item.prompt.includes('second') ? 'ask-team' : item.prompt.includes('fourth') ? 'hooli-onboarding' : 'plain-rule',
    paraphrase: item.prompt.includes('first') ? 'Ask Globex owners before a change.' : item.prompt.includes('second') ? 'Ask the [term] team first.' : 'Keep PR descriptions short.',
  })
  await withEndpoint({ classify }, async (endpoint) => {
    const machine = await setupMachine({ endpoint })
    const { night, at } = nightDates()
    writeClaudeSession({ machine, id: 'work-scope', cwd: machine.work, rows: ['no, first', 'no, second', 'no, third', 'no, fourth'].map((text, index) => claude.user({ text, at: at(index) })) })
    json(await dream(machine, ['run', '--night', night]))
    const queue = JSON.parse(readFileSync(join(machine.guideRoot, 'dream', 'queue.json'), 'utf8'))
    const scopes = Object.fromEntries(queue.items.map(({ theme, scope, source, generality }) => [theme, `${scope} ${source} ${generality}`]))
    // A theme that is not a configured key, here one that names a deny term, is discarded.
    assert.deepEqual(scopes, { 'name-owners': 'project work general', 'ask-team': 'project work general', 'plain-rule': 'shared work general' })
    assert.ok(!readFileSync(join(machine.guideRoot, 'dream', 'queue.json'), 'utf8').includes('Globex'))
  })
})

test('a probe sends its own instructions, passes only on the exact reply, and judges each attempt by its own response', async () => {
  let reply = 'OK\n'
  const respond = () => ({ body: { choices: [{ message: { role: 'assistant', content: reply }, finish_reason: 'stop' }], usage: { prompt_tokens: 5, completion_tokens: 3 } } })
  await withEndpoint({ respond }, async (endpoint) => {
    const machine = createMachine()
    writeConfig({ machine, endpoint: endpoint.url })
    const first = json(await dream(machine, ['probe']))
    assert.deepEqual([first.claude.ok, first.codex.ok], [false, false], 'a reply that differs in case or whitespace fails')
    reply = 'ok'
    const second = json(await dream(machine, ['probe']))
    assert.deepEqual([second.claude.ok, second.codex.ok], [true, true], 'the second attempt reads its own reply')
    const probes = Object.values(readState(machine).batches).filter(({ kind }) => kind === 'probe')
    assert.equal(new Set(probes.map(({ id }) => id)).size, 4, 'each attempt is its own batch')
    for (const body of endpoint.requests) assert.ok(!JSON.parse(body).messages[0].content.includes('You classify prompts'), 'the probe has its own instructions')
  })
})

test('an unreadable key file holds back only this run, and is never stored as a provider failure', async () => {
  await withEndpoint(undefined, async (endpoint) => {
    const machine = await setupMachine({ endpoint })
    simpleSession({ machine })
    const keyFile = join(machine.root, 'key.txt')
    writeConfig({ machine, endpoint: endpoint.url, extra: { keyFile } })
    const { night } = nightDates()
    json(await dream(machine, ['run', '--night', night]))
    assert.equal(endpoint.requests.length, 0)
    assert.deepEqual(readState(machine).providers.claude.ok, true, 'the provider still counts as probed')
    writeFileSync(keyFile, 'test-key')
    json(await dream(machine, ['run', '--night', night]))
    assert.ok(endpoint.requests.length > 0, 'the next run sends once the key can be read')
  })
})

test('a reply with negative usage is over the cap and not used', async () => {
  const respond = () => ({ body: { choices: [{ message: { role: 'assistant', content: '{"items":[]}' }, finish_reason: 'stop' }], usage: { prompt_tokens: 5, completion_tokens: -1 } } })
  await withEndpoint({ respond }, async (endpoint) => {
    const machine = await setupMachine({ endpoint })
    simpleSession({ machine })
    json(await dream(machine, ['run', '--night', nightDates().night]))
    assert.deepEqual(allDispatches(readState(machine)).map(({ status }) => status), ['over-cap'])
  })
})

test('a failed night reports its error with home paths shortened', { skip: process.getuid?.() === 0 }, async () => {
  await withEndpoint(undefined, async (endpoint) => {
    const machine = await setupMachine({ endpoint })
    simpleSession({ machine })
    const themes = join(machine.home, 'themes.json')
    writeFileSync(themes, '{}')
    chmodSync(themes, 0o000)
    writeConfig({ machine, endpoint: endpoint.url, extra: { targetThemes: themes } })
    const result = json(await dream(machine, ['run', '--night', nightDates().night]))
    assert.ok(result.results[0].failed)
    const report = readFileSync(join(machine.guideRoot, 'dream', 'report.json'), 'utf8')
    assert.match(report, /~\/themes\.json/u)
    assert.ok(!report.includes(machine.home), 'the report names the home folder')
  })
})

test('a redirect from the endpoint is never followed', async () => {
  await withEndpoint(undefined, async (target) => {
    await withEndpoint({ respond: () => ({ status: 307, headers: { location: target.url }, body: '' }) }, async (endpoint) => {
      const machine = await setupMachine({ endpoint })
      json(await dream(machine, ['probe']))
      assert.ok(endpoint.requests.length > 0)
      assert.equal(target.requests.length, 0, 'the redirect target received a request')
    })
  })
})

test('a run held by a live process\'s lock sends nothing, and the since floor reads nothing before it', async () => {
  await withEndpoint(undefined, async (endpoint) => {
    const machine = await setupMachine({ endpoint })
    simpleSession({ machine })
    const { night, date } = nightDates()
    writeFileSync(join(machine.guideRoot, 'dream', 'run.lock'), JSON.stringify({ pid: process.pid, at: Date.now() }))
    assert.deepEqual(json(await dream(machine, ['run', '--night', night])), { locked: true })
    assert.equal(endpoint.requests.length, 0)
    rmSync(join(machine.guideRoot, 'dream', 'run.lock'))
    const after = new Date(Date.parse(`${date}T12:00:00Z`) + 86400000).toISOString().slice(0, 10)
    writeConfig({ machine, endpoint: endpoint.url, extra: { since: after } })
    json(await dream(machine, ['run', '--night', night]))
    assert.equal(endpoint.requests.length, 0)
    assert.equal(JSON.parse(readFileSync(join(machine.guideRoot, 'dream', 'metrics.jsonl'), 'utf8').trim()).interactive_sessions, 0)
  })
})

test('what the user types in a child thread counts as a user prompt, but no child text and no agent message reaches a request', async () => {
  await withEndpoint(undefined, async (endpoint) => {
    const machine = await setupMachine({ endpoint })
    const { night, date, at } = nightDates()
    const header = '[T3 Code: the agent in T3 thread "a" sent this message, not the user.]'
    writeClaudeSession({ machine, id: 'main', cwd: machine.personal, rows: [claude.user({ text: 'no, explain simply MAINOK', at: at(0) })] })
    writeClaudeSession({ machine, id: 'child', cwd: machine.personal, rows: [
      claude.user({ text: `${header}\nAct as the implementation sub-agent. Build it.`, at: at(1) }),
      claude.assistant({ text: 'Built it.', at: at(2) }),
      claude.user({ text: 'no, keep the old name PLANTCHILDTYPED', at: at(3) }),
    ] })
    // An agent's message as two parts, the header in the first: in a child thread and in a main thread.
    const agentParts = (text) => ({ type: 'message', role: 'user', content: [{ type: 'input_text', text: header }, { type: 'input_text', text }] })
    writeCodexSession({ machine, id: 'codex-child', cwd: machine.personal, at: at(4), items: [codex.user(`${header}\nRole: implementation. Build it.`), codex.assistant('Built it.'), agentParts('no, PLANTCHILDPARTS cover the empty case')] })
    writeCodexSession({ machine, id: 'codex-main', cwd: machine.personal, at: at(5), items: [codex.user('Start the export'), codex.assistant('Started.'), agentParts('no, PLANTMAINPARTS cover the empty case')] })
    // A hand-back split across parts in a main thread, and a child whose opener has the header second.
    const handbackParts = { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Delegated task node:abc (Export) [completed]:' }, { type: 'input_text', text: 'no, PLANT_HAND_BACK_BODY the export is done' }] }
    writeCodexSession({ machine, id: 'codex-handback', cwd: machine.personal, at: at(6), items: [codex.user('Start the import'), codex.assistant('Started.'), handbackParts] })
    const headerSecond = { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Please build the export.' }, { type: 'input_text', text: header }] }
    writeCodexSession({ machine, id: 'codex-child-late-header', cwd: machine.personal, at: at(7), items: [headerSecond, codex.assistant('Built it.'), codex.user('no, PLANT_CHILD_TYPED keep the old name')] })
    // A child whose first event is a hand-back alone, which reads as host text.
    writeCodexSession({ machine, id: 'codex-handback-opener', cwd: machine.personal, at: at(8), items: [codex.user('Delegated task node:abc (Export) [completed]:\nDone'), codex.user('no, PLANT_HANDBACK_OPENER keep the old name')] })
    // A Codex main thread that opens with its AGENTS.md and environment, as Codex does.
    const context = { type: 'message', role: 'user', content: [{ type: 'input_text', text: '# AGENTS.md instructions for /repo\n\n<INSTRUCTIONS>\nPLANT_AGENTS_MD be brief\n</INSTRUCTIONS>' }, { type: 'input_text', text: '<environment_context>\n  <cwd>/repo</cwd>\n</environment_context>' }] }
    writeCodexSession({ machine, id: 'codex-context', cwd: machine.personal, at: at(13), items: [context, codex.user('no, explain simply CODEXOPENEROK')] })
    // Claude threads whose first message is a task notification as a meta row or as a text block.
    const notification = '<task-notification>\n<task-id>x</task-id>\nPLANT_RAW_NOTE done'
    writeClaudeSession({ machine, id: 'meta-notification', cwd: machine.personal, rows: [claude.user({ text: notification, at: at(9), isMeta: true }), claude.user({ text: 'no, PLANT_META_NOTIFICATION keep the old name', at: at(10) })] })
    writeClaudeSession({ machine, id: 'block-notification', cwd: machine.personal, rows: [claude.user({ text: [{ type: 'text', text: notification }], at: at(11) }), claude.user({ text: 'no, PLANT_BLOCK_NOTIFICATION keep the old name', at: at(12) })] })
    json(await dream(machine, ['run', '--night', night]))
    const bodies = classifyRequests(endpoint)
    assert.ok(bodies.some((body) => body.includes('MAINOK')), 'the main-thread prompt was sent')
    assert.ok(bodies.some((body) => body.includes('CODEXOPENEROK')), 'the typed prompt after the Codex context was sent')
    const stored = filesUnder(join(machine.guideRoot, 'dream')).map((path) => readFileSync(path, 'utf8'))
    for (const plant of ['PLANTCHILDTYPED', 'PLANTCHILDPARTS', 'PLANTMAINPARTS', 'PLANT_HAND_BACK_BODY', 'PLANT_CHILD_TYPED', 'PLANT_HANDBACK_OPENER', 'PLANT_META_NOTIFICATION', 'PLANT_BLOCK_NOTIFICATION', 'PLANT_RAW_NOTE', 'PLANT_AGENTS_MD']) {
      assert.ok(!bodies.some((body) => body.includes(plant)), `${plant} was sent`)
      assert.ok(!stored.some((content) => content.includes(plant)), `${plant} was stored`)
    }
    const row = readFileSync(join(machine.guideRoot, 'dream', 'metrics.jsonl'), 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)).find((entry) => entry.date === date)
    // Each child's typed turn counts; only a real brief does not.
    assert.deepEqual([row.user_prompts, row.interactive_sessions], [9, 4])
  })
})

// A night with 220 long corrections: its first run spends the day's 4 dispatches and leaves 2
// batches open.
const busyNight = async ({ endpoint, word = '' }) => {
  const machine = await setupMachine({ endpoint })
  const { night, at } = nightDates()
  const rows = Array.from({ length: 220 }, (_, index) => claude.user({ text: `no, explain simply ${index} ${word}${'detail '.repeat(150)}`, at: at(index) }))
  writeClaudeSession({ machine, id: 'busy', cwd: machine.personal, rows })
  json(await dream(machine, ['run', '--night', night]))
  assert.equal(endpoint.requests.length, 4)
  return { machine, night }
}

// A day passes: every dispatch in the state was sent the day before.
const passADay = ({ machine, state = readState(machine) }) => {
  for (const entry of allDispatches(state)) entry.at = new Date(Date.parse(entry.at) - 86400000).toISOString()
  writeFileSync(join(machine.guideRoot, 'dream', 'state.json'), JSON.stringify(state))
}

test('a day sends at most four dispatches with bodies under the cap, a rerun sends nothing, and the rest wait for the next day', async () => {
  await withEndpoint(undefined, async (endpoint) => {
    const { machine, night } = await busyNight({ endpoint })
    for (const body of endpoint.requests) {
      assert.ok(Buffer.byteLength(body) <= 192000)
      assert.equal(JSON.parse(body).max_tokens, 8000)
    }
    const state = readState(machine)
    assert.equal(Object.values(state.batches).filter(({ status }) => status === 'open').length, 2)
    json(await dream(machine, ['run', '--night', night]))
    assert.equal(endpoint.requests.length, 4, 'the night\'s cap is spent')
    const tomorrow = new Date(Date.parse(`${night}T12:00:00Z`) + 86400000).toISOString().slice(0, 10)
    json(await dream(machine, ['run', '--night', tomorrow]))
    assert.equal(endpoint.requests.length, 4, 'another night run on the same day shares the day\'s cap')
    passADay({ machine })
    json(await dream(machine, ['run', '--night', tomorrow]))
    assert.equal(endpoint.requests.length, 6)
    json(await dream(machine, ['run', '--night', tomorrow]))
    assert.equal(endpoint.requests.length, 6, 'a rerun sends nothing')
    // The first night's row is recomputed once its late results are scored.
    const firstRows = readFileSync(join(machine.guideRoot, 'dream', 'metrics.jsonl'), 'utf8').trim().split('\n').map((line) => JSON.parse(line)).filter((row) => row.night === night)
    assert.deepEqual([firstRows.at(-1).scored_prompts, firstRows.at(-1).eligible_prompts], [220, 220])
    assert.equal(firstRows.at(-1).corrections, 220)
    assert.equal(new Set(readLedger(machine).map(({ id }) => id)).size, readLedger(machine).length)
  })
})

test('every run rewrites an earlier date whose row lags its ledger rows, as after a crash between the two writes', async () => {
  await withEndpoint(undefined, async (endpoint) => {
    const { machine, night } = await simpleNight(endpoint)
    const [prompt] = readLedger(machine).filter(({ kind }) => kind === 'prompt')
    const ledgerRows = Array.from({ length: 200 }, (_, index) => ({ ...prompt, id: `${prompt.id}-${index}` }))
    writeFileSync(join(machine.guideRoot, 'dream', 'ledger.jsonl'), ledgerRows.map((row) => JSON.stringify(row)).join('\n'))
    const metricsPath = join(machine.guideRoot, 'dream', 'metrics.jsonl')
    const readMetrics = () => readFileSync(metricsPath, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)).filter((row) => row.date === prompt.date)
    writeFileSync(metricsPath, `${JSON.stringify({ ...readMetrics().at(-1), scored_prompts: 160 })}\n`)
    const tomorrow = new Date(Date.parse(`${night}T12:00:00Z`) + 86400000).toISOString().slice(0, 10)
    json(await dream(machine, ['run', '--night', tomorrow]))
    assert.equal(readMetrics().at(-1).scored_prompts, 200)
    const written = readMetrics().length
    json(await dream(machine, ['run', '--night', tomorrow]))
    assert.equal(readMetrics().length, written, 'a row that matches its ledger is not written again')
  })
})

test('a catch-up night leaves alone a date whose ledger rows the current night pruned', async () => {
  await withEndpoint(undefined, async (endpoint) => {
    const { machine, night } = await simpleNight(endpoint)
    const daysBefore = (date, days) => new Date(Date.parse(`${date}T12:00:00Z`) - days * 86400000).toISOString().slice(0, 10)
    const catchUp = daysBefore(night, 1)
    // Inside the catch-up night's 180-day ledger window, one day outside the current night's.
    const old = daysBefore(catchUp, 180)
    const [prompt] = readLedger(machine).filter(({ kind }) => kind === 'prompt')
    const ledgerPath = join(machine.guideRoot, 'dream', 'ledger.jsonl')
    writeFileSync(ledgerPath, `${readFileSync(ledgerPath, 'utf8')}\n${JSON.stringify({ ...prompt, id: `${prompt.id}-old`, date: old })}\n`)
    const metricsPath = join(machine.guideRoot, 'dream', 'metrics.jsonl')
    const readMetrics = (date) => readFileSync(metricsPath, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)).filter((row) => row.date === date)
    const [row] = readMetrics(prompt.date)
    writeFileSync(metricsPath, `${readFileSync(metricsPath, 'utf8')}\n${JSON.stringify({ ...row, date: old, night: daysBefore(old, -1), scored_prompts: 1 })}\n`)
    json(await dream(machine, ['run', '--night', night]))
    json(await dream(machine, ['run', '--night', catchUp]))
    assert.equal(readMetrics(old).at(-1).scored_prompts, 1)
  })
})

// Sets the first source's deny terms to one term, as a user editing the config would.
const denyInFirstSource = ({ machine, term }) => {
  const config = JSON.parse(readFileSync(join(machine.guideRoot, 'config.json'), 'utf8'))
  config.dream.sources[0].denyTerms = [term]
  writeFileSync(join(machine.guideRoot, 'config.json'), JSON.stringify(config))
}

test('a body built before the sources or deny terms changed is dropped, never sent, and the night\'s prompts are batched again', async () => {
  await withEndpoint(undefined, async (endpoint) => {
    const { machine, night } = await busyNight({ endpoint, word: 'Initech ' })
    const unsent = Object.values(readState(machine).batches).filter(({ status }) => status === 'open')
    assert.equal(unsent.length, 2)
    // The user adds a deny term; the open bodies still name it.
    denyInFirstSource({ machine, term: 'Initech' })
    json(await dream(machine, ['run', '--night', night]))
    const state = readState(machine)
    for (const { id } of unsent) assert.equal(state.batches[id].status, 'dropped', id)
    const rebuilt = Object.values(state.batches).filter(({ status }) => status === 'open')
    assert.equal(rebuilt.length, 2, 'the night\'s prompts are batched again')
    for (const batch of rebuilt) assert.ok(!readFileSync(join(machine.guideRoot, 'dream', batch.request), 'utf8').includes('Initech'), batch.id)
    passADay({ machine, state })
    json(await dream(machine, ['run', '--night', night]))
    assert.equal(endpoint.requests.length, 6)
    assert.ok(!endpoint.requests.slice(4).some((body) => body.includes('Initech')))
  })
})

test('every request reaches the endpoint only after its reservation is on disk', async () => {
  let machine
  const seen = []
  const respond = () => {
    const state = readState(machine)
    seen.push(allDispatches(state).filter(({ status }) => status === 'reserved').length)
    return null
  }
  await withEndpoint({ respond }, async (endpoint) => {
    machine = await setupMachine({ endpoint })
    simpleSession({ machine })
    json(await dream(machine, ['run', '--night', nightDates().night]))
    assert.deepEqual(seen, [1])
    assert.deepEqual(allDispatches(readState(machine)).map(({ status }) => status), ['ok'])
  })
})

// A night whose first classify dispatch fails while three of the day's four are spent, so the
// batch gets no retry today and stays open with one failed dispatch.
const failedOnce = async ({ endpoint }) => {
  const machine = await setupMachine({ endpoint })
  simpleSession({ machine })
  const { night } = nightDates()
  const state = readState(machine)
  const spent = Array.from({ length: 3 }, (_, index) => ({ n: index + 1, night, at: new Date().toISOString(), bodyBytes: 1, maxTokens: 1, status: 'ok', outputTokens: 1 }))
  state.batches.spent = { id: 'spent', kind: 'classify', host: 'codex', date: night, night, items: [], dispatches: spent, status: 'skipped' }
  writeFileSync(join(machine.guideRoot, 'dream', 'state.json'), JSON.stringify(state))
  json(await dream(machine, ['run', '--night', night]))
  const after = readState(machine)
  const batch = Object.values(after.batches).find(({ id }) => id !== 'spent')
  assert.deepEqual([batch.status, batch.dispatches.map(({ status }) => status)], ['open', ['failed']])
  return { machine, night, state: after, batch }
}

// The halves a failed batch was split into, in item order.
const halvesOf = ({ state, batchId }) => Object.values(state.batches).filter(({ retryOf }) => retryOf === batchId)

// The batch failed once and was split; each half was scored on its one dispatch.
const assertRetried = ({ machine, batchId }) => {
  const state = readState(machine)
  const batch = state.batches[batchId]
  assert.deepEqual([batch.status, batch.dispatches.map(({ status }) => status)], ['split', ['failed']])
  assert.deepEqual(halvesOf({ state, batchId }).map(({ status, items, dispatches }) => [status, items.length, dispatches.map(({ status: sent }) => sent)]), [['scored', 1, ['ok']], ['scored', 1, ['ok']]])
  assert.equal(readLedger(machine).filter(({ kind }) => kind === 'prompt').length, 2)
}

test('a truncated or empty reply is a failed dispatch: the batch stays open and a later run scores its halves', async () => {
  const truncated = { body: { choices: [{ message: { role: 'assistant', content: '' }, finish_reason: 'length' }], usage: { prompt_tokens: 10, completion_tokens: 4000 } } }
  await withEndpoint({ respond: ({ index }) => (index === 0 ? truncated : null) }, async (endpoint) => {
    const { machine, night, batch } = await failedOnce({ endpoint })
    assert.equal(readLedger(machine).filter(({ kind }) => kind === 'prompt').length, 0)
    assert.match(readFileSync(join(machine.guideRoot, 'dream', 'history.md'), 'utf8'), /2 eligible prompts not scored; 2 wait for a later run/u)
    passADay({ machine })
    json(await dream(machine, ['run', '--night', night]))
    assertRetried({ machine, batchId: batch.id })
  })
})

const refusal = { body: { choices: [{ message: { role: 'assistant', content: "I can't produce that classification as written." }, finish_reason: 'stop' }], usage: { completion_tokens: 12 } } }

test('a reply that is no classification, such as a refusal, is a failed dispatch, so the batch is sent again in halves', async () => {
  await withEndpoint({ respond: ({ index }) => (index === 0 ? refusal : null) }, async (endpoint) => {
    const { machine } = await simpleNight(endpoint)
    assertRetried({ machine, batchId: Object.keys(readState(machine).batches)[0] })
  })
})

// The raw reply files a run kept next to a batch's request, by name.
const keptReplies = ({ machine, batch }) => {
  const dir = join(machine.guideRoot, 'dream', 'runs', batch.night)
  return readdirSync(dir).filter((name) => name.startsWith(`${batch.file}-`) && name.endsWith('.reply.txt')).sort()
}

test('a failed dispatch keeps its raw reply next to its request, with the same file mode', async () => {
  const error = { status: 500, body: '{"error":"PLANTREPLY upstream overloaded"}' }
  await withEndpoint({ respond: ({ index }) => [refusal, error][index] ?? null }, async (endpoint) => {
    const { machine } = await simpleNight(endpoint)
    const batch = Object.values(readState(machine).batches).find(({ retryOf }) => !retryOf)
    const dir = join(machine.guideRoot, 'dream', 'runs', batch.night)
    assert.deepEqual(keptReplies({ machine, batch }), [`${batch.file}-1.reply.txt`])
    assert.equal(readFileSync(join(dir, `${batch.file}-1.reply.txt`), 'utf8'), JSON.stringify(refusal.body))
    const half = halvesOf({ state: readState(machine), batchId: batch.id })[0]
    assert.deepEqual(keptReplies({ machine, batch: half }), [`${half.file}-1.reply.txt`])
    assert.equal(readFileSync(join(dir, `${half.file}-1.reply.txt`), 'utf8'), error.body)
    for (const name of [`${batch.file}-1.reply.txt`, `${half.file}-1.reply.txt`]) {
      assert.equal(statSync(join(dir, name)).mode & 0o777, statSync(join(dir, `${batch.file}.request.json`)).mode & 0o777)
    }
    // A kept reply is never read as a result: the half stays failed and is not scored.
    assert.deepEqual([half.status, half.dispatches.map(({ status }) => status)], ['skipped', ['failed']])
  })
})

test('the halves of a failed batch carry its records, themes, and model, and each holds half its items', async () => {
  await withEndpoint({ respond: ({ index }) => (index === 0 ? refusal : null) }, async (endpoint) => {
    await simpleNight(endpoint)
    const [first, ...halves] = classifyRequests(endpoint).map((body) => JSON.parse(body))
    const content = (body) => JSON.parse(body.messages[1].content)
    assert.equal(halves.length, 2)
    for (const half of halves) {
      assert.equal(half.model, first.model)
      assert.deepEqual(half.messages[0], first.messages[0])
      assert.deepEqual([content(half).records, content(half).themes], [content(first).records, content(first).themes])
    }
    assert.deepEqual(halves.flatMap((half) => content(half).items), content(first).items)
  })
})

test('a failed batch of one prompt is sent once more as it is', async () => {
  await withEndpoint({ respond: ({ index }) => (index === 0 ? refusal : null) }, async (endpoint) => {
    const machine = await setupMachine({ endpoint })
    const { at, night } = nightDates()
    writeClaudeSession({ machine, id: 'single', cwd: machine.personal, rows: [claude.user({ text: 'no, explain simply', at: at(0) })] })
    json(await dream(machine, ['run', '--night', night]))
    const [batch] = Object.values(readState(machine).batches)
    assert.deepEqual([batch.status, batch.items.length, batch.dispatches.map(({ status }) => status)], ['scored', 1, ['failed', 'ok']])
    assert.equal(classifyRequests(endpoint)[0], classifyRequests(endpoint)[1])
  })
})

test('a reply that uses every max_tokens is cut off, whatever its finish reason says', async () => {
  const full = { body: { choices: [{ message: { role: 'assistant', content: '{"items":[' }, finish_reason: 'stop' }], usage: { completion_tokens: 8000 } } }
  await withEndpoint({ respond: ({ index }) => (index === 0 ? full : null) }, async (endpoint) => {
    const { machine } = await simpleNight(endpoint)
    const batch = Object.values(readState(machine).batches).find(({ retryOf }) => !retryOf)
    assert.equal(batch.dispatches[0].reason, 'reply cut off at max_tokens')
  })
})

test('a batch of another night closed after its halves failed is counted in this run\'s report', async () => {
  await withEndpoint({ respond: () => refusal }, async (endpoint) => {
    const { machine, night, state, batch } = await failedOnce({ endpoint })
    // The batch came from two nights before, so tonight's own counts do not include its prompts.
    const earlier = localDate(new Date(Date.now() - 2 * 86400000))
    Object.assign(state.batches[batch.id], { date: earlier, night: earlier })
    passADay({ machine, state })
    json(await dream(machine, ['run', '--night', night]))
    const after = readState(machine)
    assert.equal(after.batches[batch.id].status, 'split')
    assert.deepEqual(halvesOf({ state: after, batchId: batch.id }).map(({ status, date, dispatches }) => [status, date, dispatches.length]), [['skipped', earlier, 1], ['skipped', earlier, 1]])
    assert.match(JSON.parse(readFileSync(join(machine.guideRoot, 'dream', 'report.json'), 'utf8')).text, /2 prompts from another night not scored after two tries/u)
  })
})

test('recovery fails a stored reply that is no classification, so the batch is sent again in halves', async () => {
  await withEndpoint({ respond: ({ index }) => (index === 0 ? refusal : null) }, async (endpoint) => {
    const { machine, night, state, batch } = await failedOnce({ endpoint })
    // A killed older runner left the refusal stored under a reserved dispatch.
    const entry = state.batches[batch.id].dispatches[0]
    Object.assign(entry, { status: 'reserved' })
    delete entry.reason
    writeFileSync(join(machine.guideRoot, 'dream', 'runs', entry.night, `${batch.file}-1.response.json`), JSON.stringify({ content: refusal.body.choices[0].message.content, outputTokens: 12 }))
    passADay({ machine, state })
    json(await dream(machine, ['run', '--night', night]))
    assertRetried({ machine, batchId: batch.id })
  })
})

// A main thread that starts one implementation delegate, sends it follow-ups, and cancels it.
const delegateSession = ({ machine, id = 'parent', cwd = machine.personal, task = 'task-1', followUps }) => {
  const { at } = nightDates()
  const call = `toolu_delegate_${task}`
  // T3 Code names the node `node:<id>` in the result and `<id>` in the hand-back.
  const node = `delegated-task:command%3Amcp%3Aexample%3Adelegate-task%3A${task}`
  writeClaudeSession({ machine, id, cwd, rows: [
    claude.user({ text: 'Build the export', at: at(0) }),
    claude.tool({ name: 'mcp__t3-code__delegate_task', id: call, at: at(1), input: { role: 'implementation', title: 'Export', task: 'PLANTBRIEF build it' } }),
    claude.result({ toolUseId: call, at: at(1), text: JSON.stringify({ taskId: task, childThreadId: `thread-${task}`, childNodeId: `node:${node}`, providerInstanceId: 'codex' }) }),
    claude.user({ text: `Delegated task node:${node} (Export) [completed]:\nPLANTHANDBACK done`, at: at(2) }),
    ...followUps.map((message, index) => claude.tool({ name: 'mcp__t3-code__t3_thread_send', at: at(3 + index), input: { threadId: `thread-${task}`, message, mode: 'queue' } })),
    claude.tool({ name: 'mcp__t3-code__task_cancel', at: at(9), input: { taskId: task } }),
  ] })
}

test('a night counts delegates, follow-ups, and cancels from the parent, with no text in any file', async () => {
  await withEndpoint(undefined, async (endpoint) => {
    const machine = await setupMachine({ endpoint })
    delegateSession({ machine, followUps: ['PLANTFOLLOW cover the empty case too.', 'PLANTFOLLOW and the error path.'] })
    const { night, date } = nightDates()
    json(await dream(machine, ['run', '--night', night]))
    assert.ok(!endpoint.requests.some((body) => body.includes('PLANTFOLLOW')), 'a follow-up was sent')
    const rows = readLedger(machine).filter(({ kind }) => ['delegate', 'follow-up', 'delegate-cancel'].includes(kind))
    assert.deepEqual(rows.map(({ kind, afterHandback }) => [kind, afterHandback ?? null]), [['delegate', null], ['follow-up', true], ['follow-up', true], ['delegate-cancel', null]])
    const metrics = readFileSync(join(machine.guideRoot, 'dream', 'metrics.jsonl'), 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line))
    assert.deepEqual(metrics.find((row) => row.date === date).delegation, { delegates: { work: 1, review: 0 }, follow_ups: 2, with_follow_ups: 1, cancelled: 1, restarts: 0, sends_to_other_threads: 0 })
    assert.match(readFileSync(join(machine.guideRoot, 'dream', 'history.md'), 'utf8'), /^Delegates yesterday: 1 work, 1 with follow-ups \(2 follow-ups\), 1 cancelled\.$/mu)
    for (const file of filesUnder(join(machine.guideRoot, 'dream'))) {
      for (const plant of ['PLANTFOLLOW', 'PLANTBRIEF', 'PLANTHANDBACK']) assert.ok(!readFileSync(file, 'utf8').includes(plant), `${plant} in ${file}`)
    }
  })
})

const usageRow = ({ row, model = 'claude-opus-5-5', id, input = 10, output = 3 }) => ({
  ...row, message: { ...row.message, id, model, usage: { input_tokens: input, output_tokens: output, cache_read_input_tokens: 4, cache_creation_input_tokens: 2 } },
})

test('a Claude projects folder under a subagents directory still has main sessions', async () => {
  await withEndpoint(undefined, async (endpoint) => {
    const machine = await setupMachine({ endpoint })
    machine.env.CLAUDE_CONFIG_DIR = join(machine.home, 'subagents', 'claude')
    simpleSession({ machine })
    json(await dream(machine, ['run', '--night', nightDates().night]))
    assert.equal(readLedger(machine).find(({ kind }) => kind === 'session').sessionKind, 'interactive')
  })
})

test('an unusable guidance manifest leaves the last observation and the night intact', async () => {
  await withEndpoint(undefined, async (endpoint) => {
    const machine = await setupMachine({ endpoint })
    const { at, night } = nightDates()
    simpleSession({ machine })
    const observations = [{ at: Date.parse(at(-1)), revision: 'abcdef0' }]
    writeFileSync(join(machine.guideRoot, 'dream', 'state.json'), JSON.stringify({ ...readState(machine), guidanceObservations: observations }))
    const folder = join(machine.home, '.agents')
    mkdirSync(folder)
    const manifest = join(folder, '.filip-stack-host-config.json')
    writeFileSync(manifest, '{')
    const partial = json(await dream(machine, ['run', '--night', night]))
    const afterPartial = readState(machine).guidanceObservations
    renameSync(manifest, join(folder, 'partial'))
    symlinkSync(join(folder, 'partial'), manifest)
    const linked = json(await dream(machine, ['run', '--night', night]))
    assert.ok([partial, linked].every(({ results }) => results.every(({ failed }) => !failed)))
    assert.deepEqual(afterPartial, observations)
    assert.deepEqual(readState(machine).guidanceObservations, observations)
    assert.equal(readLedger(machine).find(({ kind }) => kind === 'session').guidance, 'abcdef0')
  })
})

test('session facts classify a Claude fork from its own opener and keep classifier eligibility', async () => {
  await withEndpoint(undefined, async (endpoint) => {
    const machine = await setupMachine({ endpoint })
    const { at, night } = nightDates()
    writeClaudeSession({ machine, id: 'fork', cwd: machine.personal, rows: [
      claude.user({ text: 'Please build the export', at: at(0), forkedFrom: { sessionId: 'original', messageUuid: 'opener' } }),
      claude.user({ text: 'Act as a reviewer.', at: at(1) }),
      usageRow({ row: claude.assistant({ text: 'Ready.', at: at(2) }), id: 'fork-response' }),
    ] })
    json(await dream(machine, ['run', '--night', night]))
    const row = readLedger(machine).find(({ kind }) => kind === 'session')
    assert.equal(row.sessionKind, 'delegate')
    assert.equal(row.typedPrompts, 0)
    assert.equal(row.models[0].output, 3)
    assert.equal(classifyRequests(endpoint).length, 1)
  })
})

test('session facts keep usage by model and kind, and a later night adds the next date without changing a measured one', async () => {
  await withEndpoint(undefined, async (endpoint) => {
    const machine = await setupMachine({ endpoint })
    const { at, date, night } = nightDates()
    const prior = '1111111'
    const applied = '2222222'
    mkdirSync(join(machine.home, '.agents'))
    writeFileSync(join(machine.home, '.agents', '.filip-stack-host-config.json'), JSON.stringify({ commit: applied, files: {} }))
    writeFileSync(join(machine.guideRoot, 'dream', 'state.json'), JSON.stringify({
      ...readState(machine), guidanceObservations: [{ at: Date.parse(at(0)), revision: prior }],
    }))
    const user = claude.user({ text: 'Please build the export', at: at(1) })
    const tool = usageRow({ row: claude.tool({ name: 'Read', input: { file_path: join(machine.personal, 'README.md') }, at: at(3) }), id: 'msg-1' })
    const answer = usageRow({ row: claude.assistant({ text: 'Ready.', at: at(4) }), id: 'msg-1' })
    const forkedFrom = { sessionId: 'original-session', messageUuid: 'original-row' }
    const copiedAnswer = usageRow({ row: claude.assistant({ text: 'Copied reply.', at: at(-4) }), id: 'copied-response', input: 1000 })
    const main = [{ ...copiedAnswer, forkedFrom }, user, tool, answer]
    const writeMain = (rows) => writeClaudeSession({ machine, id: 'with-tokens', cwd: machine.personal, rows })
    writeMain(main)
    writeClaudeSession({ machine, id: 'child', cwd: machine.work, rows: [
      claude.user({ text: '[T3 Code: the agent in T3 thread "parent" sent this message, not the user.]\n\nAct as a reviewer.', at: at(-2) }),
      usageRow({ row: claude.assistant({ text: 'Done.', at: at(-1) }), id: 'msg-2', input: 20 }),
    ] })
    writeClaudeSession({ machine, id: 'native', cwd: machine.personal, subagent: true, rows: [
      { ...usageRow({ row: claude.assistant({ text: 'Done.', at: at(6) }), id: 'msg-3', input: 30 }), isSidechain: true },
    ] })
    writeClaudeSession({ machine, id: 'outside', cwd: machine.outside, rows: [user] })
    const codexPath = writeCodexSession({ machine, id: 'without-tokens', cwd: machine.personal, at: at(1), items: [codex.user('Please add tests')] })
    const codexRows = readFileSync(codexPath, 'utf8')
    const codexEvent = (type, payload, minute) => ({ type, timestamp: at(minute), payload })
    const rollup = ({ input, cached, output }) => ({ input_tokens: input, cached_input_tokens: cached, output_tokens: output, total_tokens: input + output })
    const snapshot = (usage, minute) => codexEvent('event_msg', { type: 'token_count', info: { total_token_usage: rollup(usage) } }, minute)
    const tokenPath = writeCodexSession({ machine, id: 'codex-switch', cwd: machine.personal, at: at(2), items: [codex.user('Please review the export')] })
    const tokenRows = [
      codexEvent('turn_context', { model: 'gpt-6.2-sol' }, 2),
      snapshot({ input: 60, cached: 10, output: 6 }, 3),
      codexEvent('turn_context', { model: 'gpt-6.1-terra' }, 4),
      snapshot({ input: 60, cached: 10, output: 6 }, 5),
      snapshot({ input: 110, cached: 30, output: 11 }, 6),
    ]
    writeFileSync(tokenPath, readFileSync(tokenPath, 'utf8') + tokenRows.map((row) => JSON.stringify(row)).join('\n'))
    json(await dream(machine, ['run', '--night', night]))
    const sessions = () => readLedger(machine).filter(({ kind }) => kind === 'session')
    const findSession = (id) => sessions().find(({ session }) => session === createHash('sha256').update(id).digest('hex'))
    assert.equal(sessions().length, 5)
    assert.deepEqual(findSession('with-tokens').models, [{ model: 'claude-opus-5-5', input: 10, output: 3, cacheRead: 4, cacheWrite: 2 }])
    assert.deepEqual(findSession('codex-switch').models, [
      { model: 'gpt-6.1-terra', input: 30, output: 5, cacheRead: 20, cacheWrite: 0 },
      { model: 'gpt-6.2-sol', input: 50, output: 6, cacheRead: 10, cacheWrite: 0 },
    ])
    assert.deepEqual(findSession('without-tokens').models, [])
    assert.equal(findSession('with-tokens').guidance, prior)
    assert.equal(findSession('child').guidance, 'unknown')
    assert.equal(findSession('child').source, 'work')
    assert.equal(findSession('child').typedPrompts, 0)
    assert.equal(findSession('with-tokens').wallMinutes, 3)
    assert.equal(findSession('with-tokens').typedPrompts, 1)
    assert.equal(findSession('with-tokens').turns, 1)
    assert.equal(findSession('with-tokens').tools.file, 1)
    assert.match(findSession('with-tokens').repo, /^[a-f0-9]{64}$/u)
    assert.equal(readState(machine).guidanceObservations.at(-1).revision, applied)

    const mainId = findSession('with-tokens').id
    const measured = metricsOf(machine, date).sessions
    const nextNight = new Date(Date.parse(night) + 86400000).toISOString().slice(0, 10)
    writeMain([...main, usageRow({ row: claude.assistant({ text: 'The checks passed.', at: `${night}T09:00:00.000Z` }), model: 'claude-sonnet-5-5', id: 'msg-4' })])
    writeFileSync(codexPath, codexRows)
    json(await dream(machine, ['run', '--night', nextNight]))
    assert.equal(sessions().length, 6)
    const mainRows = sessions().filter(({ session }) => session === createHash('sha256').update('with-tokens').digest('hex'))
    assert.deepEqual(mainRows.map(({ date: day, guidance, models }) => [day, guidance, models.map(({ model }) => model)]), [[date, prior, ['claude-opus-5-5']], [night, prior, ['claude-sonnet-5-5']]])
    assert.equal(mainRows[0].id, mainId)
    assert.notEqual(mainRows[1].id, mainId)
    const block = metricsOf(machine, date).sessions
    assert.deepEqual(block, measured)
    assert.deepEqual(block.byKind, { interactive: 3, delegate: 2, scheduled: 0, 'agent-launched': 0, notice: 0, empty: 0 })
    assert.equal(block.byModel['claude-opus-5-5'].main.input, 10)
    assert.equal(block.byModel['claude-opus-5-5'].child.input, 50)
    assert.equal(block.byGuidance[prior].sessions, 4)
    assert.equal(block.byGuidance[prior].tokens, 179)
    assert.deepEqual(block.withoutTokens, { codex: 1 })
    assert.deepEqual(metricsOf(machine, night).sessions.byModel, { 'claude-sonnet-5-5': { main: { input: 10, output: 3, cacheRead: 4, cacheWrite: 2 }, child: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } } })
    const dashboard = readFileSync(join(machine.guideRoot, 'dream', 'dashboard.html'), 'utf8')
    assert.match(dashboard, /Where tokens go/u)
    assert.match(dashboard, /Guidance revisions/u)
    const beforeRerun = sessions()
    writeMain(main)
    json(await dream(machine, ['run', '--night', night]))
    assert.deepEqual(sessions(), beforeRerun)
  })
})

test('the ledger writer rejects every free-text field in a session row', async () => {
  await withEndpoint(undefined, async (endpoint) => {
    const { machine } = await simpleNight(endpoint)
    const path = join(machine.guideRoot, 'dream', 'ledger.jsonl')
    const before = readFileSync(path, 'utf8')
    const session = readLedger(machine).find(({ kind }) => kind === 'session')
    assert.ok(session)
    const model = { model: 'claude-opus-5-5', input: 1, output: 0, cacheRead: 0, cacheWrite: 0 }
    for (const invalid of [
      { ...session, prompt: 'PRIVATE' },
      { ...session, source: 'PRIVATE' },
      { ...session, guidance: 'PRIVATE' },
      { ...session, repo: 'PRIVATE' },
      { ...session, tools: { ...session.tools, PRIVATE: 1 } },
      { ...session, models: [{ ...model, text: 'PRIVATE' }] },
      { ...session, models: [{ ...model, model: 'claude-PRIVATE' }] },
      { ...session, models: [{ ...model, input: 'PRIVATE' }] },
    ]) {
      for (const write of [appendJsonl, rewriteJsonl]) {
        assert.throws(() => write({ path, rows: [invalid], root: machine.guideRoot }), /invalid session ledger row/u)
      }
    }
    for (const write of [appendJsonl, rewriteJsonl]) {
      let reads = 0
      const models = [model]
      Object.defineProperty(models, 0, { get: () => (++reads === 1 ? model : { ...model, text: 'PRIVATE' }) })
      assert.throws(() => write({ path, rows: [{ ...session, models }], root: machine.guideRoot }), /invalid session ledger row/u)
    }
    assert.equal(readFileSync(path, 'utf8'), before)
  })
})

test('session rows leave the exact classifier request bytes unchanged', async () => {
  await withEndpoint(undefined, async (endpoint) => {
    const first = await simpleNight(endpoint)
    const rows = readLedger(first.machine).filter(({ kind }) => kind === 'session')
    assert.equal(rows.length, 1)
    const second = await setupMachine({ endpoint })
    simpleSession({ machine: second })
    // The fixture generates prompt IDs, so repeat the exact same transcript from the first run.
    const source = filesUnder(join(first.machine.env.CLAUDE_CONFIG_DIR, 'projects'))[0]
    const destination = filesUnder(join(second.env.CLAUDE_CONFIG_DIR, 'projects'))[0]
    writeFileSync(destination, readFileSync(source, 'utf8').replaceAll(first.machine.personal, second.personal))
    rewriteJsonl({ path: join(second.guideRoot, 'dream', 'ledger.jsonl'), rows, root: second.guideRoot })
    json(await dream(second, ['run', '--night', first.night]))
    const requests = classifyRequests(endpoint)
    assert.equal(requests.length, 2)
    assert.deepEqual(Buffer.from(requests[0]), Buffer.from(requests[1]))
  })
})

// What a night measured for a date: its delegate rows and its metrics row's delegation block.
const delegationOf = (machine, date) => ({
  rows: readLedger(machine).filter(({ kind, date: day }) => ['delegate', 'follow-up', 'delegate-cancel', 'other-send'].includes(kind) && day === date),
  block: metricsOf(machine, date).delegation,
})
// Runs the night, then returns what it measured for its activity date.
const runAndMeasure = async (machine) => {
  const { night, date } = nightDates()
  json(await dream(machine, ['run', '--night', night]))
  return delegationOf(machine, date)
}

test('a delegate whose launch result came after midnight is not counted, and a later night adds no row for a measured or unmeasured date', async () => {
  await withEndpoint(undefined, async (endpoint) => {
    const machine = await setupMachine({ endpoint })
    const { night, date } = nightDates()
    const call = 'toolu_late'
    const rows = [
      claude.user({ text: 'Build the export', at: `${date}T23:59:00.000Z` }),
      claude.tool({ name: 'mcp__t3-code__delegate_task', id: call, at: `${date}T23:59:50.000Z`, input: { role: 'implementation', title: 'Export' } }),
      // Until the result comes, this send goes to no known delegate.
      claude.tool({ name: 'mcp__t3-code__t3_thread_send', at: `${date}T23:59:55.000Z`, input: { threadId: 'thread-late', message: 'Cover the empty case too.', mode: 'queue' } }),
    ]
    writeClaudeSession({ machine, id: 'late', cwd: machine.personal, rows })
    // A delegate of the date before, which no night measured.
    const unmeasured = new Date(Date.parse(`${date}T12:00:00Z`) - 86400000).toISOString().slice(0, 10)
    writeClaudeSession({ machine, id: 'unmeasured', cwd: machine.personal, rows: [
      claude.user({ text: 'Build the import', at: `${unmeasured}T10:00:00.000Z` }),
      claude.tool({ name: 'mcp__t3-code__delegate_task', id: 'toolu_unmeasured', at: `${unmeasured}T10:01:00.000Z`, input: { role: 'implementation', title: 'Import' } }),
      claude.result({ toolUseId: 'toolu_unmeasured', at: `${unmeasured}T10:01:00.000Z`, text: JSON.stringify({ taskId: 'task-unmeasured', childThreadId: 'thread-unmeasured' }) }),
    ] })
    const measured = await runAndMeasure(machine)
    assert.deepEqual(measured.rows.map(({ kind }) => kind), ['other-send'])
    const result = claude.result({ toolUseId: call, at: `${night}T00:00:05.000Z`, text: JSON.stringify({ taskId: 'task-late', childThreadId: 'thread-late' }) })
    writeClaudeSession({ machine, id: 'late', cwd: machine.personal, rows: [...rows, result] })
    json(await dream(machine, ['run', '--night', new Date(Date.parse(`${night}T12:00:00Z`) + 86400000).toISOString().slice(0, 10)]))
    assert.deepEqual(delegationOf(machine, date), measured)
    assert.deepEqual(readLedger(machine).filter(({ kind }) => kind === 'delegate'), [])
  })
})

test('a transcript last active before the date\'s window stays out of it after the file grows', async () => {
  await withEndpoint(undefined, async (endpoint) => {
    const machine = await setupMachine({ endpoint })
    const { date } = nightDates()
    const old = `${new Date(Date.parse(`${date}T12:00:00Z`) - 5 * 86400000).toISOString().slice(0, 10)}T12:00:00.000Z`
    const launch = claude.tool({ name: 'Agent', at: old, input: { subagent_type: 'reviewer', description: 'Review' } })
    // The delegate's result is only in the launcher, which was last written five days before the date.
    const launcherRows = [claude.user({ text: 'Review it', at: old }), launch, claude.result({ toolUseId: launch.message.content[0].id, at: old, text: 'Started.\nagentId: ag-1' })]
    const launcher = writeClaudeSession({ machine, id: 'launcher', cwd: machine.personal, rows: launcherRows })
    utimesSync(launcher, Date.parse(old) / 1000, Date.parse(old) / 1000)
    writeClaudeSession({ machine, id: 'fork', cwd: machine.personal, rows: [
      claude.user({ text: 'Review it', at: old }), launch,
      claude.user({ text: 'Check the docs too', at: `${date}T12:00:00.000Z` }),
      claude.tool({ name: 'SendMessage', at: `${date}T12:01:00.000Z`, input: { to: 'ag-1', message: 'Check the docs too' } }),
    ] })
    const measured = await runAndMeasure(machine)
    writeClaudeSession({ machine, id: 'launcher', cwd: machine.personal, rows: [...launcherRows, claude.user({ text: 'Later', at: new Date().toISOString() })] })
    assert.deepEqual(await runAndMeasure(machine), measured)
  })
})

test('a session over midnight gets a row for each date it has rows on, and a later night leaves the earlier date as measured', async () => {
  await withEndpoint(undefined, async (endpoint) => {
    const machine = await setupMachine({ endpoint })
    const { night, date } = nightDates()
    const next = new Date(Date.parse(`${night}T12:00:00Z`) + 86400000).toISOString().slice(0, 10)
    writeClaudeSession({ machine, id: 'over-midnight', cwd: machine.personal, rows: [
      claude.user({ text: 'Build the export', at: `${date}T23:50:00.000Z` }),
      usageRow({ row: claude.assistant({ text: 'Starting.', at: `${date}T23:55:00.000Z` }), id: 'msg-1' }),
      claude.user({ text: 'Add tests', at: `${night}T00:10:00.000Z` }),
      usageRow({ row: claude.assistant({ text: 'Added.', at: `${night}T00:15:00.000Z` }), id: 'msg-2', output: 5 }),
    ] })
    json(await dream(machine, ['run', '--night', night]))
    const sessions = () => readLedger(machine).filter(({ kind }) => kind === 'session')
    const [first] = sessions()
    const measured = metricsOf(machine, date).sessions
    json(await dream(machine, ['run', '--night', next]))
    assert.deepEqual(sessions().map(({ date: day, typedPrompts, models }) => [day, typedPrompts, models[0].output]), [[date, 1, 3], [night, 1, 5]])
    assert.deepEqual(sessions()[0], first)
    assert.notEqual(sessions()[1].id, first.id)
    assert.deepEqual(metricsOf(machine, date).sessions, measured)
  })
})

test('a send whose delegate changes after its date was measured leaves that date as first measured', async () => {
  await withEndpoint(undefined, async (endpoint) => {
    const machine = await setupMachine({ endpoint })
    const { night, date, at } = nightDates()
    const next = new Date(Date.parse(`${night}T12:00:00Z`) + 86400000).toISOString().slice(0, 10)
    const spawn = (id) => ({ type: 'function_call', namespace: 'collaboration', name: 'spawn_agent', arguments: JSON.stringify({ task_name: 'review', agent_type: 'reviewer', message: 'Review it.' }), call_id: id })
    const output = (id, path) => ({ type: 'function_call_output', call_id: id, output: JSON.stringify({ task_name: path }) })
    const send = { type: 'function_call', namespace: 'collaboration', name: 'send_message', arguments: JSON.stringify({ target: 'review', message: 'Check the tests too.' }), call_id: 'call_send' }
    // The second spawn's path comes back only after the first night.
    const items = [codex.user('Review the export'), spawn('call_first'), output('call_first', '/root/review'), spawn('call_second'), send]
    writeCodexSession({ machine, id: 'moved', cwd: machine.personal, at: at(0), items })
    const measured = await runAndMeasure(machine)
    assert.deepEqual(measured.rows.map(({ kind }) => kind).sort(), ['delegate', 'follow-up'])
    writeCodexSession({ machine, id: 'moved', cwd: machine.personal, at: at(0), items: [...items, output('call_second', '/root/fork/review')] })
    json(await dream(machine, ['run', '--night', next]))
    assert.deepEqual(delegationOf(machine, date), measured)
  })
})

test('a night adds no late delegate rows for a date before since', async () => {
  await withEndpoint(undefined, async (endpoint) => {
    const machine = await setupMachine({ endpoint })
    const { night, date } = nightDates()
    const next = (from) => new Date(Date.parse(`${from}T12:00:00Z`) + 86400000).toISOString().slice(0, 10)
    const launch = claude.tool({ name: 'mcp__t3-code__delegate_task', id: 'toolu_floor', at: `${date}T10:01:00.000Z`, input: { role: 'implementation', title: 'Export' } })
    writeClaudeSession({ machine, id: 'floor', cwd: machine.personal, rows: [claude.user({ text: 'Build the export', at: `${date}T10:00:00.000Z` }), launch] })
    json(await dream(machine, ['run', '--night', night]))
    const result = claude.result({ toolUseId: 'toolu_floor', at: `${night}T00:00:05.000Z`, text: JSON.stringify({ taskId: 'task-floor', childThreadId: 'thread-floor' }) })
    writeClaudeSession({ machine, id: 'floor', cwd: machine.personal, rows: [claude.user({ text: 'Build the export', at: `${date}T10:00:00.000Z` }), launch, result] })
    writeConfig({ machine, endpoint: endpoint.url, extra: { since: night } })
    json(await dream(machine, ['run', '--night', next(night)]))
    assert.deepEqual(readLedger(machine).filter(({ kind }) => kind === 'delegate'), [])
  })
})

test('a parent in a linked folder is read from its real folder: into work it is work, outside every source it is not read', async () => {
  await withEndpoint(undefined, async (endpoint) => {
    const machine = await setupMachine({ endpoint })
    mkdirSync(join(machine.work, 'repo'), { recursive: true })
    mkdirSync(machine.outside, { recursive: true })
    symlinkSync(join(machine.work, 'repo'), join(machine.personal, 'to-work'))
    symlinkSync(machine.outside, join(machine.personal, 'to-outside'))
    delegateSession({ machine, id: 'linked-work', cwd: join(machine.personal, 'to-work'), task: 'task-lw', followUps: ['Cover the empty case too.'] })
    delegateSession({ machine, id: 'linked-out', cwd: join(machine.personal, 'to-outside'), task: 'task-lo', followUps: ['Cover the empty case too.'] })
    json(await dream(machine, ['run', '--night', nightDates().night]))
    const rows = readLedger(machine).filter(({ kind }) => ['delegate', 'follow-up'].includes(kind))
    assert.deepEqual(rows.map(({ kind, source }) => [kind, source ?? null]), [['delegate', null], ['follow-up', 'work']])
  })
})

// Spends today's dispatches, all four by default, so nothing is sent until a day passes.
const spendToday = ({ machine, night, count = 4 }) => {
  const state = readState(machine)
  const spent = Array.from({ length: count }, (_, index) => ({ n: index + 1, night, at: new Date().toISOString(), bodyBytes: 1, maxTokens: 1, status: 'ok', outputTokens: 1 }))
  state.batches.spent = { id: 'spent', kind: 'classify', host: 'codex', date: night, night, items: [], dispatches: spent, status: 'skipped' }
  writeFileSync(join(machine.guideRoot, 'dream', 'state.json'), JSON.stringify(state))
}

// Tonight has a delegate and a typed prompt; yesterday's night is unfinished, with one typed
// prompt, so a run with no --night catches it up after tonight.
const catchUpMachine = async ({ endpoint }) => {
  const machine = await setupMachine({ endpoint })
  const { night, date, at } = nightDates()
  delegateSession({ machine, followUps: ['Cover the empty case too.'] })
  const earlier = new Date(Date.parse(at(0)) - 86400000).toISOString()
  writeClaudeSession({ machine, id: 'earlier', cwd: machine.personal, rows: [claude.user({ text: 'no, keep the old name CATCHUPOK', at: earlier })] })
  writeFileSync(join(machine.guideRoot, 'dream', 'state.json'), JSON.stringify({ ...readState(machine), firstNight: date }))
  return { machine, night, date }
}

// With no --night the job takes today from its own clock, so it shares this process's zone.
const runTonight = async (machine) => json(await dream(machine, ['run'], { env: { TZ: Intl.DateTimeFormat().resolvedOptions().timeZone } }))

test('a later run rewrites an earlier date whose delegation counts lag its ledger rows, or that has none yet', async () => {
  await withEndpoint(undefined, async (endpoint) => {
    const machine = await setupMachine({ endpoint })
    const { night, date } = nightDates()
    delegateSession({ machine, followUps: ['Cover the empty case too.', 'And the error path.'] })
    json(await dream(machine, ['run', '--night', night]))
    const metricsPath = join(machine.guideRoot, 'dream', 'metrics.jsonl')
    const delegationOf = () => readFileSync(metricsPath, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)).filter((row) => row.date === date).at(-1).delegation
    const row = JSON.parse(readFileSync(metricsPath, 'utf8').split('\n').filter(Boolean).at(-1))
    writeFileSync(metricsPath, `${JSON.stringify({ ...row, delegation: { ...row.delegation, follow_ups: 0 } })}\n`)
    const tomorrow = new Date(Date.parse(`${night}T12:00:00Z`) + 86400000).toISOString().slice(0, 10)
    json(await dream(machine, ['run', '--night', tomorrow]))
    assert.equal(delegationOf().follow_ups, 2)
    // A row written before delegation was counted.
    const { delegation, ...older } = readFileSync(metricsPath, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)).filter((entry) => entry.date === date).at(-1)
    writeFileSync(metricsPath, `${JSON.stringify(older)}\n`)
    json(await dream(machine, ['run', '--night', tomorrow]))
    assert.deepEqual(delegationOf(), delegation)
  })
})

test('on a two-night run, tonight\'s report is published once, after the catch-up night', async () => {
  // Whether a report was there for the prompt hook to claim while the catch-up request was in flight.
  let reportPath = null
  const claimable = []
  const respond = ({ parsed }) => {
    if (reportPath && JSON.stringify(parsed).includes('CATCHUPOK')) claimable.push(existsSync(reportPath))
    return null
  }
  await withEndpoint({ respond }, async (endpoint) => {
    const { machine, night } = await catchUpMachine({ endpoint })
    reportPath = join(machine.guideRoot, 'dream', 'report.json')
    await runTonight(machine)
    assert.deepEqual(claimable, [false], 'no report could be claimed during the catch-up night')
    const report = JSON.parse(readFileSync(join(machine.guideRoot, 'dream', 'report.json'), 'utf8'))
    assert.equal(report.night, night)
    assert.doesNotMatch(report.text, /wait/u)
    const history = readFileSync(join(machine.guideRoot, 'dream', 'history.md'), 'utf8')
    assert.equal(history.split(`## ${night}\n`).length - 1, 1, 'tonight has one history entry')
    assert.doesNotMatch(history.split(`## ${night}\n`)[1].split('## ')[0], /wait/u)
  })
})

// A two-night run whose catch-up night cannot write its run folder, so it fails.
const failingCatchUpMachine = async ({ endpoint }) => {
  const { machine, night, date } = await catchUpMachine({ endpoint })
  writeConfig({ machine, endpoint: endpoint.url, extra: { reportHour: 0 } })
  mkdirSync(join(machine.guideRoot, 'dream', 'runs'), { recursive: true })
  writeFileSync(join(machine.guideRoot, 'dream', 'runs', date), 'not a folder')
  return { machine, night, date }
}

test('a catch-up night that fails goes to the history, and tonight\'s one report says so', async () => {
  await withEndpoint(undefined, async (endpoint) => {
    const { machine, night, date } = await failingCatchUpMachine({ endpoint })
    const result = await runTonight(machine)
    assert.deepEqual(result.results.map((entry) => [entry.night, Boolean(entry.failed)]), [[night, false], [date, true]])
    const report = JSON.parse(readFileSync(join(machine.guideRoot, 'dream', 'report.json'), 'utf8'))
    assert.equal(report.night, night)
    assert.match(report.text, /^The run failed: the catch-up night of .+: /mu)
    const history = readFileSync(join(machine.guideRoot, 'dream', 'history.md'), 'utf8')
    assert.deepEqual([night, date].map((day) => history.split(`## ${day}\n`).length - 1), [1, 1])
  })
})

test('a run killed after a catch-up night fails leaves tonight\'s report, with that failure, for the next run', async () => {
  const faultEnv = (machine, crashAfter) => ({ TZ: Intl.DateTimeFormat().resolvedOptions().timeZone, FG_FAULT_ROOT: machine.guideRoot, FG_CRASH_AFTER: String(crashAfter) })
  let crashAfter
  await withEndpoint(undefined, async (endpoint) => {
    // A whole run, to find the state write that marks the catch-up night failed: the last one
    // between the failure's history write and tonight's.
    const { machine } = await failingCatchUpMachine({ endpoint })
    const { stderr } = await dream(machine, ['run'], { preload: faultPreload, env: faultEnv(machine, 100000) })
    const writes = [...stderr.matchAll(/^FG_WRITE (\d+) \w+ (.+)$/gmu)].map(([, n, path]) => ({ n: Number(n), path }))
    const [failed, tonight] = writes.filter(({ path }) => path.endsWith('history.md')).slice(-2).map(({ n }) => n)
    crashAfter = writes.findLast(({ n, path }) => n > failed && n < tonight && path.endsWith('state.json'))?.n
  })
  assert.ok(crashAfter, 'the failed catch-up night is saved before tonight\'s report')
  await withEndpoint(undefined, async (endpoint) => {
    const { machine, night } = await failingCatchUpMachine({ endpoint })
    assert.equal((await dream(machine, ['run'], { preload: faultPreload, env: faultEnv(machine, crashAfter) })).status, 86)
    assert.equal((await dream(machine, ['run', '--if-due'], { env: { TZ: Intl.DateTimeFormat().resolvedOptions().timeZone } })).status, 0)
    const report = JSON.parse(readFileSync(join(machine.guideRoot, 'dream', 'report.json'), 'utf8'))
    assert.equal(report.night, night)
    assert.match(report.text, /^The run failed: the catch-up night of .+: /mu)
  })
})

test('a run killed during the catch-up night leaves tonight\'s report for the next scheduled run to publish once', async () => {
  let child = null
  let killed = false
  const respond = ({ parsed }) => {
    if (child && JSON.stringify(parsed).includes('CATCHUPOK')) {
      killed = true
      child.kill('SIGKILL')
    }
    return null
  }
  await withEndpoint({ respond }, async (endpoint) => {
    const { machine, night } = await catchUpMachine({ endpoint })
    writeConfig({ machine, endpoint: endpoint.url, extra: { reportHour: 0 } })
    const env = { TZ: Intl.DateTimeFormat().resolvedOptions().timeZone }
    child = spawn(process.execPath, [fileURLToPath(new URL('skills/field-guide/scripts/field-guide-dream.mjs', fieldGuidePluginRoot)), 'run', '--if-due', '--guide-root', machine.guideRoot], { env: { ...machine.env, ...env } })
    const [, signal] = await once(child, 'close')
    child = null
    assert.deepEqual([signal, killed], ['SIGKILL', true])
    const reportPath = join(machine.guideRoot, 'dream', 'report.json')
    const historyEntries = () => readFileSync(join(machine.guideRoot, 'dream', 'history.md'), 'utf8').split(`## ${night}\n`).length - 1
    assert.equal((await dream(machine, ['run', '--if-due'], { env })).status, 0)
    const report = JSON.parse(readFileSync(reportPath, 'utf8'))
    assert.equal(report.night, night)
    assert.equal(historyEntries(), 1)
    assert.equal((await dream(machine, ['run', '--if-due'], { env })).status, 0)
    assert.equal(JSON.parse(readFileSync(reportPath, 'utf8')).id, report.id, 'the report is published once')
    assert.equal(historyEntries(), 1)
  })
})

test('a follow-up batch an earlier build queued is dropped and never sent, even under the current fingerprint', async () => {
  await withEndpoint(undefined, async (endpoint) => {
    const { machine, night } = await simpleNight(endpoint)
    const state = readState(machine)
    const [prompt] = Object.values(state.batches).filter(({ kind }) => kind === 'classify')
    const request = prompt.request.replace(/[^/]+$/u, 'legacy-follow-up.request.json')
    const body = { model: 'm', messages: [{ role: 'system', content: 'You classify follow-up messages' }, { role: 'user', content: JSON.stringify({ items: [{ id: 'follow-up:x', text: 'PLANTOLDFOLLOWUP' }] }) }] }
    writeFileSync(join(machine.guideRoot, 'dream', request), JSON.stringify(body))
    state.batches.legacy = { ...prompt, id: 'legacy', purpose: 'follow-up', request, items: [{ id: 'follow-up:x' }], dispatches: [], status: 'open' }
    passADay({ machine, state })
    const sent = endpoint.requests.length
    json(await dream(machine, ['run', '--night', night]))
    assert.equal(endpoint.requests.length, sent)
    assert.ok(!endpoint.requests.some((request) => request.includes('PLANTOLDFOLLOWUP')))
    assert.equal(readState(machine).batches.legacy.status, 'dropped')
    assert.equal(existsSync(join(machine.guideRoot, 'dream', request)), false)
  })
})

test('a batch built again after the config changes and changes back keeps its dispatches, so the day stays at four', async () => {
  await withEndpoint({ respond: () => ({ status: 500, body: { error: 'down' } }) }, async (endpoint) => {
    const machine = await setupMachine({ endpoint })
    simpleSession({ machine })
    const { night } = nightDates()
    spendToday({ machine, night, count: 3 })
    const run = async (extra) => {
      writeConfig({ machine, endpoint: endpoint.url, extra })
      json(await dream(machine, ['run', '--night', night]))
    }
    await run({})
    assert.equal(endpoint.requests.length, 1, 'the one dispatch left today')
    await run({ since: '2000-01-01' })
    await run({})
    assert.equal(endpoint.requests.length, 1, 'no fifth request today')
  })
})

test('a batch pruned for age keeps today\'s dispatches counted until the day ends', async () => {
  await withEndpoint(undefined, async (endpoint) => {
    const machine = await setupMachine({ endpoint })
    const { night } = nightDates()
    // Four dispatches sent today, for a batch of a night older than the 14 kept.
    spendToday({ machine, night: new Date(Date.parse(`${night}T12:00:00Z`) - 20 * 86400000).toISOString().slice(0, 10) })
    json(await dream(machine, ['run', '--night', night]))
    json(await dream(machine, ['probe']))
    assert.equal(endpoint.requests.length, 0, 'no fifth request today')
  })
})

test('a failed batch is sent once more in halves, then each failed half is closed as skipped and reported', async () => {
  await withEndpoint({ respond: () => ({ status: 500, body: { error: 'down' } }) }, async (endpoint) => {
    const { machine, night } = await simpleNight(endpoint)
    const state = readState(machine)
    const batch = Object.values(state.batches).find(({ retryOf }) => !retryOf)
    assert.deepEqual([batch.status, batch.dispatches.map(({ status }) => status)], ['split', ['failed']])
    assert.deepEqual(halvesOf({ state, batchId: batch.id }).map(({ status, dispatches }) => [status, dispatches.map(({ status: sent }) => sent)]), [['skipped', ['failed']], ['skipped', ['failed']]])
    json(await dream(machine, ['run', '--night', night]))
    assert.equal(endpoint.requests.length, 3)
    assert.match(readFileSync(join(machine.guideRoot, 'dream', 'history.md'), 'utf8'), /2 eligible prompts not scored/u)
  })
})

test('a reply over max_tokens or over the byte ceiling is rejected, counted, and makes the provider report-only', async () => {
  for (const respond of [
    () => ({ body: { choices: [{ message: { content: '{"items":[]}' } }], usage: { completion_tokens: 9000 } } }),
    // A reply within max_tokens and with usage, but longer than the byte ceiling.
    () => ({ body: { choices: [{ message: { content: 'x'.repeat(70 * 1024) } }], usage: { completion_tokens: 12 } } }),
  ]) {
    await withEndpoint({ respond }, async (endpoint) => {
      const { machine, night } = await simpleNight(endpoint)
      const state = readState(machine)
      assert.equal(state.providers.claude.ok, false)
      assert.deepEqual(allDispatches(state).map(({ status }) => status), ['over-cap'])
      assert.equal(readLedger(machine).filter(({ kind }) => kind === 'prompt').length, 0)
      assert.equal(JSON.parse(readFileSync(join(machine.guideRoot, 'dream', 'metrics.jsonl'), 'utf8').trim().split('\n').at(-1)).model.over_cap, 1)
      json(await dream(machine, ['run', '--night', night]))
      assert.equal(endpoint.requests.length, 1, 'a report-only provider gets no request')
    })
  }
})

test('a kill at any write never sends a dispatch without its reservation, never charges one twice, and recovers', async () => {
  const counting = await startEndpoint()
  let writes
  try {
    const machine = await setupMachine({ endpoint: counting })
    simpleSession({ machine })
    const result = await dream(machine, ['run', '--night', nightDates().night], { preload: faultPreload, env: { FG_FAULT_ROOT: machine.guideRoot, FG_CRASH_AFTER: '100000' } })
    writes = (result.stderr.match(/^FG_WRITE /gmu) ?? []).length
  } finally {
    await counting.close()
  }
  assert.ok(writes > 5, `the run made ${writes} writes`)
  for (let crashAfter = 1; crashAfter <= writes; crashAfter += 1) {
    await withEndpoint(undefined, async (endpoint) => {
      const machine = await setupMachine({ endpoint })
      simpleSession({ machine })
      const { night } = nightDates()
      const crashed = await dream(machine, ['run', '--night', night], { preload: faultPreload, env: { FG_FAULT_ROOT: machine.guideRoot, FG_CRASH_AFTER: String(crashAfter) } })
      assert.equal(crashed.status, 86, `crash ${crashAfter}`)
      const sentBeforeRecovery = endpoint.requests.length
      const reserved = existsSync(join(machine.guideRoot, 'dream', 'state.json')) ? allDispatches(readState(machine)).length : 0
      assert.ok(sentBeforeRecovery <= reserved, `crash ${crashAfter}: a request was sent without a durable reservation`)
      const stored = filesUnder(join(machine.guideRoot, 'dream', 'runs')).some((path) => path.endsWith('.response.json'))
      json(await dream(machine, ['run', '--night', night]))
      json(await dream(machine, ['run', '--night', night]))
      if (stored) assert.equal(endpoint.requests.length, sentBeforeRecovery, `crash ${crashAfter}: a stored result was requested again`)
      const state = readState(machine)
      const dispatches = allDispatches(state)
      assert.ok(endpoint.requests.length <= dispatches.length, `crash ${crashAfter}: requests ${endpoint.requests.length}, dispatches ${dispatches.length}`)
      assert.ok(dispatches.length - endpoint.requests.length <= 1, `crash ${crashAfter}: a dispatch was charged twice`)
      for (const batch of Object.values(state.batches)) {
        assert.ok(batch.dispatches.length <= 2, `crash ${crashAfter}: a batch got more than two dispatches`)
        assert.notEqual(batch.status, 'open', `crash ${crashAfter}: a batch stayed open`)
      }
      const ids = readLedger(machine).map(({ id }) => id)
      assert.equal(new Set(ids).size, ids.length, `crash ${crashAfter}: duplicate ledger rows`)
      assert.equal(state.days[night].status, 'finished')
    })
  }
})

const runHook = ({ machine, prompt, agentId }) => {
  const result = spawnSync(process.execPath, [hookScript], {
    input: JSON.stringify({ hook_event_name: 'UserPromptSubmit', session_id: `s-${prompt.length}-${agentId ?? ''}`, cwd: machine.personal, prompt, ...(agentId ? { agent_id: agentId } : {}) }),
    encoding: 'utf8',
    env: { ...machine.env, CLAUDE_PLUGIN_ROOT: fileURLToPath(fieldGuidePluginRoot), PLUGIN_ROOT: '' },
  })
  assert.equal(result.status, 0, result.stderr)
  return JSON.parse(result.stdout)
}

test('the morning report is offered once, on a typed main-thread prompt, and stays in history', async () => {
  await withEndpoint(undefined, async (endpoint) => {
    const machine = await setupMachine({ endpoint })
    simpleSession({ machine })
    const { night } = nightDates()
    const [{ text }] = json(await dream(machine, ['run', '--night', night])).results
    assert.match(text, /^Field Guide, night of .+\. Nothing was changed\.\nProposed: 1 capture\./u)
    assert.match(text, /History: ~\/\.field-guide\/dream\/history\.md/u)
    assert.equal(runHook({ machine, prompt: '[T3 Code: scheduled task "x" sent this prompt, not the user typing in this chat.]\nrun' }).systemMessage, undefined)
    assert.equal(runHook({ machine, prompt: 'Fix the bug', agentId: 'child-1' }).systemMessage, undefined)
    assert.equal(runHook({ machine, prompt: 'Fix the bug' }).systemMessage, text)
    assert.equal(runHook({ machine, prompt: 'Another prompt' }).systemMessage, undefined)
    assert.ok(readFileSync(join(machine.guideRoot, 'dream', 'history.md'), 'utf8').includes(text))
    const report = await runCli({ machine, script: fieldGuideScript, args: ['report', '--guide-root', machine.guideRoot] })
    assert.equal(report.status, 0, report.stderr)
    assert.ok(report.stdout.includes(text))
  })
})

test('a run that fails is reported and marked failed', async () => {
  const machine = createMachine()
  writeConfig({ machine })
  await initGuide(machine)
  mkdirSync(join(machine.guideRoot, 'dream', 'ledger.jsonl'), { recursive: true })
  const { night } = nightDates()
  const result = json(await dream(machine, ['run', '--night', night]))
  assert.ok(result.results[0].failed)
  assert.match(readFileSync(join(machine.guideRoot, 'dream', 'history.md'), 'utf8'), /The run failed: /u)
  assert.equal(readState(machine).days[night].status, 'failed')
})

test('the timer finishes today first, catches up one night of the last three, and skips older ones', async () => {
  const machine = createMachine()
  writeConfig({ machine })
  await initGuide(machine)
  const saved = { ...process.env }
  Object.assign(process.env, { CLAUDE_CONFIG_DIR: machine.env.CLAUDE_CONFIG_DIR, CODEX_HOME: machine.env.CODEX_HOME })
  try {
    const { runJob } = await import('../../plugins/field-guide/skills/field-guide/scripts/dream-night.mjs')
    const day = (offset) => new Date(Date.UTC(2026, 11, 10 + offset)).toISOString().slice(0, 10)
    mkdirSync(join(machine.guideRoot, 'dream'), { recursive: true })
    writeFileSync(join(machine.guideRoot, 'dream', 'state.json'), JSON.stringify({ schemaVersion: 1, days: {}, batches: {}, providers: {}, firstNight: day(-6) }))
    const at = (offset, hour) => new Date(2026, 11, 10 + offset, hour).getTime()
    assert.deepEqual(await runJob({ guideRoot: machine.guideRoot, ifDue: true, now: at(0, 2) }), { status: 'not-due' })
    const first = await runJob({ guideRoot: machine.guideRoot, ifDue: true, now: at(0, 4) })
    assert.deepEqual(first.results.map(({ night }) => night), [day(0), day(-3)])
    const days = readState(machine).days
    assert.deepEqual(Object.keys(days).sort(), [day(-6), day(-5), day(-4), day(-3), day(0)])
    assert.deepEqual([day(-6), day(-5), day(-4)].map((night) => days[night].status), ['skipped', 'skipped', 'skipped'])
    assert.match(first.results[0].text, /Skipped: Dec 4, Dec 5, Dec 6 \(older than 3 days\)\./u)
    assert.match(first.results[0].text, /Reviews last week: not measured \(no nights recorded that week\)\./u, 'a week the job never read is not reported as zero')
    assert.deepEqual(await runJob({ guideRoot: machine.guideRoot, ifDue: true, now: at(0, 5) }), { status: 'not-due' })
    const report = JSON.parse(readFileSync(join(machine.guideRoot, 'dream', 'report.json'), 'utf8'))
    assert.equal(report.night, day(0), 'the catch-up night does not replace today\'s report')
  } finally {
    // Replacing process.env would detach it from the real environment that os.homedir() reads.
    for (const key of ['CLAUDE_CONFIG_DIR', 'CODEX_HOME']) {
      if (saved[key] === undefined) delete process.env[key]
      else process.env[key] = saved[key]
    }
  }
})

test('install copies the runner and writes units that point only at it; uninstall removes both', { skip: process.platform !== 'linux' }, async () => {
  const machine = createMachine()
  // The install shell's PATH holds a checkout's tool folder and a scratch folder; neither may reach the unit.
  const shellPath = [join(machine.root, 'checkout', 'node_modules', '.bin'), join(machine.root, 'scratch'), machine.env.PATH].join(':')
  const installed = json(await dream(machine, ['install', '--no-enable'], { env: { PATH: shellPath } }))
  const unitDir = join(machine.env.XDG_CONFIG_HOME, 'systemd', 'user')
  const service = readFileSync(join(unitDir, 'field-guide-nightly.service'), 'utf8')
  const timer = readFileSync(join(unitDir, 'field-guide-nightly.timer'), 'utf8')
  assert.ok(installed.installed)
  assert.ok(service.includes(`"${process.execPath}"`))
  assert.ok(service.includes(join(machine.guideRoot, 'runner', 'scripts', 'field-guide-dream.mjs')))
  assert.ok(!service.includes(repoPath), 'the unit never points at the checkout')
  assert.ok(!service.includes('node_modules') && !service.includes(join(machine.root, 'scratch')), 'the timer PATH holds no folder from the install shell')
  assert.ok(service.includes(machine.bin), 'the timer PATH holds the folder with gh')
  assert.match(timer, /OnCalendar=hourly\nPersistent=true/u)
  const copied = spawnSync(process.execPath, [join(machine.guideRoot, 'runner', 'scripts', 'field-guide-dream.mjs'), 'status', '--guide-root', machine.guideRoot], { encoding: 'utf8', env: machine.env })
  assert.equal(copied.status, 0, copied.stderr)
  assert.equal(existsSync(machine.stubLog), false, '--no-enable runs no systemctl')
  json(await dream(machine, ['install']))
  assert.match(readFileSync(machine.stubLog, 'utf8'), /systemctl --user daemon-reload\nsystemctl --user enable --now field-guide-nightly\.timer/u)
  json(await dream(machine, ['uninstall']))
  assert.equal(existsSync(join(unitDir, 'field-guide-nightly.service')), false)
  assert.equal(existsSync(join(machine.guideRoot, 'runner')), false)
  assert.deepEqual(json(await dream(machine, ['install', '--if-installed'])), { installed: false })
  assert.equal(existsSync(join(machine.guideRoot, 'runner')), false)
})

test('a refresh of an installed unit keeps the guide root it was installed with', { skip: process.platform !== 'linux' }, async () => {
  const machine = createMachine()
  const custom = join(machine.root, 'guide elsewhere')
  const unit = join(machine.env.XDG_CONFIG_HOME, 'systemd', 'user', 'field-guide-nightly.service')
  const runner = join(custom, 'runner', 'scripts')
  mkdirSync(join(unit, '..'), { recursive: true })
  // The old unit had only the nightly command.
  writeFileSync(unit, `[Service]\nType=oneshot\nExecStart="${process.execPath}" "${join(runner, 'field-guide-dream.mjs')}" "run" "--if-due" "--guide-root" "${custom}"\n`)
  json(await dream(machine, ['install', '--if-installed', '--no-enable']))
  const service = readFileSync(unit, 'utf8')
  assert.deepEqual(service.split('\n').filter((line) => line.startsWith('ExecStart=')), [
    `ExecStart=-"${process.execPath}" "${join(runner, 'field-guide.mjs')}" "sync" "--guide-root" "${custom}"`,
    `ExecStart="${process.execPath}" "${join(runner, 'field-guide-dream.mjs')}" "run" "--if-due" "--guide-root" "${custom}"`,
  ])
  assert.equal(existsSync(join(machine.guideRoot, 'runner')), false, 'no runner copy under the default guide root')
  const sync = await runCli({ machine, script: join(runner, 'field-guide.mjs'), args: ['sync', '--guide-root', custom] })
  assert.deepEqual(json(sync).result, { configured: false })
  assert.equal(existsSync(join(custom, 'sync-state.json')), false)
})

test('the launchd agent passes paths literally and runs nightly after its sync process fails', async () => {
  const machine = createMachine()
  const custom = join(machine.root, `guide "'& $(touch injected) $HOME`)
  const originalHome = process.env.HOME
  process.env.HOME = machine.home
  let installed
  try {
    await install({ guideRoot: custom, platform: 'darwin', enable: false })
    installed = await install({ guideRoot: machine.guideRoot, platform: 'darwin', enable: false, ifInstalled: true })
  } finally {
    if (originalHome === undefined) delete process.env.HOME
    else process.env.HOME = originalHome
  }
  const parsed = spawnSync('python3', ['-c', 'import json, plistlib, sys; print(json.dumps(plistlib.load(open(sys.argv[1], "rb"))))', installed.units[0]], { encoding: 'utf8' })
  const plist = json(parsed)
  assert.equal(plist.StartInterval, 3600)
  const runner = join(installed.runner, 'scripts')
  for (const [script, code] of [['field-guide.mjs', 7], ['field-guide-dream.mjs', 0]]) {
    writeFileSync(join(runner, script), `console.log(JSON.stringify(process.argv.slice(2))); process.exitCode = ${code}\n`)
  }
  const [program, ...args] = plist.ProgramArguments
  const run = spawnSync(program, args, { cwd: machine.root, encoding: 'utf8' })
  assert.equal(run.status, 0, run.stderr)
  assert.deepEqual(run.stdout.trim().split('\n').map((line) => JSON.parse(line)), [
    ['sync', '--guide-root', custom],
    ['run', '--if-due', '--guide-root', custom],
  ])
  assert.equal(existsSync(join(machine.root, 'injected')), false)
})

test('install stages the shipped hub UI with the runner scripts and replaces it on refresh', { skip: process.platform !== 'linux' }, async () => {
  const machine = createMachine()
  const shipped = fileURLToPath(new URL('hub/ui/', fieldGuidePluginRoot))
  json(await dream(machine, ['install', '--no-enable']))
  const ui = join(machine.guideRoot, 'runner', 'hub-ui')
  const manifest = readFileSync(join(shipped, 'manifest.json'))
  assert.deepEqual(readFileSync(join(ui, 'manifest.json')), manifest)
  for (const name of Object.keys(JSON.parse(manifest).files)) {
    assert.deepEqual(readFileSync(join(ui, name)), readFileSync(join(shipped, name)), name)
  }
  // A runner changed after install is refused as a rollback target until its receipt is removed.
  writeFileSync(join(ui, 'obsolete'), '')
  assert.match((await dream(machine, ['install', '--if-installed', '--no-enable'])).stderr, /no longer matches setup\.json/u)
  rmSync(join(machine.guideRoot, 'setup.json'))
  json(await dream(machine, ['install', '--if-installed', '--no-enable']))
  assert.equal(existsSync(join(ui, 'obsolete')), false)
  assert.deepEqual(readFileSync(join(ui, 'manifest.json')), manifest)

  // The runner's scripts sit outside the plugin, so they have no adjacent bundle to copy.
  const script = join(machine.guideRoot, 'runner', 'scripts', 'field-guide-dream.mjs')
  const withoutUi = join(machine.root, 'guide-without-ui')
  json(await runCli({ machine, script, args: ['install', '--no-enable', '--guide-root', withoutUi] }))
  assert.equal(existsSync(join(withoutUi, 'runner', 'hub-ui')), false)
})

test('a scheduled run prints one status line; the report and error detail stay under the guide', async () => {
  await withEndpoint(undefined, async (endpoint) => {
    const machine = await setupMachine({ endpoint })
    simpleSession({ machine })
    writeConfig({ machine, endpoint: endpoint.url, extra: { reportHour: 0 } })
    const ran = await runCli({ machine, args: ['run', '--if-due', '--guide-root', machine.guideRoot] })
    assert.equal(ran.status, 0, ran.stderr)
    assert.match(ran.stdout, /^field-guide nightly: \d{4}-\d{2}-\d{2} done\n$/u)
    writeFileSync(join(machine.guideRoot, 'config.json'), JSON.stringify({ dream: { sources: 'not a list' } }))
    const failed = await runCli({ machine, args: ['run', '--if-due', '--guide-root', machine.guideRoot] })
    assert.equal(failed.status, 1)
    assert.equal(failed.stderr, 'field-guide nightly: failed; see dream/last-error.txt under the guide root\n')
    assert.match(readFileSync(join(machine.guideRoot, 'dream', 'last-error.txt'), 'utf8'), /sources must be a list/u)
  })
})

test('a body built before the since date changed is dropped and never sent', async () => {
  await withEndpoint(undefined, async (endpoint) => {
    const { machine, night } = await busyNight({ endpoint })
    const unsent = Object.values(readState(machine).batches).filter(({ status }) => status === 'open')
    assert.equal(unsent.length, 2)
    writeConfig({ machine, endpoint: endpoint.url, extra: { since: night } })
    json(await dream(machine, ['run', '--night', night]))
    const state = readState(machine)
    for (const { id, request } of unsent) {
      assert.equal(state.batches[id].status, 'dropped', id)
      assert.equal(existsSync(join(machine.guideRoot, 'dream', request)), false, request)
    }
    passADay({ machine, state })
    json(await dream(machine, ['run', '--night', night]))
    assert.equal(endpoint.requests.length, 4, 'nothing from before the since date is sent')
  })
})

test('a run refuses a dream folder that resolves outside the guide root', async () => {
  await withEndpoint(undefined, async (endpoint) => {
    const machine = await setupMachine({ endpoint })
    const outside = join(machine.root, 'outside-dream')
    mkdirSync(outside)
    rmSync(join(machine.guideRoot, 'dream'), { recursive: true, force: true })
    symlinkSync(outside, join(machine.guideRoot, 'dream'))
    simpleSession({ machine })
    const result = await dream(machine, ['run', '--night', nightDates().night])
    assert.equal(result.status, 1)
    assert.match(result.stderr, /dream folder resolves outside the guide root/u)
    assert.deepEqual(readdirSync(outside), [], 'nothing was written through the link')
    assert.equal(endpoint.requests.length, 0)
  })
})

test('a run refuses a night folder that resolves outside the guide root, before writing into it', async () => {
  await withEndpoint(undefined, async (endpoint) => {
    const machine = await setupMachine({ endpoint })
    const outside = join(machine.root, 'outside-night')
    mkdirSync(outside)
    const { night } = nightDates()
    mkdirSync(join(machine.guideRoot, 'dream', 'runs'), { recursive: true })
    symlinkSync(outside, join(machine.guideRoot, 'dream', 'runs', night))
    simpleSession({ machine })
    const [result] = json(await dream(machine, ['run', '--night', night])).results
    assert.match(result.failed, /dream folder resolves outside the guide root/u)
    assert.deepEqual(readdirSync(outside), [], 'nothing was written through the link')
    assert.equal(endpoint.requests.length, 0)
  })
})

test('a run deletes nothing through a claims folder that resolves outside the guide root', async () => {
  await withEndpoint(undefined, async (endpoint) => {
    const machine = await setupMachine({ endpoint })
    const outside = join(machine.root, 'outside-claims')
    mkdirSync(outside)
    const keep = join(outside, 'keep.txt')
    writeFileSync(keep, 'outside')
    const old = new Date(Date.now() - 60 * 86400000)
    utimesSync(keep, old, old)
    symlinkSync(outside, join(machine.guideRoot, 'dream', 'claims'))
    const result = await dream(machine, ['run', '--night', nightDates().night])
    assert.ok(existsSync(keep), 'the outside file survives')
    assert.match(result.stdout + result.stderr, /dream folder resolves outside the guide root/u)
  })
})

test('dropping a stale body deletes nothing through a night folder that resolves outside the guide root', async () => {
  await withEndpoint(undefined, async (endpoint) => {
    const { machine, night } = await busyNight({ endpoint })
    const runs = join(machine.guideRoot, 'dream', 'runs')
    const outside = join(machine.root, 'outside-runs')
    renameSync(join(runs, night), outside)
    symlinkSync(outside, join(runs, night))
    const before = readdirSync(outside).sort()
    denyInFirstSource({ machine, term: 'Initech' })
    const tomorrow = new Date(Date.parse(`${night}T12:00:00Z`) + 86400000).toISOString().slice(0, 10)
    const [result] = json(await dream(machine, ['run', '--night', tomorrow])).results
    assert.deepEqual(readdirSync(outside).sort(), before, 'the outside files survive')
    assert.match(result.failed, /dream folder resolves outside the guide root/u)
  })
})

test('metrics import loads audit files as dashed audit rows and replaces them on a second import', async () => {
  const machine = createMachine()
  const local = join(machine.root, 'metrics-a.json')
  const mac = join(machine.root, 'metrics-b.json')
  writeFileSync(local, JSON.stringify({ machine: 'machine a', weeks: [{ week: '2026-W45', user_prompts: 81, durable: 4 }] }))
  writeFileSync(mac, JSON.stringify({ machine: 'machine b', weeks: [{ week: '2026-10-19', user_prompts: 30, durable: 3 }, { week: '2026-10-26', user_prompts: 20, durable: 1 }] }))
  assert.deepEqual(json(await dream(machine, ['metrics', 'import', local, mac])), { rows: 3, machines: ['machine a', 'machine b'] })
  json(await dream(machine, ['metrics', 'import', local]))
  const rows = readFileSync(join(machine.guideRoot, 'dream', 'metrics.jsonl'), 'utf8').trim().split('\n').map((line) => JSON.parse(line))
  assert.deepEqual(rows.map(({ instrument, week, machine: label }) => [instrument, week, label]).sort(), [['audit', '2026-W43', 'machine b'], ['audit', '2026-W44', 'machine b'], ['audit', '2026-W45', 'machine a']])
})

test('escaped fixes come from gh for reviewed PRs, and a missing gh leaves them unmeasured', async () => {
  const machine = createMachine()
  writeConfig({ machine })
  await initGuide(machine)
  const { night, at, date } = nightDates()
  const lastWeek = new Date(Date.parse(`${date}T10:00:00Z`) - 7 * 86400000)
  const lastWeekAt = (minutes) => new Date(lastWeek.getTime() + minutes * 60000).toISOString()
  writeClaudeSession({
    machine, id: 'review', cwd: machine.personal, rows: [
      claude.user({ text: 'Ship it', at: lastWeekAt(0) }),
      claude.tool({ id: 'toolu_review1', name: 'mcp__t3-code__delegate_task', input: { title: 'sol-loop example/app#10 round 1', task: 'Review example/app#10, round 1', target: { model: 'gpt-6.2-sol' } }, at: lastWeekAt(1) }),
      claude.user({ text: '<task-notification>\n<tool-use-id>toolu_review1</tool-use-id>\nB1 [blocker] README still describes the old flag; docs stale\nVERDICT: CHANGES', at: lastWeekAt(2) }),
      claude.user({ text: 'Thanks', at: at(0) }),
    ],
  })
  // The run reads the review from last week's transcript only when its file changed since then.
  const runFor = async (ghFixture) => {
    const reviewDate = lastWeek.toISOString().slice(0, 10)
    const dayBefore = (value) => new Date(Date.parse(`${value}T12:00:00Z`) + 86400000).toISOString().slice(0, 10)
    json(await dream(machine, ['run', '--night', dayBefore(reviewDate)], { env: ghFixture ? { GH_FIXTURE: ghFixture } : {} }))
    json(await dream(machine, ['run', '--night', night], { env: ghFixture ? { GH_FIXTURE: ghFixture } : {} }))
    return JSON.parse(readFileSync(join(machine.guideRoot, 'dream', 'review-value.json'), 'utf8'))
  }
  assert.equal((await runFor(null)).escaped.status, 'unmeasured')
  assert.match(readFileSync(join(machine.guideRoot, 'dream', 'history.md'), 'utf8'), /escaped fixes not measured/u)
  const merged = new Date(lastWeek.getTime() + 3600000).toISOString()
  const fixture = join(machine.root, 'prs.json')
  writeFileSync(fixture, JSON.stringify([
    { number: 10, title: 'feat: flag', mergedAt: merged, files: [{ path: 'README.md' }], labels: [] },
    { number: 11, title: 'fix: flag docs', mergedAt: new Date(Date.parse(merged) + 86400000).toISOString(), files: [{ path: 'README.md' }], labels: [] },
  ]))
  const value = await runFor(fixture)
  assert.equal(value.escaped.status, 'measured')
  assert.deepEqual(value.escaped.weeks.map(({ reviewedPrs, escapedFixes }) => [reviewedPrs, escapedFixes]), [[1, 1]])
  assert.match(readFileSync(machine.stubLog, 'utf8'), /gh pr list -R example\/app --state merged/u)
  assert.ok(statSync(join(machine.guideRoot, 'dream', 'dashboard.html')).size > 0)
})

// A machine whose config starts at `since`, with one session of two typed prompts on `date`.
const backfillMachine = async ({ endpoint, since, date }) => {
  const machine = createMachine()
  writeConfig({ machine, endpoint: endpoint.url, extra: { since } })
  await initGuide(machine)
  markProbed(machine)
  const at = (minutes) => new Date(Date.parse(`${date}T10:00:00Z`) + minutes * 60000).toISOString()
  writeClaudeSession({ machine, id: `early-${date}`, cwd: machine.personal, rows: [
    claude.user({ text: 'Add a button', at: at(0) }), claude.assistant({ text: 'Added.', at: at(1) }), claude.user({ text: 'no, explain simply', at: at(2) }),
  ] })
  return machine
}
const daysBack = (days) => localDate(new Date(Date.now() - days * 86400000))

test('backfill scores a date before since and writes its metrics row, with no session, delegate, or review rows; a rerun sends nothing', async () => {
  await withEndpoint(undefined, async (endpoint) => {
    const early = daysBack(4)
    const machine = await backfillMachine({ endpoint, since: daysBack(1), date: early })
    const result = json(await dream(machine, ['backfill', '--from', early, '--to', early]))
    assert.deepEqual(result.dates, [{ date: early, eligible: 2, scored: 2, waiting: 0 }])
    assert.equal(classifyRequests(endpoint).length, 1)
    const rows = readLedger(machine).filter(({ date }) => date === early)
    assert.deepEqual(rows.map(({ kind }) => kind), ['prompt', 'prompt'])
    const row = metricsOf(machine, early)
    assert.deepEqual([row.eligible_prompts, row.scored_prompts, row.corrections, Object.hasOwn(row, 'escaped'), row.backfilled], [2, 2, 1, false, true])
    const exported = JSON.parse(readFileSync(join(machine.guideRoot, 'analytics-export.json'), 'utf8'))
    assert.deepEqual(exported.days.map(({ date, scoredPrompts }) => [date, scoredPrompts]), [[early, 2]])
    assert.match(readFileSync(join(machine.guideRoot, 'dream', 'dashboard.html'), 'utf8'), /Field Guide/u)
    json(await dream(machine, ['backfill', '--from', early, '--to', early]))
    assert.equal(endpoint.requests.length, 1, 'a rerun sent a request')
    assert.equal(readLedger(machine).length, 2)
  })
})

test('backfill keeps within today\'s cap unless --max-dispatches raises it, and the nightly leaves its batches to it', async () => {
  await withEndpoint(undefined, async (endpoint) => {
    const early = daysBack(4)
    const machine = await backfillMachine({ endpoint, since: daysBack(1), date: early })
    spendToday({ machine, night: localDate(new Date()) })
    const held = json(await dream(machine, ['backfill', '--from', early, '--to', early]))
    assert.deepEqual([held.dates, endpoint.requests.length], [[{ date: early, eligible: 2, scored: 0, waiting: 2 }], 0])
    // The nightly never sends a backfill batch, even on a day with room.
    passADay({ machine })
    json(await dream(machine, ['run', '--night', nightDates().night]))
    assert.equal(classifyRequests(endpoint).length, 0)
    spendToday({ machine, night: localDate(new Date()) })
    const raised = json(await dream(machine, ['backfill', '--from', early, '--to', early, '--max-dispatches', '1']))
    assert.deepEqual([raised.dates, classifyRequests(endpoint).length], [[{ date: early, eligible: 2, scored: 2, waiting: 0 }], 1])
    // The rescore of a backfilled row keeps its mark.
    assert.deepEqual([metricsOf(machine, early).scored_prompts, metricsOf(machine, early).backfilled], [2, true])
  })
})

test('backfill refuses a range that is not whole past dates in order', async () => {
  await withEndpoint(undefined, async (endpoint) => {
    const machine = await backfillMachine({ endpoint, since: daysBack(1), date: daysBack(4) })
    for (const args of [['--from', daysBack(2), '--to', daysBack(3)], ['--from', daysBack(1), '--to', localDate(new Date())], ['--from', daysBack(2)], ['--from', daysBack(2), '--to', daysBack(1), '--max-dispatches', 'x']]) {
      const result = await dream(machine, ['backfill', ...args])
      assert.equal(result.status, 1, args.join(' '))
    }
    assert.equal(endpoint.requests.length, 0)
  })
})

test('backfill scores the prompts a scored batch left without a ledger row, again on a second run the same day', async () => {
  const empty = { body: { choices: [{ message: { role: 'assistant', content: '{"items":[]}' }, finish_reason: 'stop' }], usage: { completion_tokens: 5 } } }
  // The nightly's reply and the first backfill's both answer no item.
  await withEndpoint({ respond: ({ index }) => (index <= 1 ? empty : null) }, async (endpoint) => {
    const { machine } = await simpleNight(endpoint)
    const { date } = nightDates()
    assert.deepEqual(Object.values(readState(machine).batches).map(({ status, scored }) => [status, scored]), [['scored', 0]])
    assert.deepEqual(json(await dream(machine, ['backfill', '--from', date, '--to', date])).dates, [{ date, eligible: 2, scored: 0, waiting: 0 }])
    const result = json(await dream(machine, ['backfill', '--from', date, '--to', date]))
    assert.equal(endpoint.requests.length, 3)
    assert.deepEqual(result.dates, [{ date, eligible: 2, scored: 2, waiting: 0 }])
    assert.equal(metricsOf(machine, date).scored_prompts, 2)
  })
})

test('backfill scores only its own dates, leaves a pending nightly batch and reply alone, and refuses dates the nightly still owns', async () => {
  await withEndpoint(undefined, async (endpoint) => {
    const early = daysBack(4)
    const machine = await backfillMachine({ endpoint, since: daysBack(1), date: early })
    simpleSession({ machine })
    const { night, date } = nightDates()
    json(await dream(machine, ['run', '--night', night]))
    // The nightly's reply is stored but not yet scored, as after a run killed between the two.
    const state = readState(machine)
    const nightly = Object.values(state.batches).find((batch) => batch.date === date)
    nightly.status = 'open'
    delete nightly.scored
    writeFileSync(join(machine.guideRoot, 'dream', 'state.json'), JSON.stringify(state))
    rewriteJsonl({ path: join(machine.guideRoot, 'dream', 'ledger.jsonl'), rows: readLedger(machine).filter(({ kind }) => kind !== 'prompt'), root: machine.guideRoot })
    json(await dream(machine, ['backfill', '--from', early, '--to', early]))
    assert.deepEqual([...new Set(readLedger(machine).filter(({ kind }) => kind === 'prompt').map(({ date: day }) => day))], [early])
    assert.equal(readState(machine).batches[nightly.id].status, 'open')
    // The latest night the nightly measured is tonight's, so tonight's own date is the nightly's.
    const latest = JSON.parse(JSON.stringify(readState(machine)))
    latest.days = { [daysBack(2)]: { status: 'finished' } }
    writeFileSync(join(machine.guideRoot, 'dream', 'state.json'), JSON.stringify(latest))
    const refused = await dream(machine, ['backfill', '--from', daysBack(2), '--to', daysBack(2)])
    assert.equal(refused.status, 1)
    assert.match(refused.stderr, new RegExp(`before ${daysBack(2)}`, 'u'))
  })
})

test('backfill counts --max-dispatches by its own requests, even across midnight', async () => {
  await withEndpoint(undefined, async (endpoint) => {
    const machine = await backfillMachine({ endpoint, since: daysBack(1), date: daysBack(4) })
    for (const days of [5, 6]) {
      writeClaudeSession({ machine, id: `early-${days}`, cwd: machine.personal, rows: [claude.user({ text: 'no, explain simply', at: `${daysBack(days)}T10:00:00.000Z` })] })
    }
    // No fault root matches the guide, so the preload only moves the clock.
    const env = { FG_FAULT_ROOT: join(machine.root, 'no-faults'), FG_CLOCK: String(Date.now()), FG_DAY_PER_REQUEST: '1' }
    const result = json(await dream(machine, ['backfill', '--from', daysBack(6), '--to', daysBack(4), '--max-dispatches', '2'], { preload: faultPreload, env }))
    assert.deepEqual([classifyRequests(endpoint).length, result.dispatches], [2, 2])
  })
})

test('backfill leaves a date whose night the nightly may still catch up, and the catch-up scores it', async () => {
  await withEndpoint(undefined, async (endpoint) => {
    const early = daysBack(3)
    const machine = await backfillMachine({ endpoint, since: early, date: early })
    json(await dream(machine, ['run', '--night', localDate(new Date())]))
    // The nights two days back and yesterday are unfinished, inside the catch-up window.
    const state = readState(machine)
    state.firstNight = daysBack(2)
    writeFileSync(join(machine.guideRoot, 'dream', 'state.json'), JSON.stringify(state))
    const refused = await dream(machine, ['backfill', '--from', early, '--to', early])
    assert.equal(refused.status, 1)
    assert.match(refused.stderr, new RegExp(`leaves ${early} to the nightly`, 'u'))
    assert.equal(classifyRequests(endpoint).length, 0)
    json(await dream(machine, ['run']))
    assert.equal(readState(machine).days[daysBack(2)].status, 'finished')
    assert.deepEqual(readLedger(machine).filter(({ kind, date }) => kind === 'prompt' && date === early).length, 2)
  })
})

test('backfill refuses today and later even after a run recorded a future night', async () => {
  await withEndpoint(undefined, async (endpoint) => {
    const machine = await backfillMachine({ endpoint, since: daysBack(1), date: daysBack(4) })
    json(await dream(machine, ['run', '--night', daysBack(-2)]))
    for (const date of [localDate(new Date()), daysBack(-1)]) {
      const refused = await dream(machine, ['backfill', '--from', date, '--to', date])
      assert.equal(refused.status, 1, date)
      assert.match(refused.stderr, /past dates/u)
    }
  })
})
