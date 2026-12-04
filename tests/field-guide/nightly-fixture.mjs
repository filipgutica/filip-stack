// Synthetic machines for the nightly job tests: a HOME with Claude and Codex transcripts, a
// guide, opted-in sources, stub binaries on PATH, and a fake OpenAI-compatible endpoint.
import { execFileSync, spawn } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { fieldGuideSkillRoot } from './plugin-paths.mjs'

const dreamScript = fileURLToPath(new URL('scripts/field-guide-dream.mjs', fieldGuideSkillRoot))
export const fieldGuideScript = fileURLToPath(new URL('scripts/field-guide.mjs', fieldGuideSkillRoot))
export const faultPreload = fileURLToPath(new URL('./dream-fault-preload.mjs', import.meta.url))

const pad = (value) => String(value).padStart(2, '0')
const localDate = (date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`

/** Tonight and the activity date before it, with a time on that date. Tests run with TZ=UTC. */
export const nightDates = () => {
  const now = new Date()
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1, 10)
  return { night: localDate(now), date: localDate(yesterday), at: (minutes = 0) => new Date(yesterday.getTime() + minutes * 60000).toISOString() }
}

const writeJsonl = ({ path, rows }) => {
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, `${rows.map((row) => JSON.stringify(row)).join('\n')}\n`)
}

const stub = ({ dir, name, script }) => {
  const path = join(dir, name)
  writeFileSync(path, `#!/bin/sh\n${script}\n`)
  chmodSync(path, 0o755)
}

export const createGitRepo = (repoRoot) => {
  mkdirSync(repoRoot, { recursive: true })
  writeFileSync(join(repoRoot, 'README.md'), '# Test\n')
  for (const args of [
    ['init'], ['config', 'user.name', 'Field Guide Test'], ['config', 'user.email', 'field-guide@example.test'], ['add', 'README.md'],
    ['commit', '-m', 'test: initialize repository'], ['remote', 'add', 'origin', `git@github.com:example/${repoRoot.split('/').at(-1)}.git`],
  ]) execFileSync('git', ['-C', repoRoot, ...args], { stdio: 'ignore' })
  return repoRoot
}

/**
 * A machine: HOME, guide root, a personal source with one repository, a work source, and stubs
 * for gh, systemctl, and launchctl that log their arguments. `gh` prints $GH_FIXTURE when set.
 */
export const createMachine = () => {
  const root = mkdtempSync(join(tmpdir(), 'fg-nightly-'))
  const home = join(root, 'home')
  const guideRoot = join(home, '.field-guide')
  const personal = createGitRepo(join(home, 'code', 'app'))
  const work = join(home, 'work', 'svc')
  const outside = join(home, 'elsewhere')
  const bin = join(root, 'bin')
  const stubLog = join(root, 'stub.log')
  for (const dir of [guideRoot, work, outside, bin]) mkdirSync(dir, { recursive: true })
  stub({ dir: bin, name: 'gh', script: `echo "gh $*" >> "${stubLog}"\nif [ -n "$GH_FIXTURE" ]; then cat "$GH_FIXTURE"; else exit 1; fi` })
  for (const name of ['systemctl', 'launchctl']) stub({ dir: bin, name, script: `echo "${name} $*" >> "${stubLog}"` })
  // Target themes: the classifier keeps only these keys. One names a work deny term.
  const themes = join(root, 'themes.json')
  writeFileSync(themes, JSON.stringify({ themes: ['Explanation too dense, explain simply', 'Standing miss', 'Name owners', 'Ask team', 'Plain rule', 'Hooli escalations'].map((theme) => ({ theme })) }))
  const env = {
    ...process.env,
    HOME: home,
    CLAUDE_CONFIG_DIR: join(home, '.claude'),
    CODEX_HOME: join(home, '.codex'),
    XDG_CONFIG_HOME: join(home, '.config'),
    TZ: 'UTC',
    PATH: `${bin}:${process.env.PATH}`,
    T3CODE_THREAD_ID: '',
  }
  return { root, home, guideRoot, personal, work, outside, bin, stubLog, themes, env }
}

export const writeConfig = ({ machine, endpoint = null, extra = {} }) => {
  writeFileSync(join(machine.guideRoot, 'config.json'), JSON.stringify({
    dream: {
      sources: [{ root: machine.personal }, { root: machine.work, work: true, denyTerms: ['Globex', 'Hooli'] }],
      ...(endpoint ? { endpoint } : {}),
      targetThemes: machine.themes,
      ...extra,
    },
  }, null, 2))
}

let sequence = 0
const nextId = () => `00000000-0000-4000-8000-${String((sequence += 1)).padStart(12, '0')}`

/** Claude transcript rows. */
export const claude = {
  user: ({ text, at, ...extra }) => ({ type: 'user', uuid: nextId(), timestamp: at, message: { role: 'user', content: text }, ...extra }),
  assistant: ({ text, at }) => ({ type: 'assistant', uuid: nextId(), timestamp: at, message: { role: 'assistant', content: [{ type: 'text', text }] } }),
  thinking: ({ text, at }) => ({ type: 'assistant', uuid: nextId(), timestamp: at, message: { role: 'assistant', content: [{ type: 'thinking', thinking: text }] } }),
  tool: ({ name, input, at, id = `toolu_${nextId()}` }) => ({ type: 'assistant', uuid: nextId(), timestamp: at, message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input }] } }),
  result: ({ toolUseId, text, at }) => ({ type: 'user', uuid: nextId(), timestamp: at, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: toolUseId, content: text }] } }),
  attachment: ({ text, at }) => ({ type: 'attachment', uuid: nextId(), timestamp: at, attachment: { type: 'hook_additional_context', hookEvent: 'UserPromptSubmit', content: text } }),
}

/** Writes a Claude session; every row gets the session ID and the cwd. */
export const writeClaudeSession = ({ machine, id, cwd, rows, subagent = false }) => {
  const dir = join(machine.env.CLAUDE_CONFIG_DIR, 'projects', cwd.replace(/[^a-zA-Z0-9]/gu, '-'))
  const path = subagent ? join(dir, id, 'subagents', `agent-${id}.jsonl`) : join(dir, `${id}.jsonl`)
  writeJsonl({ path, rows: rows.map((row) => ({ ...row, sessionId: id, cwd })) })
  return path
}

/** Writes a Codex rollout. `source` is a string for a main thread, an object for a subagent. */
export const writeCodexSession = ({ machine, id, cwd, at, items, source = 'vscode' }) => {
  const path = join(machine.env.CODEX_HOME, 'sessions', '2026', '12', '01', `rollout-${id}.jsonl`)
  writeJsonl({
    path,
    rows: [
      { type: 'session_meta', timestamp: at, payload: { id, cwd, source, timestamp: at } },
      ...items.map((payload) => ({ type: 'response_item', timestamp: at, payload })),
    ],
  })
  return path
}

export const codex = {
  user: (text) => ({ type: 'message', role: 'user', content: [{ type: 'input_text', text }] }),
  assistant: (text) => ({ type: 'message', role: 'assistant', content: [{ type: 'output_text', text }] }),
  call: ({ name, args, namespace }) => ({ type: 'function_call', ...(namespace ? { namespace } : {}), name, arguments: JSON.stringify(args), call_id: `call_${nextId()}` }),
}

/** Runs a CLI without blocking this process, so a fake server in it can answer. */
export const runCli = ({ machine, args, script = dreamScript, env = {}, preload = null }) => new Promise((resolvePromise) => {
  const child = spawn(process.execPath, [...(preload ? ['--import', preload] : []), script, ...args], { env: { ...machine.env, ...env } })
  let stdout = ''
  let stderr = ''
  child.stdout.on('data', (chunk) => { stdout += chunk })
  child.stderr.on('data', (chunk) => { stderr += chunk })
  child.on('close', (status) => resolvePromise({ status, stdout, stderr }))
})

/**
 * Default classifier for the fake endpoint: a prompt that starts with "no," or "nope" is a durable
 * correction on the explain-simply theme; "task-only" makes it a task correction.
 */
const defaultClassify = ({ item }) => {
  const correction = /^(?:no,|nope)/iu.test(item.prompt)
  return {
    id: item.id,
    correction,
    durable: correction && !/task-only/u.test(item.prompt),
    theme: correction ? (/standing-miss/u.test(item.prompt) ? 'standing-miss' : 'explanation-too-dense-explain-simply') : null,
    recordId: /cite r1/u.test(item.prompt) ? 'r1' : null,
    confidence: 'high',
    paraphrase: correction ? 'Explain simply, one idea per line.' : '',
    ...(item.work ? { generality: /repo-specific/u.test(item.prompt) ? 'repo-specific' : 'general' } : {}),
  }
}

/**
 * Default follow-up classifier: a message that says "missed" is a durable brief-gap correction
 * for the brief; any other is no correction.
 */
const defaultFollowUp = ({ item }) => {
  const correction = /\bmissed\b/iu.test(item.text)
  return {
    id: item.id, correction, cause: correction ? 'brief-gap' : 'none', durable: correction, target: correction ? 'brief' : null, confidence: 'high',
    paraphrase: correction ? 'Name the edge cases a task must cover in the brief.' : '',
    ...(item.work ? { generality: 'general' } : {}),
  }
}

// A chat completion that classifies every item of a batch, by the batch's instructions, or
// answers a probe with "ok".
const classified = ({ parsed, classify, classifyFollowUp }) => {
  const content = parsed.messages[1].content
  const answer = parsed.messages[0].content.startsWith('You classify follow-up') ? classifyFollowUp : classify
  const reply = content.startsWith('{') ? JSON.stringify({ items: JSON.parse(content).items.map((item) => answer({ item })) }) : 'ok'
  return { choices: [{ message: { role: 'assistant', content: reply }, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 12 } }
}

/**
 * A fake OpenAI-compatible endpoint. Records every request body as text. `respond` decides the
 * reply for each request; the default classifies every item with `classify`.
 */
export const startEndpoint = async ({ respond = null, classify = defaultClassify, classifyFollowUp = defaultFollowUp } = {}) => {
  const requests = []
  const server = createServer(async (request, response) => {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const body = Buffer.concat(chunks).toString('utf8')
    requests.push(body)
    const parsed = JSON.parse(body)
    const reply = respond?.({ parsed, index: requests.length - 1 }) ?? { body: classified({ parsed, classify, classifyFollowUp }) }
    response.writeHead(reply.status ?? 200, { 'content-type': 'application/json', ...reply.headers })
    response.end(typeof reply.body === 'string' ? reply.body : JSON.stringify(reply.body))
  })
  await new Promise((resolvePromise) => server.listen(0, '127.0.0.1', resolvePromise))
  return { url: `http://127.0.0.1:${server.address().port}/v1/chat/completions`, requests, close: () => new Promise((resolvePromise) => server.close(resolvePromise)) }
}
