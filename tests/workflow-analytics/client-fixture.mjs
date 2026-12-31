import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { claude, createMachine, nightDates, runCli, startEndpoint, writeClaudeSession, writeConfig } from '../field-guide/nightly-fixture.mjs'
import { releaseBeforeCutover, scriptAt } from '../field-guide/older-cli.mjs'
import privateStrings from './private-strings.json' with { type: 'json' }

/**
 * Field Guide's nightly from the last release that measured review rounds, delegates, and
 * sessions. Workflow Analytics imports what that release wrote and compares parity against it.
 */
export const measuringFieldGuide = () => scriptAt({ commit: releaseBeforeCutover, name: 'field-guide-dream.mjs' })

export const plugin = new URL('../../plugins/workflow-analytics/', import.meta.url)

/** Listens on a loopback port until the test ends and returns the server's origin. */
export const listenLocal = async (t, server) => {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())
  return `http://127.0.0.1:${server.address().port}`
}

const script = fileURLToPath(new URL('scripts/workflow-analytics.mjs', plugin))
const { date, night, at } = nightDates()
export { date, night }

export const scratch = (t) => {
  const machine = createMachine()
  t.after(() => rmSync(machine.root, { recursive: true, force: true }))
  const root = join(machine.home, '.workflow-analytics')
  const run = (args) => runCli({ machine, script, args: [...args, '--root', root] })
  const cli = async (...args) => {
    const result = await run(args)
    assert.equal(result.status, 0, result.stderr)
    return JSON.parse(result.stdout)
  }
  const setup = (url = 'https://hub.example.ts.net', ...flags) => cli('setup', '--hub', url, '--source', machine.personal, '--no-enable', ...(flags.includes('--since') ? [] : ['--since', date]), ...flags)
  return { machine, root, run, cli, setup }
}

export const session = ({ machine, text, rounds = true, role = 'review' }) => {
  const use = claude.tool({
    name: 'mcp__t3-code__delegate_task', at: at(1),
    input: { role, title: `Round 1 for ${privateStrings[2]}#5`, task: text },
  })
  return writeClaudeSession({
    machine, id: role === 'review' ? privateStrings[4] : 'synthetic-work', cwd: machine.personal,
    rows: [
      claude.user({ text, at: at() }),
      ...(rounds ? [use, claude.result({
        toolUseId: use.message.content[0].id, at: at(2),
        text: `{"taskId":"${role === 'review' ? privateStrings[6] : 'synthetic-work'}","providerInstanceId":"codex"}\nShould: ${privateStrings[1]}\nVERDICT: APPROVE`,
      })] : []),
    ],
  })
}

/** A Claude session on `on` that runs one review-loop round for example/app#7 through a delegate. */
export const reviewRoundOn = ({ machine, on, result = 'VERDICT: APPROVE' }) => {
  const review = claude.tool({ name: 'mcp__t3-code__delegate_task', at: `${on}T09:01:00.000Z`, input: { role: 'review', title: 'Round 1 for example/app#7', task: 'Check the export. review-loop round 1.' } })
  writeClaudeSession({ machine, id: 'review-before', cwd: machine.personal, rows: [
    claude.user({ text: 'Check the export. review-loop round 1.', at: `${on}T09:00:00.000Z` }), review,
    claude.result({ toolUseId: review.message.content[0].id, at: `${on}T09:02:00.000Z`, text: `{"taskId":"review-task","providerInstanceId":"codex"}\n${result}` }),
  ] })
}

export const plantPrivateStrings = ({ machine, root }) => {
  session({ machine, text: privateStrings.join(' ') })
  writeFileSync(join(root, 'classifiers.json'), JSON.stringify({
    'review-loop': privateStrings[4], 'docs-drift': privateStrings[1],
  }))
  const directory = join(machine.home, '.agents')
  mkdirSync(directory, { recursive: true })
  writeFileSync(join(directory, '.filip-stack-host-config.json'), JSON.stringify({ commit: privateStrings[6] }))
}

/** A scratch client whose machine also runs Field Guide's nightly job, with a review and a work delegate. */
export const scratchWithFieldGuide = async (t) => {
  const client = scratch(t)
  const { machine } = client
  const endpoint = await startEndpoint()
  t.after(endpoint.close)
  writeConfig({ machine, endpoint: endpoint.url, extra: { reportHour: 0 } })
  session({ machine, text: 'Check the workflow. review-loop round 1.' })
  session({ machine, text: 'Implement the workflow change.', role: 'implementation' })
  return client
}

export const syntheticUi = (root) => {
  const uiDirectory = join(root, 'ui')
  mkdirSync(join(uiDirectory, 'assets'), { recursive: true })
  const shell = '<!doctype html><html lang="en"><!-- hub-page-data --></html>'
  const asset = 'console.log("synthetic")\n'
  writeFileSync(join(uiDirectory, 'index.html'), shell)
  writeFileSync(join(uiDirectory, 'assets', 'app.js'), asset)
  writeFileSync(join(uiDirectory, 'manifest.json'), JSON.stringify({
    dataVersion: 3, sourceTree: 'a'.repeat(40),
    files: {
      'index.html': { contentType: 'text/html; charset=utf-8', sha256: createHash('sha256').update(shell).digest('hex') },
      'assets/app.js': { contentType: 'text/javascript; charset=utf-8', sha256: createHash('sha256').update(asset).digest('hex') },
    },
  }))
  return uiDirectory
}
