// Unit tests for the nightly job's pure parts: eligibility, scrubbing, the model reply check,
// review metrics, queue rules, and the audit import.
import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { eligibility, readSession, scopeFor, sessionKind, sourceFor, typedPrompts, userSource } from '../../plugins/field-guide/skills/field-guide/scripts/dream-reader.mjs'
import { namesWorkContext, scrubField } from '../../plugins/field-guide/skills/field-guide/scripts/dream-text.mjs'
import { batchBody, caps, createBatch, nightSpend, packBatches, parseClassification, payloadItem, probeBody, splitBatch } from '../../plugins/field-guide/skills/field-guide/scripts/dream-model.mjs'
import { findingYield, findingsIn, preventableTheme, reviewKindOf, reviewRows, reviewSummary } from '../../plugins/field-guide/skills/field-guide/scripts/dream-reviews.mjs'
import { escapedBugs } from '../../plugins/field-guide/skills/field-guide/scripts/dream-escaped.mjs'
import { auditRows, dailyRow, missAndCapture, nextQueue, proposalScope } from '../../plugins/field-guide/skills/field-guide/scripts/dream-metrics.mjs'
import { dateBefore, dreamPaths, isoWeek, readDreamConfig } from '../../plugins/field-guide/skills/field-guide/scripts/dream-state.mjs'
import { publishReport } from '../../plugins/field-guide/skills/field-guide/scripts/dream-report.mjs'
import { renderDashboard } from '../../plugins/field-guide/skills/field-guide/scripts/dream-dashboard.mjs'
import { claudeUsage, codexUsage, observeGuidance } from '../../plugins/field-guide/skills/field-guide/scripts/dream-sessions.mjs'
import { promptSource } from '../../plugins/field-guide/skills/field-guide/scripts/field-guide.mjs'
import { delegateRows, delegationBlock, delegationWeeks, readDelegates } from '../../plugins/field-guide/skills/field-guide/scripts/dream-delegates.mjs'

const root = join(homedir(), 'code')
const work = join(homedir(), 'work')
const sources = [{ root, work: false, denyTerms: [] }, { root: work, work: true, denyTerms: ['Globex'] }]
const at = '2026-12-02T10:00:00.000Z'
// A normalized session whose first user message was plainly typed, as the readers record it.
const session = ({ cwd = join(root, 'app'), events = [], subagent = false } = {}) => ({ host: 'claude', id: 's1', cwds: [cwd], events, subagent, plainOpening: true })
const typed = (text) => ({ kind: 'user', id: `u-${text.length}`, at, text })
const tool = (name, input = {}) => ({ kind: 'tool', id: `t-${name}`, at, name, input })
const decide = (events, cwd) => {
  const value = session({ cwd, events: [typed('Fix the bug'), ...events] })
  return eligibility({ session: value, kind: sessionKind(value), sources })
}

test('an agent message from a linked environment is an agent message, for the hook and the reader', () => {
  const text = '[T3 Code: the agent in T3 thread "a" on linked environment "b" sent this message, not the user.]\nno, use tabs'
  assert.equal(promptSource(text), 'agent')
  assert.equal(userSource(text), 'agent')
})

test('eligibility rule 1: the working directory must be inside an opted-in source', () => {
  assert.equal(decide([], join(root, 'app')).eligible, true)
  assert.equal(decide([], join(homedir(), 'elsewhere')).reason, 'outside-sources')
})

test('eligibility matches the real path of the start folder against the real source roots', () => {
  const base = mkdtempSync(join(tmpdir(), 'fg-start-'))
  mkdirSync(join(base, 'code', 'app'), { recursive: true })
  mkdirSync(join(base, 'private'))
  symlinkSync(join(base, 'private'), join(base, 'code', 'out'))
  symlinkSync(join(base, 'code', 'app'), join(base, 'in'))
  const local = [{ root: join(base, 'code'), work: false, denyTerms: [] }]
  const decideAt = (cwd) => {
    const value = session({ cwd, events: [typed('Fix the bug')] })
    return eligibility({ session: value, kind: sessionKind(value), sources: local })
  }
  assert.equal(decideAt(join(base, 'code', 'out')).reason, 'outside-sources', 'a link inside a root that points out of it')
  assert.equal(decideAt(join(base, 'in')).source, local[0], 'a link outside the roots that points into one')
})

// A temporary source with a symlink that points out of it.
const allowScope = () => {
  const base = mkdtempSync(join(tmpdir(), 'fg-allow-'))
  const own = join(base, 'code')
  mkdirSync(join(own, 'app', 'src'), { recursive: true })
  mkdirSync(join(base, 'private'))
  symlinkSync(join(base, 'private'), join(own, 'app', 'link'))
  const local = [{ root: own, work: false, denyTerms: [] }, { root: join(base, 'work'), work: true, denyTerms: [] }]
  return { base, cwd: join(own, 'app'), scope: scopeFor({ sources: local, source: local[0] }) }
}

test('before survives only after no tools, or only file tools whose real paths stay inside the roots', () => {
  const { base, cwd, scope } = allowScope()
  const kept = (span) => {
    const events = [typed('Start'), ...span, { kind: 'assistant', id: 'a', at, text: 'After' }, { ...typed('no'), id: 'u2' }].map((event) => ({ cwd, ...event }))
    return typedPrompts(session({ cwd, events }), scope).at(-1).before !== null
  }
  assert.equal(kept([]), true, 'no tools')
  const allowed = [
    tool('Read', { file_path: 'src/a.js' }), tool('Edit', { file_path: join(cwd, 'src', 'a.js') }), tool('Write', { file_path: 'src/new/b.js' }),
    tool('MultiEdit', { file_path: 'src/a.js' }),
    tool('NotebookEdit', { notebook_path: 'n.ipynb' }), tool('apply_patch', { command: '*** Begin Patch\n*** Update File: src/a.js\n*** End Patch' }),
  ]
  for (const event of allowed) assert.equal(kept([event]), true, event.name)
  assert.equal(kept(allowed), true, 'all file tools together')
  const withheld = [
    tool('Read', { file_path: 'link/secret.txt' }), tool('Read', { file_path: '../../private/x' }), tool('Read', { file_path: join(base, 'work', 'a.js') }),
    tool('Read', {}),
    // A search reads every file under its path, so even one inside the roots can follow a link out.
    tool('Grep', { pattern: 'x' }), tool('Glob', { pattern: '**/*.js', path: 'src' }), tool('Grep', { pattern: 'x', path: '/etc' }), tool('Glob', { pattern: '/etc/**' }),
    tool('apply_patch', { command: '*** Begin Patch\n*** Add File: ../../private/y\n*** End Patch' }),
    tool('apply_patch', { command: '*** Begin Patch\n*** Update File: src/a.js\n*** Move to: ../../private/a.js\n*** End Patch' }),
    ...['Bash', 'BashOutput', 'Monitor', 'write_stdin', 'local_shell', 'exec_command'].map((name) => tool(name, { command: 'ls src' })),
    ...['mcp__t3-code__t3_thread_read', 'mcp__t3-code__pull_request_merge', 'mcp__t3-code__tool_call', 'mcp__claude_ai_Slack__slack_read_channel',
      'WebSearch', 'web_search', 'Agent', 'TodoWrite', 'Artifact', 'SomeNewTool'].map((name) => tool(name)),
  ]
  for (const event of withheld) assert.equal(kept([event]), false, `${event.name} ${JSON.stringify(event.input)}`)
  assert.equal(kept([...allowed, withheld[0]]), false, 'one outside read among inside ones')
})

test('before is withheld after any user message that was not typed, or after a dropped prompt', () => {
  const assistant = { kind: 'assistant', id: 'a', at, text: 'After' }
  const lastBefore = (events) => typedPrompts(session({ events: [typed('Start'), ...events, assistant, { ...typed('no'), id: 'u2' }] })).at(-1).before
  assert.equal(lastBefore([]), 'After')
  for (const text of ['<task-notification>\nresult', '[T3 Code: the agent in T3 thread "a" sent this message, not the user.]\nDone', 'Field Guide: note', '<system-reminder>x</system-reminder>']) {
    assert.equal(lastBefore([{ kind: 'user', id: 'h', at, text }]), null, text)
  }
  const afterDropped = (text) => typedPrompts(session({ events: [{ ...typed(text), id: 'p' }, assistant, { ...typed('no'), id: 'u2' }] })).at(-1).before
  assert.equal(afterDropped('Look at this [Pasted text #1]'), null)
  assert.equal(afterDropped('x'.repeat(1501)), null)
  assert.equal(afterDropped('Look at this'), 'After')
})

test('a tool result withholds before unless it answers an allowed file tool since the last typed prompt', () => {
  const { cwd, scope } = allowScope()
  const result = (toolUseId) => ({ kind: 'result', id: `r-${toolUseId}`, at, toolUseId, text: 'PLANTOUT' })
  const lastBefore = (events) => typedPrompts(session({ cwd, events: [typed('Start'), ...events, { kind: 'assistant', id: 'a', at, text: 'It printed PLANTOUT' }, { ...typed('no'), id: 'u9' }].map((event) => ({ cwd, ...event })) }), scope).at(-1).before
  // A prompt typed while the shell runs; the shell's output arrives after it.
  assert.equal(lastBefore([{ ...tool('Bash', { command: 'cat ~/x' }), toolUseId: 'b1' }, { ...typed('steer'), id: 'u2' }, result('b1')]), null)
  assert.equal(lastBefore([{ ...tool('Read', { file_path: 'src/a.js' }), toolUseId: 'r1' }, result('r1')]), 'It printed PLANTOUT')
  assert.equal(lastBefore([{ ...tool('Read', { file_path: 'src/a.js' }), toolUseId: 'r1' }, { ...typed('steer'), id: 'u2' }, result('r1')]), null, 'a result from before the last typed prompt')
  assert.equal(lastBefore([result(undefined)]), null, 'a result that names no call')
})

test('a typed prompt with an inline system reminder withholds the next excerpt', () => {
  const prompts = typedPrompts(session({ events: [typed('Fix it <system-reminder>PLANTREMIND</system-reminder>'), { kind: 'assistant', id: 'a', at, text: 'It says PLANTREMIND' }, { ...typed('no'), id: 'u2' }] }))
  assert.deepEqual(prompts.map(({ text, before }) => [text, before]), [['Fix it', ''], ['no', null]])
})

test('before holds only a reply that came after the previous typed prompt', () => {
  const prompts = typedPrompts(session({ events: [typed('Start'), { kind: 'assistant', id: 'a', at, text: 'Old reply' }, { ...typed('one'), id: 'u2' }, { ...typed('two'), id: 'u3' }] }))
  assert.deepEqual(prompts.map(({ before }) => before), ['', 'Old reply', ''])
})

const writeRows = (name, rows) => {
  const path = join(mkdtempSync(join(tmpdir(), 'fg-rows-')), name)
  writeFileSync(path, rows.map((row) => JSON.stringify(row)).join('\n'))
  return path
}

test('a Claude meta row is injected text, so the reply that repeats it is not the next excerpt', () => {
  const path = writeRows('claude.jsonl', [
    { type: 'user', uuid: 'u1', message: { content: 'Start' } },
    { type: 'user', uuid: 'm1', isMeta: true, message: { content: 'PLANTMETA from a skill' } },
    { type: 'assistant', uuid: 'a1', message: { content: [{ type: 'text', text: 'It says PLANTMETA' }] } },
    { type: 'user', uuid: 'u2', message: { content: 'no' } },
  ].map((row) => ({ ...row, sessionId: 'm', cwd: root })))
  const prompts = readSession({ host: 'claude', path, sources }).prompts
  assert.deepEqual(prompts.map(({ text, before }) => [text, before]), [['Start', ''], ['no', null]])
})

const codexUser = (content) => ({ type: 'response_item', payload: { type: 'message', role: 'user', content } })
const codexText = (text) => ({ type: 'input_text', text })

test('a Codex message that mixes typed parts with any other part is no prompt, and withholds the next excerpt, in either order', () => {
  const reply = { type: 'response_item', payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'It says PLANT' }] } }
  const others = [
    '<environment_context>PLANTENV</environment_context>',
    '[T3 Code: the agent in T3 thread "a" sent this message, not the user.]\nDone PLANTAGENT',
    'Delegated task node:abc\nResult PLANTNODE',
    '<task-notification>\nPLANTTASK',
  ]
  for (const other of others) {
    for (const parts of [[codexText(other), codexText('use tabs')], [codexText('use tabs'), codexText(other)]]) {
      // A typed opener keeps the session interactive, whatever the mixed message holds.
      const path = writeRows('codex.jsonl', [{ type: 'session_meta', payload: { id: 'c1', cwd: root, source: 'cli' } }, codexUser([codexText('Start')]), codexUser(parts), reply, codexUser([codexText('no')])])
      const prompts = readSession({ host: 'codex', path, sources }).prompts
      assert.deepEqual(prompts.map(({ text, before }) => [text, before]), [['Start', ''], ['no', null]], `${parts[0].text} first`)
    }
  }
})

// Every marker that makes a user message not typed.
const markers = [
  '[T3 Code: the agent in T3 thread "a" sent this message, not the user.]\nDo it',
  '[T3 Code: the agent in T3 thread "a" on linked environment "b" sent this message, not the user.]\nDo it',
  '[T3 Code: this message came through T3 Code\'s tools, not from the user typing in this chat.]\nDo it',
  '[T3 Code: scheduled task "n" sent this prompt, not the user typing in this chat.]\nRun it',
  'Delegated task node:abc (Export) [completed]:', 'Delegated task node:abc\nDone', '<task-notification>\n<task-id>x</task-id>', '<task-notification>',
  'Update on pull request #1 (https://example.com/p/1) which T3 Code is watching for you:', 'Pull request #1 (https://example.com/p/1) merged, so T3 Code stopped watching it.',
  'Note: the T3 server restarted, and this background work was cancelled before it finished.', 'Your turn ended while a command was still running.',
  'Another Claude session sent a message:\n<agent-message from="x">', '[SYSTEM NOTIFICATION - NOT USER INPUT]\nx',
  'Continue where you left off', 'Context handoff', 'Reply with exactly ok', 'This session is being continued', '[assistant-quote x]', 'Field-guide: x', 'Field Guide: x',
  '<command-name>x</command-name>', '<local-command-stdout>x', 'Caveat: x', '<environment_context>x</environment_context>', '# AGENTS.md x', '<user_instructions>x',
  '<permissions instructions>x', '<turn_aborted>', '<subagent_notification>x', '<user_shell_command>x', '<system-reminder>x</system-reminder>',
]

test('a Codex message with any marker in any part is no typed prompt', () => {
  const typed = [codexText('use tabs PLANTA'), codexText('and spaces PLANTB')]
  for (const marker of markers) {
    for (const position of [0, 1, 2]) {
      const parts = typed.toSpliced(position, 0, codexText(marker))
      const path = writeRows('codex.jsonl', [{ type: 'session_meta', payload: { id: 'c1', cwd: root, source: 'cli' } }, codexUser([codexText('Start')]), codexUser(parts)])
      const prompts = readSession({ host: 'codex', path, sources }).prompts
      assert.deepEqual(prompts.map(({ text }) => text), ['Start'], `${marker} at ${position}`)
    }
  }
})

test('an opener with an agent header or a hand-back in any part starts a child thread, never eligible', () => {
  const header = '[T3 Code: the agent in T3 thread "a" sent this message, not the user.]'
  for (const marker of [header, `${header}\nRole: implementation. Build it.`, 'Delegated task node:abc (Export) [completed]:', '<task-notification>\n<task-id>x</task-id>']) {
    for (const position of [0, 1, 2]) {
      const parts = [codexText('Please build the export.'), codexText('Keep it small.')].toSpliced(position, 0, codexText(marker))
      const path = writeRows('codex.jsonl', [{ type: 'session_meta', payload: { id: 'c1', cwd: root, source: 'cli' } }, codexUser(parts), codexUser([codexText('no, keep the old name')])])
      const value = readSession({ host: 'codex', path, sources })
      assert.ok(['delegate', 'agent-launched'].includes(value.kind) && !value.eligible, `${marker} at ${position}: ${value.kind}`)
    }
  }
})

test('an opener with any marker in any part is no prompt; an agent header, hand-back, or notification makes the session a child', () => {
  const childMarker = /^(?:\[T3 Code: (?:the agent|this message came)|Delegated task node:|<task-notification>)/u
  const typed = [codexText('use tabs PLANTA'), codexText('and spaces PLANTB')]
  for (const marker of markers) {
    for (const position of [0, 1, 2]) {
      const path = writeRows('codex.jsonl', [{ type: 'session_meta', payload: { id: 'c1', cwd: root, source: 'cli' } }, codexUser(typed.toSpliced(position, 0, codexText(marker))), codexUser([codexText('no, keep the old name')])])
      const value = readSession({ host: 'codex', path, sources })
      assert.ok(!value.prompts.some(({ text }) => text.includes('PLANT')), `${marker} at ${position}: the opener was a prompt`)
      if (childMarker.test(marker)) assert.equal(value.eligible, false, `${marker} at ${position}: ${value.kind}`)
    }
  }
  // A hand-back alone in a host-only event before the first typed prompt.
  for (const handback of ['Delegated task node:abc (Export) [completed]:\nDone', '<task-notification>\n<task-id>x</task-id>']) {
    const path = writeRows('codex.jsonl', [{ type: 'session_meta', payload: { id: 'c1', cwd: root, source: 'cli' } }, codexUser([codexText(handback)]), codexUser([codexText('no, PLANT_CHILD_TYPED keep the old name')])])
    assert.equal(readSession({ host: 'codex', path, sources }).eligible, false, handback)
  }
})

const claudeRows = (rows) => writeRows('claude.jsonl', rows.map((row, index) => ({ type: 'user', uuid: `u${index}`, sessionId: 'c1', cwd: root, ...row })))
const later = { message: { content: 'no, keep the old name' } }

test('a session is eligible only when its first user message is plainly typed: a Claude string with no marker on any line', () => {
  assert.equal(readSession({ host: 'claude', path: claudeRows([{ message: { content: 'use tabs\nand spaces' } }, later]), sources }).eligible, true, 'plain string')
  for (const marker of markers) {
    const forms = {
      whole: [{ message: { content: marker } }, later],
      start: [{ message: { content: `${marker}\nuse tabs` } }, later],
      middle: [{ message: { content: `use tabs\n${marker}\nand spaces` } }, later],
      end: [{ message: { content: `use tabs\n${marker}` } }, later],
      meta: [{ isMeta: true, message: { content: marker } }, later],
      'first block': [{ message: { content: [{ type: 'text', text: marker }, { type: 'text', text: 'use tabs' }] } }, later],
      'later block': [{ message: { content: [{ type: 'text', text: 'use tabs' }, { type: 'text', text: marker }] } }, later],
    }
    for (const [form, rows] of Object.entries(forms)) assert.equal(readSession({ host: 'claude', path: claudeRows(rows), sources }).eligible, false, `${marker} as ${form}`)
  }
  // No marker, but not a plain string: a meta row, a text block, or text with an image.
  for (const content of ['use tabs', [{ type: 'text', text: 'use tabs' }], [{ type: 'image', source: {} }, { type: 'text', text: 'use tabs' }]]) {
    const first = typeof content === 'string' ? { isMeta: true, message: { content } } : { message: { content } }
    assert.equal(readSession({ host: 'claude', path: claudeRows([first, later]), sources }).eligible, false, JSON.stringify(first))
  }
})

test('a Claude agent header, hand-back, or task notification in a meta row or a text block before the first typed prompt makes the session a child', () => {
  for (const marker of ['<task-notification>\n<task-id>x</task-id>', 'Delegated task node:abc (Export) [completed]:\nDone', '[T3 Code: the agent in T3 thread "a" sent this message, not the user.]\nDo it']) {
    for (const first of [{ isMeta: true, message: { content: marker } }, { message: { content: [{ type: 'text', text: 'Start' }, { type: 'text', text: marker }] } }]) {
      const value = readSession({ host: 'claude', path: claudeRows([first, later]), sources })
      assert.ok(['delegate', 'agent-launched'].includes(value.kind) && !value.eligible, `${marker}: ${value.kind}`)
    }
  }
})

test('a Codex session is eligible only when every part of its first user message is typed', () => {
  const meta = { type: 'session_meta', payload: { id: 'c1', cwd: root, source: 'cli' } }
  const next = codexUser([codexText('no, keep the old name')])
  assert.equal(readSession({ host: 'codex', path: writeRows('codex.jsonl', [meta, codexUser([codexText('use tabs'), codexText('and spaces')]), next]), sources }).eligible, true, 'typed parts')
  for (const marker of markers) {
    for (const position of [0, 1, 2]) {
      const first = codexUser([codexText('use tabs'), codexText('and spaces')].toSpliced(position, 0, codexText(marker)))
      assert.equal(readSession({ host: 'codex', path: writeRows('codex.jsonl', [meta, first, next]), sources }).eligible, false, `${marker} at ${position}`)
    }
    // A marker on a later line of a typed part.
    const inline = codexUser([codexText(`use tabs\n${marker}`)])
    assert.equal(readSession({ host: 'codex', path: writeRows('codex.jsonl', [meta, inline, next]), sources }).eligible, false, `${marker} inline`)
  }
  // Host text that is not a listed opener, in its own message before the typed one, and an image part.
  for (const first of [codexUser([codexText('<turn_aborted>')]), codexUser([{ type: 'input_image', image_url: 'x' }, codexText('use tabs')])]) {
    assert.equal(readSession({ host: 'codex', path: writeRows('codex.jsonl', [meta, first, next]), sources }).eligible, false, JSON.stringify(first))
  }
})

// Each listed host opener, built around the text inside it.
const hostOpeners = {
  'AGENTS.md for a folder': (body) => `# AGENTS.md instructions for /repo\n\n<INSTRUCTIONS>\n${body}\n</INSTRUCTIONS>`,
  'AGENTS.md': (body) => `# AGENTS.md instructions\n\n<INSTRUCTIONS>\n${body}\n</INSTRUCTIONS>`,
  'environment context': (body) => `<environment_context>\n  <cwd>/repo</cwd>\n${body}\n</environment_context>`,
  'user instructions': (body) => `<user_instructions>\n${body}\n</user_instructions>`,
  permissions: (body) => `<permissions instructions>\n${body}\n</permissions instructions>`,
  'slash command': (body) => `<command-message>grill-me</command-message>\n<command-name>/grill-me</command-name>\n<command-args>${body}</command-args>`,
  'slash command, name first': (body) => `<command-name>/grill-me</command-name>\n<command-message>grill-me</command-message>\n<command-args>${body}</command-args>`,
  skill: (body) => `Base directory for this skill: /skills/grill-me\n\n${body}`,
}
const codexMeta = { type: 'session_meta', payload: { id: 'c1', cwd: root, source: 'cli' } }
// The session with one opener before a typed message, as a Codex part, a Claude string, a meta row, and a text block.
const openerSessions = (opener) => ({
  codex: () => writeRows('codex.jsonl', [codexMeta, codexUser([codexText(opener)]), codexUser([codexText('no, keep the old name')])]),
  'claude string': () => claudeRows([{ message: { content: opener } }, later]),
  'claude meta': () => claudeRows([{ isMeta: true, message: { content: opener } }, later]),
  'claude block': () => claudeRows([{ message: { content: [{ type: 'text', text: opener }] } }, later]),
})
const hostOf = (form) => (form === 'codex' ? 'codex' : 'claude')

test('a listed host opener before the first typed message is skipped: the typed message decides, and the opener is never a prompt', () => {
  for (const [kind, build] of Object.entries(hostOpeners)) {
    for (const [form, path] of Object.entries(openerSessions(build('Keep it short.')))) {
      const value = readSession({ host: hostOf(form), path: path(), sources })
      assert.deepEqual([value.kind, value.eligible, value.prompts.map(({ text }) => text)], ['interactive', true, ['no, keep the old name']], `${kind} as ${form}`)
    }
  }
  // Codex sends AGENTS.md and the environment as two parts of one message.
  const both = writeRows('codex.jsonl', [codexMeta, codexUser([codexText(hostOpeners['AGENTS.md for a folder']('Be brief.')), codexText(hostOpeners['environment context']('  <shell>zsh</shell>'))]), codexUser([codexText('no, keep the old name')])])
  assert.equal(readSession({ host: 'codex', path: both, sources }).eligible, true)
  // Tool results between the opener and the typed message are no user message.
  const toolResult = { message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: 'done' }] } }
  assert.equal(readSession({ host: 'claude', path: claudeRows([{ message: { content: hostOpeners['slash command']('') } }, { isMeta: true, message: { content: hostOpeners.skill('Steps') } }, toolResult, later]), sources }).eligible, true)
})

test('a listed host opener with any marker inside is never skipped; an agent header, hand-back, or notification inside makes the session a child', () => {
  const childMarker = /^(?:\[T3 Code: (?:the agent|this message came)|Delegated task node:|<task-notification>)/u
  for (const [kind, build] of Object.entries(hostOpeners)) {
    for (const marker of markers) {
      for (const [form, path] of Object.entries(openerSessions(build(`Keep it short.\n${marker}`)))) {
        const value = readSession({ host: hostOf(form), path: path(), sources })
        assert.equal(value.eligible, false, `${marker} in ${kind} as ${form}`)
        if (childMarker.test(marker)) assert.ok(['delegate', 'agent-launched'].includes(value.kind), `${marker} in ${kind} as ${form}: ${value.kind}`)
      }
    }
  }
})

test('an unlisted host-like opener, or a listed one with another part beside it, keeps the session ineligible', () => {
  // Host text with no listed shape, and a listed tag with text after it.
  const unlisted = ['<turn_aborted>', '<local-command-stdout>done</local-command-stdout>', 'Caveat: The messages below were generated by the user while running local commands.', 'Context handoff (full_thread_summary):\nDone', '<environment_context>\n  <cwd>/repo</cwd>\n</environment_context>\nand more']
  for (const opener of unlisted) {
    for (const [form, path] of Object.entries(openerSessions(opener))) assert.equal(readSession({ host: hostOf(form), path: path(), sources }).eligible, false, `${opener} as ${form}`)
  }
  const env = hostOpeners['environment context']('  <shell>zsh</shell>')
  const codexExtra = writeRows('codex.jsonl', [codexMeta, codexUser([codexText(env), codexText('<turn_aborted>')]), codexUser([codexText('no, keep the old name')])])
  const codexImage = writeRows('codex.jsonl', [codexMeta, codexUser([codexText(env), { type: 'input_image', image_url: 'x' }]), codexUser([codexText('no, keep the old name')])])
  const claudeExtra = claudeRows([{ isMeta: true, message: { content: [{ type: 'text', text: hostOpeners.skill('Steps') }, { type: 'text', text: '<turn_aborted>' }] } }, later])
  const claudeImage = claudeRows([{ message: { content: [{ type: 'text', text: hostOpeners.skill('Steps') }, { type: 'image', source: {} }] } }, later])
  for (const [host, path] of [['codex', codexExtra], ['codex', codexImage], ['claude', claudeExtra], ['claude', claudeImage]]) assert.equal(readSession({ host, path, sources }).eligible, false, path)
})

test('what the user types after a hand-back opener counts as a prompt; a real brief does not', () => {
  const meta = { type: 'session_meta', payload: { id: 'c1', cwd: root, source: 'cli' } }
  const handback = codexUser([codexText('Delegated task node:abc (Export) [completed]:\nDone')])
  const typedTurn = readSession({ host: 'codex', path: writeRows('codex.jsonl', [meta, handback, codexUser([codexText('no, keep the old name')])]), sources })
  assert.deepEqual([typedTurn.kind, typedTurn.eligible, typedTurn.prompts.map(({ text }) => text)], ['agent-launched', false, ['no, keep the old name']])
  const brief = readSession({ host: 'codex', path: writeRows('codex.jsonl', [meta, handback, codexUser([codexText('Act as the Reviewer. Review it.')]), codexUser([codexText('no, keep the old name')])]), sources })
  assert.deepEqual([brief.kind, brief.prompts.map(({ text }) => text)], ['delegate', ['no, keep the old name']])
})

test('a Codex scheduled-task or delegate rollout keeps its kind after a typed reply, behind a leading context part too', () => {
  const scheduled = '[T3 Code: scheduled task "nightly" sent this prompt, not the user typing in this chat.]\nRun the report'
  const brief = 'Act as the Reviewer. Run the report'
  const context = codexText('<environment_context>cwd</environment_context>')
  for (const [parts, kind] of [[[codexText(scheduled)], 'scheduled'], [[context, codexText(scheduled)], 'scheduled'], [[context, codexText(brief)], 'delegate']]) {
    const path = writeRows('codex.jsonl', [
      { type: 'session_meta', payload: { id: 'c1', cwd: root, source: 'cli' } },
      codexUser(parts),
      { type: 'response_item', payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Done.' }] } },
      codexUser([codexText('thanks, now fix the bug')]),
    ])
    const value = readSession({ host: 'codex', path, sources })
    // What the user types in a delegate thread is counted, never sent; its brief is never a prompt.
    assert.deepEqual([value.kind, value.eligible], [kind, false], parts.at(-1).text)
    assert.ok(!value.prompts.some(({ text }) => text.includes('Run the report')), 'the first message is never a typed prompt')
    if (kind === 'delegate') assert.deepEqual(value.prompts.map(({ text }) => text), ['thanks, now fix the bug'])
  }
})

test('an unknown Codex call or Claude tool block is read as an unknown tool, so it withholds before', () => {
  const dir = mkdtempSync(join(tmpdir(), 'fg-unknown-'))
  const codexPath = join(dir, 'codex.jsonl')
  const codexRows = [
    { type: 'session_meta', payload: { id: 'c1', cwd: root, source: 'cli' } },
    ...[{ type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Start' }] }, { type: 'image_generation_call', id: 'x' },
      { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'After' }] }, { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'no' }] }]
      .map((payload) => ({ type: 'response_item', payload })),
  ]
  writeFileSync(codexPath, codexRows.map((row) => JSON.stringify(row)).join('\n'))
  assert.equal(readSession({ host: 'codex', path: codexPath, sources }).prompts.at(-1).before, null)
  const claudePath = join(dir, 'claude.jsonl')
  const claudeRows = [
    { type: 'user', uuid: 'u1', message: { content: 'Start' } },
    { type: 'assistant', uuid: 'a1', message: { content: [{ type: 'mcp_tool_use', id: 't', name: 'x', input: {} }] } },
    { type: 'assistant', uuid: 'a2', message: { content: [{ type: 'text', text: 'After' }] } },
    { type: 'user', uuid: 'u2', message: { content: 'no' } },
  ].map((row) => ({ ...row, sessionId: 'c2', cwd: root }))
  writeFileSync(claudePath, claudeRows.map((row) => JSON.stringify(row)).join('\n'))
  assert.equal(readSession({ host: 'claude', path: claudePath, sources }).prompts.at(-1).before, null)
})

test('a Codex developer or system message is injected text and withholds the next excerpt', () => {
  for (const role of ['developer', 'system']) {
    const path = writeRows('codex.jsonl', [
      { type: 'session_meta', payload: { id: 'c1', cwd: root, source: 'cli' } },
      codexUser([codexText('Start')]),
      { type: 'response_item', payload: { type: 'message', role, content: [{ type: 'input_text', text: 'PLANTDEV' }] } },
      { type: 'response_item', payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'It says PLANTDEV' }] } },
      codexUser([codexText('no')]),
    ])
    assert.equal(readSession({ host: 'codex', path, sources }).prompts.at(-1).before, null, role)
  }
})

test('a path belongs to the most specific source root that holds it, on path boundaries', () => {
  const nested = [{ root, work: false, denyTerms: [] }, { root: join(root, 'acme'), work: true, denyTerms: [] }]
  assert.equal(sourceFor({ path: join(root, 'acme', 'svc'), sources: nested }).work, true)
  assert.equal(sourceFor({ path: join(root, 'app'), sources: [...nested].reverse() }).work, false)
  assert.equal(sourceFor({ path: `${root}-other`, sources: nested }), null)
  const value = session({ cwd: join(root, 'acme', 'svc'), events: [typed('Fix it')] })
  assert.equal(eligibility({ session: value, kind: sessionKind(value), sources: nested }).source.work, true)
  const scope = scopeFor({ sources: nested, source: nested[0] })
  assert.equal(scope.insideFileTool({ ...tool('Read', { file_path: join(root, 'acme', 'secret.md') }), cwd: join(root, 'app') }), false, 'a personal session reading a nested work root')
  assert.equal(scope.insideFileTool({ ...tool('Read', { file_path: join(root, 'app', 'a.md') }), cwd: join(root, 'app') }), true)
})

test('a Codex message is one event with its text parts joined, and any other part drops the turn as pasted', () => {
  const path = join(mkdtempSync(join(tmpdir(), 'fg-codex-')), 'codex.jsonl')
  const user = (content) => ({ type: 'response_item', payload: { type: 'message', role: 'user', content } })
  const rows = [
    { type: 'session_meta', payload: { id: 'c1', cwd: root, source: 'cli' } },
    user([{ type: 'input_text', text: 'no,' }, { type: 'input_text', text: 'use tabs' }]),
    user([{ type: 'input_text', text: 'see this' }, { type: 'input_image', image_url: 'data:image/png;base64,AAAA' }]),
  ]
  writeFileSync(path, rows.map((row) => JSON.stringify(row)).join('\n'))
  const prompts = readSession({ host: 'codex', path, sources }).prompts
  assert.deepEqual(prompts.map(({ text, dropped }) => [text, dropped]), [['no,\nuse tabs', null], ['see this', 'pasted']])
})

test('no tool makes a session ineligible', () => {
  for (const name of ['mcp__t3-code__t3_thread_read', 'mcp__claude_ai_Slack__slack_read_channel', 'WebSearch', 'Artifact', 'SomeNewTool', 'Bash']) {
    assert.equal(decide([tool(name, { file_path: join(homedir(), '.ssh', 'config') })]).eligible, true, name)
  }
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
  const decideKind = (events, extra = {}) => {
    const value = { ...session({ events }), ...extra }
    return eligibility({ session: value, kind: sessionKind(value), sources })
  }
  assert.equal(decideKind([typed('Role: Reviewer. Review the diff.')]).reason, 'delegate')
  assert.equal(decideKind([typed('[T3 Code: the agent in T3 thread "a" sent this message, not the user.]\nFix it')]).reason, 'agent-launched')
  assert.equal(decideKind([typed('[T3 Code: scheduled task "x" sent this prompt, not the user typing in this chat.]\nrun')]).reason, 'scheduled')
  assert.equal(decideKind([typed('Fix it')], { subagent: true }).reason, 'subagent', 'a native subagent has no way to tell typed text apart')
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

test('the scrub covers Windows home paths with single backslashes and compressed IPv6 addresses', () => {
  const scrub = (text) => scrubField({ text, guideRoot: '/tmp/guide', denyTerms: [] })
  assert.equal(scrub('open C:\\Users\\alice\\proj\\a.txt'), 'open ~\\proj\\a.txt')
  for (const address of ['fe80::1', '::1', '2001:db8::7334', 'fe80::a:b:c']) assert.equal(scrub(`ping ${address} now`), 'ping [ip] now', address)
  assert.equal(scrub('use std::vector and Foo::bar'), 'use std::vector and Foo::bar')
})

test('a work proposal stays project-scoped unless it is general and names nothing of the work context', () => {
  const source = { work: true, denyTerms: ['Globex'] }
  assert.equal(proposalScope({ source: { work: false }, generality: null, paraphrase: 'x', denyTerms: [] }), 'shared')
  assert.equal(proposalScope({ source, generality: 'general', paraphrase: 'Keep PR descriptions short.', denyTerms: source.denyTerms }), 'shared')
  assert.equal(proposalScope({ source, generality: 'repo-specific', paraphrase: 'Keep PR descriptions short.', denyTerms: source.denyTerms }), 'project')
  for (const paraphrase of ['Name the globex owner.', 'Link ABC-123 in the PR.', 'See https://x.example/a.', 'Ask a@b.example first.']) {
    assert.equal(proposalScope({ source, generality: 'general', paraphrase, denyTerms: source.denyTerms }), 'project', paraphrase)
  }
  // Every source's deny terms count, since a personal session may name what a work session taught.
  assert.equal(proposalScope({ source: { work: true }, generality: 'general', paraphrase: 'Ask Initech first.', denyTerms: ['Globex', 'Initech'] }), 'project')
  assert.equal(namesWorkContext({ text: 'plain words', denyTerms: [] }), false)
  assert.equal(namesWorkContext({ text: 'Ask the [term] team', denyTerms: [] }), true)
})

test('the endpoint must be on a loopback host', () => {
  const config = join(mkdtempSync(join(tmpdir(), 'fg-endpoint-')), 'config.json')
  const endpointOf = (endpoint) => {
    writeFileSync(config, JSON.stringify({ dream: { sources: [], endpoint } }))
    return readDreamConfig({ config }).endpoint
  }
  for (const url of ['http://127.0.0.1:8317/v1/chat/completions', 'http://localhost:8317/v1', 'http://[::1]:8317/v1', 'https://127.0.0.2/v1']) assert.equal(endpointOf(url), url)
  // A relative root would resolve against the timer's working folder.
  writeFileSync(config, JSON.stringify({ dream: { sources: [{ root: 'code' }] } }))
  assert.throws(() => readDreamConfig({ config }), /absolute/u)
  for (const url of ['https://api.example.com/v1', 'http://10.0.0.5:8317/v1', 'http://localhost.example.com/v1', 'file:///tmp/x', 'not a url']) {
    assert.throws(() => endpointOf(url), /loopback/u, url)
  }
})

// Two transcript copies of one session, such as a fork, can carry the same prompt.
const forkedItems = ['ev:1', 'ev:2', 'ev:1', 'ev:3', 'ev:2'].map((id) => ({ id, prompt: `p ${id}` }))

test('a prompt that two transcript copies carry is packed once', () => {
  const { batches } = packBatches({ model: 'm', records: [], themes: [], items: forkedItems })
  assert.deepEqual(batches.flat().map(({ id }) => id), ['ev:1', 'ev:2', 'ev:3'])
})

// A batch whose stored request holds these items, as the nightly writes it.
const storedBatch = (items) => {
  const paths = dreamPaths(mkdtempSync(join(tmpdir(), 'fg-split-')))
  mkdirSync(paths.dir, { recursive: true })
  const state = { batches: {} }
  const parent = createBatch({
    paths, state, host: 'claude', kind: 'classify', date: '2026-12-02', night: '2026-12-03', items,
    body: batchBody({ model: 'm', records: [], themes: [], items }), maxTokens: caps.maxTokens, fingerprint: 'f',
  })
  return { paths, state, parent }
}

test('a stored request that holds a prompt twice splits into halves that hold it once', () => {
  const { paths, state, parent } = storedBatch(forkedItems)
  parent.items = ['ev:1', 'ev:2', 'ev:3'].map((id) => ({ id }))
  const halves = splitBatch({ paths, state, batch: parent })
  const sent = halves.flatMap(({ request }) => JSON.parse(JSON.parse(readFileSync(join(paths.dir, request), 'utf8')).messages[1].content).items.map(({ id }) => id))
  assert.deepEqual(sent, ['ev:1', 'ev:2', 'ev:3'])
  assert.deepEqual(halves.flatMap(({ items }) => items.map(({ id }) => id)), ['ev:1', 'ev:2', 'ev:3'])
})

test('a stored request of one prompt held twice splits into one batch with that prompt once', () => {
  const { paths, state, parent } = storedBatch([{ id: 'ev:1', prompt: 'p' }, { id: 'ev:1', prompt: 'p' }])
  // An older runner stored the metadata twice too.
  parent.items = [{ id: 'ev:1', at: 'a' }, { id: 'ev:1', at: 'a' }]
  const halves = splitBatch({ paths, state, batch: parent })
  assert.deepEqual(halves.map(({ items }) => items), [[{ id: 'ev:1', at: 'a' }]])
  assert.equal(Object.values(state.batches).filter(({ retryOf }) => retryOf === parent.id).length, 1)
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

test('classify and probe bodies turn reasoning off, so thinking cannot spend the output budget', () => {
  for (const body of [batchBody({ model: 'm', records: [], themes: [], items: [] }), probeBody({ model: 'm' })]) assert.equal(JSON.parse(body).reasoning_effort, 'none')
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
  const parsed = parseClassification({ content, itemIds: ['ev:1', 'ev:2'], recordIds: new Set(['r1']), themeKeys: new Set(['docs']) })
  assert.equal(parsed.length, 1)
  assert.equal(parsed[0].recordId, null)
  assert.equal(parsed[0].paraphrase.length, 160)
  assert.equal(parseClassification({ content: 'not json', itemIds: [], recordIds: new Set(), themeKeys: new Set() }), null)
})

test('a theme the model returns survives only when it is a configured theme key', () => {
  const reply = (theme) => JSON.stringify({ items: [{ id: 'ev:1', correction: true, durable: true, theme, recordId: null, confidence: 'high', paraphrase: 'x' }] })
  const themeOf = (theme) => parseClassification({ content: reply(theme), itemIds: ['ev:1'], recordIds: new Set(), themeKeys: new Set(['docs']) })[0].theme
  assert.equal(themeOf('docs'), 'docs')
  assert.equal(themeOf('acme-escalations'), null)
})

const brief = ({ text, model = 'gpt-6.2-sol', id, title = text.split('\n')[0], role = 'review' }) => ({ kind: 'tool', id, at, name: 'mcp__t3-code__delegate_task', input: { title, role, task: text, target: { model } }, toolUseId: id })
const handback = (text, callId) => ({ kind: 'user', id: `h-${text.length}`, at, text: `<task-notification>\n<task-id>task-${callId}</task-id>\n<tool-use-id>${callId}</tool-use-id>\n${text}` })

test('review rounds group into runs, and yield counts only new blocker and should findings per round', () => {
  const events = [
    brief({ id: 'b1', text: 'sol-loop review of example/app#12 round 1' }),
    handback('B1 [blocker] README still says the old flag; docs stale\nS1 [should] add a test\nN1 [nit] rename', 'b1'),
    brief({ id: 'b2', text: 'sol-loop review of example/app#12 round 2' }),
    handback('B1 [blocker] README still says the old flag; docs stale\nS2 [should] the PR description claims a check that did not run\nS1 [should] add a test - fixed', 'b2'),
    brief({ id: 'b3', text: 'sol-loop review of example/app#12 round 3' }),
    handback('VERDICT: APPROVE', 'b3'),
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

test('a round reads only results that name its call; a hand-back that names no call stays unmeasured', () => {
  const node = 'delegate-task:thread%3Amcp%3A1234abcd%3Adelegate-task%3Aexport-r1'
  const events = [
    brief({ id: 'd1', text: 'sol-loop review of example/app#5 round 1' }),
    { kind: 'result', id: 'r-d1', at, toolUseId: 'd1', text: JSON.stringify({ nodeId: node, status: 'running' }) },
    brief({ id: 'd2', text: 'sol-loop review of example/app#6 round 1' }),
    // Round 1 of #5 hands back after the brief for #6 went out.
    { kind: 'user', id: 'h1', at, text: `Delegated task node: ${node} (sol-loop r1) [completed]:\nB1 [blocker] the docs are stale` },
    { kind: 'user', id: 'h2', at, text: '<task-notification>\n<task-id>other</task-id>\nS1 [should] a finding from some other task' },
    handback('S1 [should] add a test', 'd2'),
  ]
  const rows = reviewRows({ session: { host: 'claude', id: 's1', hash: 'h', events }, night: '2026-12-03' })
  assert.deepEqual(rows.map(({ pr, findings }) => [pr, findings.blocker, findings.should]), [['example/app#5', 1, 0], ['example/app#6', 0, 1]])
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
  const result = escapedBugs({ rows, since: '2026-10-01', asOf: Date.parse('2026-12-01T00:00:00Z'), weekOf: (time) => isoWeek(new Date(time).toISOString().slice(0, 10)), listMerged: () => list })
  assert.equal(result.status, 'measured')
  assert.deepEqual(result.weeks.map(({ week, reviewedPrs, escapedFixes, pending }) => [week, reviewedPrs, escapedFixes, pending]), [['2026-W45', 2, 2, 0]])
  assert.deepEqual(result.weeks[0].prs.find(({ pr }) => pr === 'example/app#10'), { pr: 'example/app#10', kinds: ['sol-loop'], rounds: 2, fixes: 2 })
  assert.equal(escapedBugs({ rows, since: '2026-10-01', listMerged: () => null }).status, 'unmeasured')
})

test('escaped bugs are counted as of a time: later merges wait for a later time, and pending is judged from it', () => {
  const rows = [{ pr: 'example/app#10', reviewKind: 'sol-loop' }]
  const list = [
    { number: 10, title: 'feat: add export', mergedAt: '2026-11-02T10:00:00Z', files: [{ path: 'src/export.js' }], labels: [] },
    { number: 11, title: 'fix(export): handle empty rows', mergedAt: '2026-11-03T00:01:00Z', files: [{ path: 'src/export.js' }], labels: [] },
  ]
  const weekOf = (time) => (Date.parse('2026-11-02T00:00:00Z') <= time && time < Date.parse('2026-11-09T00:00:00Z') ? '2026-W45' : 'other')
  const at = (time) => escapedBugs({ rows, since: '2026-08-10', asOf: Date.parse(time), weekOf, listMerged: () => list }).weeks
    .map(({ week, reviewedPrs, escapedFixes, pending }) => [week, reviewedPrs, escapedFixes, pending])
  assert.deepEqual(at('2026-11-02T09:00:00Z'), [])
  assert.deepEqual(at('2026-11-03T00:00:00Z'), [['2026-W45', 1, 0, 1]])
  assert.deepEqual(at('2026-11-03T00:02:00Z'), [['2026-W45', 1, 1, 1]])
  assert.deepEqual(at('2026-11-10T00:00:00Z'), [['2026-W45', 1, 1, 0]])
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

const codexModel = (model) => ({ type: 'turn_context', payload: { model } })
const codexCounter = ({ input, cache = 0 }) => ({ input_tokens: input, output_tokens: 0, cached_input_tokens: cache })
const codexSnapshot = (total, last = total) => ({
  type: 'event_msg', payload: {
    type: 'token_count', info: { total_token_usage: codexCounter(total), last_token_usage: codexCounter(last) },
  },
})

test('a restarted Codex counter can start above its previous total', () => {
  assert.deepEqual(codexUsage([
    codexModel('gpt-6.2-sol'), codexSnapshot({ input: 100 }),
    codexModel('gpt-6.1-terra'), codexSnapshot({ input: 100 }), codexSnapshot({ input: 160 }),
    codexSnapshot({ input: 170 }, { input: 10 }),
  ]), [
    { model: 'gpt-6.1-terra', input: 170, output: 0, cacheRead: 0, cacheWrite: 0 },
    { model: 'gpt-6.2-sol', input: 100, output: 0, cacheRead: 0, cacheWrite: 0 },
  ])
})

test('zero Codex usage leaves a session unmeasured', () => {
  assert.deepEqual(codexUsage([codexSnapshot({ input: 0 })]), [])
})

test('a Codex turn context without a model keeps the last named model', () => {
  assert.equal(codexUsage([codexModel('gpt-6.2-sol'), codexModel(undefined), codexSnapshot({ input: 42 })])[0]?.model, 'gpt-6.2-sol')
})

test('Codex auto-review turns keep their model name', () => {
  assert.equal(codexUsage([codexModel('codex-auto-review'), codexSnapshot({ input: 42 })])[0]?.model, 'codex-auto-review')
})

const claudeUsageRow = ({ id, model = 'claude-opus-5-5', input, output = 2, cache = 0 }) => ({
  type: 'assistant',
  message: { id, model, usage: { input_tokens: input, output_tokens: output, cache_read_input_tokens: cache, cache_creation_input_tokens: cache } },
})

test('null cache fields keep the input and output tokens on both hosts', () => {
  assert.deepEqual(
    [claudeUsage([claudeUsageRow({ input: 42, cache: null })])[0]?.input, codexUsage([codexSnapshot({ input: 42, cache: null })])[0]?.input],
    [42, 42],
  )
})

test('Claude usage keeps the highest counter per response and counts unidentified responses separately', () => {
  const rows = [
    claudeUsageRow({ id: 'response', input: 42, output: 1 }),
    claudeUsageRow({ id: 'response', input: 1, output: 10 }),
    claudeUsageRow({ input: 5 }), claudeUsageRow({ input: 7 }),
  ]
  assert.deepEqual(claudeUsage(rows), [{ model: 'claude-opus-5-5', input: 54, output: 14, cacheRead: 0, cacheWrite: 0 }])
})

test('Claude long-context usage stays with its base model', () => {
  assert.equal(claudeUsage([claudeUsageRow({ input: 42, model: 'claude-opus-5-5[1m]' })])[0]?.model, 'claude-opus-5-5')
})

test('guidance observations retain the first observation of each revision until it changes', () => {
  let observations = []
  for (const [now, commit] of [[1, 'aaaaaaa'], [2, 'aaaaaaa'], [3, undefined], [4, 'bbbbbbb'], [5, 'aaaaaaa']]) {
    observations = observeGuidance({ observations, commit, now })
  }
  assert.deepEqual(observations, [{ at: 1, revision: 'aaaaaaa' }, { at: 4, revision: 'bbbbbbb' }, { at: 5, revision: 'aaaaaaa' }])
})

test('missing UUIDs on copied rows do not remove owned Claude prompts', () => {
  const path = writeRows('claude-fork.jsonl', [
    { type: 'system', forkedFrom: { sessionId: 'original' } },
    { type: 'user', message: { content: 'Owned prompt' } },
  ])
  assert.equal(readSession({ host: 'claude', path, sources }).facts.typedPrompts, 1)
})

test('native and wrapped delegate calls share the delegation tool class', () => {
  const call = (namespace, name, args, callId) => ({
    type: 'response_item', payload: { type: 'function_call', namespace, name, arguments: JSON.stringify(args), call_id: callId },
  })
  const path = writeRows('codex-delegation.jsonl', [
    { type: 'session_meta', payload: { id: 'thread', source: 'vscode' } },
    call('collaboration', 'spawn_agent', {}, 'native'),
    call('mcp__t3_code', 'tool_call', { name: 'delegate_task' }, 'wrapped'),
    call('mcp__t3_code', 'tool_call', { name: 'list_threads' }, 'other'),
  ])
  assert.deepEqual(readSession({ host: 'codex', path, sources }).facts.tools, ['delegation', 'delegation', 'connector'])
})

const renderSessionFacts = ({ metrics = [], ledger = [] } = {}) => {
  const guideRoot = mkdtempSync(join(tmpdir(), 'fg-dashboard-session-facts-'))
  const html = renderDashboard({
    paths: { guideRoot, dashboard: join(guideRoot, 'dashboard.html') },
    state: { days: { '2026-12-10': { status: 'finished' } } },
    metrics, ledger,
  })
  return html.split('id="session-facts"')[1].split('<h2>Corrections</h2>')[0]
}

const tokenDay = ({ date, input, cacheRead }) => ({
  instrument: 'nightly', date, week: isoWeek(date),
  sessions: { byModel: { 'claude-opus-5-5': {
    main: { input, output: 10, cacheRead, cacheWrite: 4 },
    child: { input: 3, output: 2, cacheRead: 20, cacheWrite: 1 },
  } } },
})

test('the dashboard compares main and delegate tokens excluding only cache reads', () => {
  const html = renderSessionFacts({ metrics: [tokenDay({ date: '2026-12-02', input: 80, cacheRead: 100 })] })
  assert.match(html, /194 main, 26 delegate/u)
  assert.match(html, /Tokens excluding cache reads/u)
  assert.match(html, /<td>claude-opus-5-5<\/td><td>W49<\/td><td class="n">94<\/td><td class="n">6<\/td>/u)
})

test('the dashboard leaves unmeasured token weeks empty and keys the latest measured week', () => {
  const html = renderSessionFacts({ metrics: [
    tokenDay({ date: '2026-11-18', input: 80, cacheRead: 100 }),
    tokenDay({ date: '2026-12-02', input: 35, cacheRead: 10 }),
  ] })
  assert.doesNotMatch(html, /2026-W(?:48|50): 0 main, 0 delegate/u)
  assert.match(html, /2026-W49: 59 main, 26 delegate/u)
  assert.match(html, /Main 59<\/li>.*Delegate 26<\/li>/u)
})

test('the guidance follow-up rate counts work launches and sends only', () => {
  const html = renderSessionFacts({ ledger: [
    { kind: 'session', host: 'claude', session: 'parent', sessionKind: 'interactive', guidance: 'abcdef0', typedPrompts: 4, models: [] },
    { kind: 'delegate', host: 'claude', session: 'parent', date: '2026-12-02', group: 'work', task: 'work' },
    { kind: 'delegate', host: 'claude', session: 'parent', date: '2026-12-02', group: 'review', task: 'review' },
    { kind: 'follow-up', task: 'work' },
    { kind: 'follow-up', task: 'review' },
    { kind: 'follow-up', task: 'review' },
  ] })
  assert.match(html, /<td>abcdef0<\/td><td class="n">1<\/td><td class="n">4<\/td><td class="n">–<\/td><td class="n">1<\/td>/u)
})

test('the dashboard names each tile\'s week, separates thousands, writes lone points as text, and keys charts with swatches', () => {
  const row = {
    instrument: 'nightly', date: '2026-12-02', week: '2026-W49', night: '2026-12-03', target_theme_corrections: 1200, eligible_prompts: 50, scored_prompts: 40,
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
  const guideRoot = mkdtempSync(join(tmpdir(), 'fg-dashboard-'))
  const html = renderDashboard({
    paths: { guideRoot, dashboard: join(guideRoot, 'dashboard.html') },
    state: { days: { '2026-12-03': { status: 'finished' } } }, metrics: [row], queue: { items: [] }, review,
    ledger: [
      { kind: 'delegate', date: '2026-12-02', task: 't1', group: 'work', restart: false }, { kind: 'delegate', date: '2026-12-02', task: 't2', group: 'work', restart: false },
      { kind: 'follow-up', date: '2026-12-02', task: 't1' },
    ],
  })
  const text = html.replace(/<[^>]+>/gu, ' ').replace(/\s+/gu, ' ')
  for (const label of ['Target-theme corrections, W49 so far 1,200', 'Capture share, W49 so far 50%', 'Hook characters per session, all events, W49 so far 55,810',
    'median of 1 Claude session with 6+ prompts', 'Sol rounds per run, W49 so far 1.33 3 runs', '192,000']) assert.ok(text.includes(label), label)
  assert.ok(text.includes('3,000 per 100 scored prompts (80% scored)'), 'the rate divides by scored prompts and shows coverage')
  assert.ok(text.includes('Target-theme corrections per 100 scored prompts'))
  assert.ok(text.includes('Classify requests Probes Request bytes') && text.includes('finished 40 of 50 2 2 192,000'), 'the nights table splits classify requests from probes')
  assert.ok(text.includes('1.33 in W49'), 'a series with one point is written out')
  assert.ok(text.includes('Work delegates with no follow-up, W49 so far 50% of 2 work delegates'), 'the delegation tile')
  assert.ok(text.includes('Follow-ups per work delegate') && text.includes('Cancels and restarts'), 'the delegation charts')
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

// A parent session for the delegate tests: each call is a tool event with its result.
const parent = ({ id = 'p1', calls, extra = [] }) => ({
  host: 'claude', id, hash: `h-${id}`, cwds: [root], kind: 'interactive',
  events: [...calls.flatMap(({ name, input, result, at: when = at, toolUseId }) => [
    { kind: 'tool', id: toolUseId, at: when, name, input, toolUseId },
    ...(result === undefined ? [] : [{ kind: 'result', id: `r-${toolUseId}`, at: when, toolUseId, text: result }]),
  ]), ...extra],
})
const delegateCall = ({ toolUseId, task, thread, role = 'implementation', title = 'Build the export', when = at }) => ({
  name: 'mcp__t3-code__delegate_task', toolUseId, at: when, input: { role, title },
  result: JSON.stringify({ taskId: task, childThreadId: thread, childNodeId: `node-${task}`, providerInstanceId: 'codex' }),
})
const sendCall = ({ toolUseId, thread, message = 'Please also cover the empty case.', when = at }) => ({ name: 'mcp__t3-code__t3_thread_send', toolUseId, at: when, input: { threadId: thread, message, mode: 'queue' } })

test('a hand-back marks later follow-ups by the node its delegate_task result named, or by a native call\'s tool-use id', () => {
  const node = 'delegated-task:command%3Amcp%3Aexample%3Adelegate-task%3Aexport'
  const session = parent({
    calls: [
      { ...delegateCall({ toolUseId: 'd1', task: 'task-1', thread: 'thread-1' }), result: JSON.stringify({ taskId: 'task-1', childThreadId: 'thread-1', childNodeId: `node:${node}` }) },
      { name: 'Agent', toolUseId: 'toolu_agent_1', input: { subagent_type: 'reviewer', description: 'Review' }, result: 'Started.\nagentId: ag-12345678' },
    ],
    extra: [
      { kind: 'user', id: 'h1', at, text: `Delegated task node:${node} (Export) [completed]:\nDone` },
      { kind: 'user', id: 'h2', at, text: '<task-notification>\n<tool-use-id>toolu_agent_1</tool-use-id>\nDone\n</task-notification>' },
    ],
  })
  const { delegates } = readDelegates([session])
  assert.deepEqual(delegates.map(({ handbacks }) => handbacks.length), [1, 1])
})

test('a hand-back for round 1 does not mark a sibling delegate whose node id starts with the same text', () => {
  const node = (round) => `delegated-task:command%3Amcp%3Aexample%3Adelegate-task%3Asol-loop-pr-${round}`
  const call = (round, toolUseId) => ({ ...delegateCall({ toolUseId, task: `task-${round}`, thread: `thread-${round}` }), result: JSON.stringify({ taskId: `task-${round}`, childThreadId: `thread-${round}`, childNodeId: `node:${node(round)}` }) })
  const session = parent({
    calls: [call('r12', 'd12'), call('r1', 'd1')],
    extra: [{ kind: 'user', id: 'h1', at, text: `Delegated task node:${node('r1')} (Review) [completed]:\nDone` }],
  })
  const { delegates } = readDelegates([session])
  assert.deepEqual(delegates.map(({ taskId, handbacks }) => [taskId, handbacks.length]), [['task-r12', 0], ['task-r1', 1]])
})

test('a send links to a delegate only from the transcript that launched it or a fork of it', () => {
  const launch = delegateCall({ toolUseId: 'd1', task: 'task-1', thread: 'thread-1' })
  const launcher = parent({ id: 'personal-parent', calls: [launch] })
  const fork = parent({ id: 'fork', calls: [launch, sendCall({ toolUseId: 's-fork', thread: 'thread-1' })] })
  const workParent = parent({ id: 'work-parent', calls: [sendCall({ toolUseId: 's-work', thread: 'thread-1' })] })
  const codexParent = { ...parent({ id: 'codex-parent', calls: [sendCall({ toolUseId: 's-codex', thread: 'thread-1' })] }), host: 'codex' }
  const { delegates, otherSends } = readDelegates([launcher, fork, workParent, codexParent])
  assert.deepEqual(delegates[0].followUps.map(({ event }) => event.toolUseId), ['s-fork'])
  assert.deepEqual(otherSends.map(({ event }) => event.toolUseId).sort(), ['s-codex', 's-work'])
})

test('a launch whose result only another copy holds is found whichever copy is read first', () => {
  const launch = delegateCall({ toolUseId: 'd1', task: 'task-1', thread: 'thread-1' })
  // A fork copied the call before its result came back.
  const fork = parent({ id: 'fork', calls: [{ ...launch, result: undefined }] })
  const launcher = parent({ id: 'launcher', calls: [launch, sendCall({ toolUseId: 's1', thread: 'thread-1' })] })
  for (const sessions of [[fork, launcher], [launcher, fork]]) {
    const { delegates } = readDelegates(sessions)
    assert.deepEqual(delegates.map(({ followUps }) => followUps.length), [1], sessions[0].id)
  }
})

test('a launch whose result came after its local midnight is no delegate, so a later send goes to another thread', () => {
  const midnight = new Date(2026, 11, 2).getTime()
  const time = (seconds) => new Date(midnight + seconds * 1000).toISOString()
  const launch = delegateCall({ toolUseId: 'd1', task: 'task-1', thread: 'thread-1', when: time(-10) })
  const session = parent({ calls: [{ ...launch, result: undefined }, sendCall({ toolUseId: 's1', thread: 'thread-1', when: time(10) })] })
  session.events.push({ kind: 'result', id: 'r-d1', at: time(5), toolUseId: 'd1', text: launch.result })
  const { delegates, otherSends } = readDelegates([session])
  assert.deepEqual([delegates.length, otherSends.map(({ event }) => event.toolUseId)], [0, ['s1']])
})

test('a restart is found through a fork whichever copy is read first', () => {
  const first = delegateCall({ toolUseId: 'd1', task: 'task-1', thread: 'thread-1' })
  const again = delegateCall({ toolUseId: 'd2', task: 'task-2', thread: 'thread-2', when: '2026-12-02T11:00:00.000Z' })
  const fork = parent({ id: 'fork', calls: [first] })
  const launcher = parent({ id: 'launcher', calls: [first, again] })
  for (const sessions of [[fork, launcher], [launcher, fork]]) {
    const { delegates } = readDelegates(sessions)
    assert.deepEqual(delegates.map(({ taskId, restart }) => [taskId, restart]).sort(), [['task-1', false], ['task-2', true]], sessions[0].id)
  }
})

test('a launch, send, and cancel made through T3 Code\'s generic tool_call count like direct calls', () => {
  const wrap = ({ toolUseId, name, args, result }) => ({ name: 'mcp__t3-code__tool_call', toolUseId, input: { name, arguments: args }, result })
  const session = parent({ calls: [
    wrap({ toolUseId: 'd1', name: 'delegate_task', args: JSON.stringify({ role: 'implementation', title: 'Build the export' }), result: JSON.stringify({ taskId: 'task-1', childThreadId: 'thread-1' }) }),
    wrap({ toolUseId: 's1', name: 'mcp__t3-code__t3_thread_send', args: { threadId: 'thread-1', message: 'Cover the empty case too.', mode: 'steer' } }),
    wrap({ toolUseId: 'x1', name: 'task_cancel', args: { taskId: 'task-1' } }),
  ] })
  const { delegates } = readDelegates([session])
  assert.deepEqual(delegates.map(({ role, followUps, cancel }) => [role, followUps.map(({ mode }) => mode), cancel?.toolUseId]), [['implementation', ['steer'], 'x1']])
})

test('a hand-back in a later part of a Codex message, after a host part, marks later follow-ups', () => {
  const parts = ['<environment_context>cwd</environment_context>', 'Delegated task node:node-task-1 (Export) [completed]:\nDone']
  const session = parent({
    calls: [delegateCall({ toolUseId: 'd1', task: 'task-1', thread: 'thread-1' }), sendCall({ toolUseId: 's1', thread: 'thread-1', when: '2026-12-02T11:00:00.000Z' })],
    extra: [{ kind: 'user', id: 'h1', at: '2026-12-02T10:30:00.000Z', text: parts.join('\n'), parts }],
  })
  const rows = delegateRows({ ...readDelegates([session]), date: '2026-12-02', night: '2026-12-03', sourceOf: () => sources[0] })
  assert.deepEqual(rows.filter(({ kind }) => kind === 'follow-up').map(({ afterHandback }) => afterHandback), [true])
})

test('a Codex native agent counts as a delegate, with its sends and its close, in a raw rollout', () => {
  const when = (minute) => `2026-12-02T10:${String(minute).padStart(2, '0')}:00.000Z`
  const call = ({ minute, id, name, args, namespace = 'collaboration' }) => ({ type: 'response_item', timestamp: when(minute), payload: { type: 'function_call', ...(namespace ? { namespace } : {}), name, arguments: JSON.stringify(args), call_id: id } })
  const output = ({ minute, id, value }) => ({ type: 'response_item', timestamp: when(minute), payload: { type: 'function_call_output', call_id: id, output: JSON.stringify(value) } })
  const path = writeRows('codex-native.jsonl', [
    { type: 'session_meta', timestamp: when(0), payload: { id: 'native-parent', cwd: root, source: 'cli', timestamp: when(0) } },
    { ...codexUser([codexText('Build the export')]), timestamp: when(0) },
    // Current Codex: the collaboration namespace, and the child's task path.
    call({ minute: 1, id: 'c1', name: 'spawn_agent', args: { task_name: 'export', agent_type: 'worker', message: 'Build it.' } }),
    output({ minute: 1, id: 'c1', value: { task_name: '/root/export' } }),
    call({ minute: 2, id: 'c2', name: 'send_message', args: { target: '/root/export', message: 'Cover the empty case too.' } }),
    call({ minute: 3, id: 'c3', name: 'followup_task', args: { target: '/root/export', message: 'And the error path.' } }),
    // An earlier Codex: no namespace, and an agent ID.
    call({ minute: 4, id: 'c4', name: 'spawn_agent', namespace: null, args: { agent_type: 'reviewer', message: 'Review it.' } }),
    output({ minute: 4, id: 'c4', value: { agent_id: 'native-child' } }),
    call({ minute: 5, id: 'c5', name: 'send_input', namespace: null, args: { id: 'native-child', message: 'Check the tests too.' } }),
    call({ minute: 6, id: 'c6', name: 'close_agent', namespace: null, args: { id: 'native-child' } }),
  ])
  const session = readSession({ host: 'codex', path, sources })
  const { delegates } = readDelegates([session])
  assert.deepEqual(delegates.map(({ role, native, followUps, cancel }) => [role, native, followUps.length, Boolean(cancel)]), [['general', true, 2, false], ['review', true, 1, true]])
})

test('Codex native agents with one task path in two parents stay apart; a relative target finds the sender\'s own child', () => {
  const later = (minute) => `2026-12-02T10:${String(minute).padStart(2, '0')}:00.000Z`
  const spawn = (id) => ({ name: 'spawn_agent', toolUseId: id, at: later(1), input: { task_name: 'review', agent_type: 'reviewer' }, result: JSON.stringify({ task_name: '/root/review' }) })
  const send = (id, target, minute) => ({ name: 'send_message', toolUseId: id, at: later(minute), input: { target, message: 'Check the tests too.' } })
  const a = { ...parent({ id: 'a', calls: [spawn('ca'), send('a1', '/root/review', 2), send('a2', 'review', 3), { name: 'close_agent', toolUseId: 'a3', at: later(4), input: { target: '/root/review' } }] }), host: 'codex' }
  const b = { ...parent({ id: 'b', calls: [spawn('cb'), send('b1', '/root/review', 2)] }), host: 'codex' }
  // A full path to another agent's child never matches the local one by its last part.
  const peer = { ...parent({ id: 'peer', calls: [spawn('cp'), send('p1', '/root/peer/review', 2), { name: 'close_agent', toolUseId: 'p2', at: later(4), input: { target: '/root/peer/review' } }] }), host: 'codex' }
  const { delegates: [own], otherSends: external } = readDelegates([peer])
  assert.deepEqual([own.followUps.length, Boolean(own.cancel), external.length], [0, false, 1])
  for (const sessions of [[a, b], [b, a]]) {
    const { delegates, otherSends } = readDelegates(sessions)
    const bySession = Object.fromEntries(delegates.map((delegate) => [delegate.session.id, [delegate.followUps.length, Boolean(delegate.cancel)]]))
    assert.deepEqual([bySession, otherSends.length], [{ a: [2, true], b: [1, false] }, 0], sessions[0].id)
    const ids = delegateRows({ delegates, date: '2026-12-02', night: '2026-12-03', sourceOf: () => sources[0] }).filter(({ kind }) => kind === 'delegate').map(({ id }) => id)
    assert.equal(new Set(ids).size, 2)
  }
})

test('a delegate\'s role is one of a fixed set, and anything else is general', () => {
  const calls = ['Reviewer', 'critic', 'implementation', 'design', 'research', 'test', 'PLANTROLE-secret', 'docs', null]
    .map((role, index) => delegateCall({ toolUseId: `d${index}`, task: `task-${index}`, thread: `thread-${index}`, role, title: `Task ${'abcdefghi'[index]}` }))
  const { delegates } = readDelegates([parent({ calls })])
  assert.deepEqual(delegates.map(({ role }) => role), ['review', 'review', 'implementation', 'design', 'research', 'test', 'general', 'general', 'general'])
})

test('work delegates whose titles are empty once rounds and digits go are never restarts', () => {
  const calls = ['', 'Round 2', 'r3', 'Export', 'Export round 2']
    .map((title, index) => delegateCall({ toolUseId: `d${index}`, task: `task-${index}`, thread: `thread-${index}`, title }))
  const { delegates } = readDelegates([parent({ calls })])
  assert.deepEqual(delegates.map(({ restart }) => restart), [false, false, false, false, true])
})

test('a send to the sender\'s child is a follow-up, a send to another thread is not, and SendMessage to an agent ID is one', () => {
  const session = parent({ calls: [
    delegateCall({ toolUseId: 'd1', task: 'task-1', thread: 'thread-1' }),
    sendCall({ toolUseId: 's1', thread: 'thread-1' }),
    sendCall({ toolUseId: 's2', thread: 'thread-peer' }),
    { name: 'Agent', toolUseId: 'a1', input: { subagent_type: 'reviewer', description: 'Review' }, result: 'Done.\nagentId: ag-1' },
    { name: 'SendMessage', toolUseId: 'm1', input: { to: 'ag-1', message: 'Check the tests too.' } },
  ] })
  const { delegates, otherSends } = readDelegates([session])
  assert.deepEqual(delegates.map(({ native, followUps }) => [native, followUps.length]), [[false, 1], [true, 1]])
  assert.equal(otherSends.length, 1)
})

test('a Codex result yields the task and child IDs, whether its JSON is plain or escaped in a string', () => {
  const escaped = JSON.stringify({ content: [{ type: 'text', text: JSON.stringify({ taskId: 'task-2', childThreadId: 'thread-2' }) }] })
  const remote = `Started.\n${JSON.stringify({ taskId: 'task-3', remoteChild: { threadId: 'thread-3', environmentId: 'e' } })}`
  const session = { ...parent({ calls: [
    { name: 'mcp__t3-code__delegate_task', toolUseId: 'c1', input: { role: 'implementation' }, result: escaped },
    { name: 'mcp__t3-code__delegate_task', toolUseId: 'c2', input: { role: 'implementation' }, result: remote },
    sendCall({ toolUseId: 'c3', thread: 'thread-2' }), sendCall({ toolUseId: 'c4', thread: 'thread-3' }),
  ] }), host: 'codex' }
  const { delegates } = readDelegates([session])
  assert.deepEqual(delegates.map(({ taskId, remote: isRemote, followUps }) => [taskId, isRemote, followUps.length]), [['task-2', false, 1], ['task-3', true, 1]])
})

test('a forked copy of a parent transcript adds no rows', () => {
  const calls = [delegateCall({ toolUseId: 'd1', task: 'task-1', thread: 'thread-1' }), sendCall({ toolUseId: 's1', thread: 'thread-1' })]
  const rowsOf = (sessions) => delegateRows({ ...readDelegates(sessions), date: '2026-12-02', night: '2026-12-03', sourceOf: () => sources[0] })
  assert.deepEqual(rowsOf([parent({ calls }), parent({ id: 'fork', calls })]).map(({ kind }) => kind), rowsOf([parent({ calls })]).map(({ kind }) => kind))
  assert.deepEqual(rowsOf([parent({ calls })]).map(({ kind }) => kind), ['delegate', 'follow-up'])
})

test('the delegation summary splits work from review and counts follow-ups, the no-follow-up share, cancels, and restarts', () => {
  const later = '2026-12-02T11:00:00.000Z'
  const session = parent({ calls: [
    delegateCall({ toolUseId: 'd1', task: 'task-1', thread: 'thread-1' }),
    sendCall({ toolUseId: 's1', thread: 'thread-1' }), sendCall({ toolUseId: 's2', thread: 'thread-1' }),
    { name: 'mcp__t3-code__task_cancel', toolUseId: 'x1', input: { taskId: 'task-1' } },
    delegateCall({ toolUseId: 'd2', task: 'task-2', thread: 'thread-2', title: 'Build the export round 2', when: later }),
    delegateCall({ toolUseId: 'd3', task: 'task-3', thread: 'thread-3', role: 'review', title: 'Review', when: later }),
    sendCall({ toolUseId: 's3', thread: 'thread-3', when: later }),
    sendCall({ toolUseId: 's4', thread: 'thread-elsewhere', when: later }),
  ] })
  const { delegates, otherSends } = readDelegates([session])
  const rows = delegateRows({ delegates, otherSends, date: '2026-12-02', night: '2026-12-03', sourceOf: () => sources[0] })
  assert.deepEqual(delegationBlock({ rows }), { delegates: { work: 2, review: 1 }, follow_ups: 3, with_follow_ups: 2, cancelled: 1, restarts: 1, sends_to_other_threads: 1 })
  const [week] = delegationWeeks(rows)
  assert.deepEqual({ ...week, week: null }, { week: null, work: 2, review: 1, followUpsPerWork: 1, shareNoFollowUp: 0.5, cancelled: 1, restarts: 1 })
})

test('a child thread\'s brief after a separate host event is still the brief, never a prompt', () => {
  const path = writeRows('codex-env.jsonl', [
    { type: 'session_meta', payload: { id: 'c2', cwd: root, source: 'cli' } },
    codexUser([codexText('<environment_context>cwd</environment_context>')]),
    codexUser([codexText('Role: Reviewer. Review the export diff PLANTBRIEF.')]),
    { type: 'response_item', payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Reviewed.' }] } },
    codexUser([codexText('thanks, now check the tests')]),
  ])
  const value = readSession({ host: 'codex', path, sources })
  assert.equal(value.kind, 'delegate')
  assert.deepEqual(value.prompts.map(({ text }) => text), ['thanks, now check the tests'])
})

test('a prompt the user typed in a T3 child thread is counted but not eligible; the brief that opened it is not a prompt', () => {
  const path = writeRows('claude.jsonl', [
    { type: 'user', uuid: 'u1', message: { content: '[T3 Code: the agent in T3 thread "a" sent this message, not the user.]\nAct as the implementation sub-agent. Build it.' } },
    { type: 'assistant', uuid: 'a1', message: { content: [{ type: 'text', text: 'Built it.' }] } },
    { type: 'user', uuid: 'u2', message: { content: 'Act as if the cache is cold, then rerun.' } },
    { type: 'assistant', uuid: 'a2', message: { content: [{ type: 'text', text: 'Reran.' }] } },
    { type: 'user', uuid: 'u3', message: { content: 'no, keep the old name' } },
  ].map((row) => ({ ...row, sessionId: 'child', cwd: root })))
  const value = readSession({ host: 'claude', path, sources })
  assert.deepEqual([value.kind, value.eligible], ['delegate', false])
  assert.deepEqual(value.prompts.map(({ text }) => text), ['Act as if the cache is cold, then rerun.', 'no, keep the old name'])
})

test('a report published again under its ID adds no second history entry; a new ID adds one', () => {
  const guideRoot = mkdtempSync(join(tmpdir(), 'fg-history-'))
  const paths = dreamPaths(guideRoot)
  mkdirSync(paths.dir, { recursive: true })
  const night = '2026-12-03'
  publishReport({ paths, night, text: 'Tonight.', latest: true, id: `report:${night}:1` })
  // As after a crash between the history and report.json writes: recovery publishes it again.
  publishReport({ paths, night, text: 'Tonight.', latest: true, id: `report:${night}:1` })
  publishReport({ paths, night, text: 'A rerun.', latest: true, id: `report:${night}:2` })
  assert.equal(readFileSync(paths.history, 'utf8').split(`## ${night}\n`).length - 1, 2)
  assert.equal(JSON.parse(readFileSync(paths.report, 'utf8')).id, `report:${night}:2`)
})
