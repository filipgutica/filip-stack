import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { chmodSync, existsSync, linkSync, mkdirSync, readFileSync, readlinkSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { readSmallJson } from '../../plugins/workflow-analytics/scripts/client-files.mjs'
import { dateBefore, localDate } from '../../plugins/workflow-analytics/scripts/dream-calendar.mjs'
import { openLedger } from '../../plugins/workflow-analytics/scripts/client-ledger.mjs'
import { collectDays } from '../../plugins/workflow-analytics/scripts/dream-collect.mjs'
import { readDelegates } from '../../plugins/workflow-analytics/scripts/dream-delegates.mjs'
import { wireKey } from '../../plugins/workflow-analytics/scripts/dream-wire.mjs'
import { ledgerDays } from '../../plugins/workflow-analytics/scripts/dream-wire-schema.mjs'
import { claude, runCli, writeClaudeSession } from '../field-guide/nightly-fixture.mjs'
import { date, listenLocal, night, plugin, scratch, session } from './client-fixture.mjs'
import privateStrings from './private-strings.json' with { type: 'json' }

const ago = (days) => dateBefore({ date, days })
const write = (path, value) => writeFileSync(path, JSON.stringify(value))
const manifest = fileURLToPath(new URL('scripts/workflow-analytics.mjs', plugin))
const dbFor = (root) => new DatabaseSync(join(root, 'ledger.db'))

const readPost = async (request) => {
  const chunks = []
  for await (const chunk of request) chunks.push(chunk)
  return Buffer.concat(chunks).toString('utf8')
}

const localHub = async (t, postStatus) => {
  const server = createServer(async (req, res) => {
    if (req.method === 'GET') return res.end('{}')
    res.statusCode = await postStatus(await readPost(req))
    res.end(JSON.stringify({ recorded: true }))
  })
  return listenLocal(t, server)
}

test('permanent refusal skips that body, posts the next date, and leaves SQLite writable during POST', async (t) => {
  const { root, setup, cli, run, machine } = scratch(t)
  const posted = []
  let whilePosting
  let competingPush
  let receiptBeforeNextPost
  const url = await localHub(t, async (text) => {
    const body = JSON.parse(text)
    posted.push(body.date)
    if (body.date === ago(1) && posted.length === 1) {
      // The ledger write must finish while this POST is outstanding.
      whilePosting = await run(['collect', '--night', night])
      competingPush = await run(['push', '--dev'])
    }
    if (body.date === date) receiptBeforeNextPost = (await cli('status', '--dev')).rejected
    return body.date === ago(1) ? 400 : 200
  })
  await setup(url, '--push', '--since', ago(2), '--dev')
  assert.equal(existsSync(join(machine.env.XDG_CONFIG_HOME, 'systemd/user/workflow-analytics.service')), false)
  assert.match((await run(['push'])).stderr, /hub URL/u)
  session({ machine, text: 'Collect two synthetic days.' })
  await cli('collect', '--night', date)
  await cli('collect', '--night', night)
  const sent = await run(['push', '--dev'])
  assert.deepEqual(posted, [ago(1), date])
  assert.equal(whilePosting.status, 0, whilePosting.stderr)
  assert.equal(JSON.parse(competingPush.stdout).status, 'queued')
  assert.deepEqual(receiptBeforeNextPost, [ago(1)])
  assert.equal(sent.status, 0, sent.stderr)
  assert.deepEqual((await cli('status', '--dev')).rejected, [ago(1)])
  assert.equal(existsSync(join(root, 'outbox', `${date}.json`)), false)
  await cli('push', '--dev')
  assert.deepEqual(posted, [ago(1), date])
  // A changed digest and a changed destination each make the rejected date eligible again.
  const db = dbFor(root)
  const body = JSON.parse(db.prepare('SELECT body FROM days WHERE date = ?').get(ago(1)).body)
  body.rows[0].typedPrompts += 1
  db.prepare('UPDATE days SET body = ? WHERE date = ?').run(JSON.stringify(body), ago(1))
  db.close()
  await cli('push', '--dev')
  assert.deepEqual(posted, [ago(1), date, ago(1)])
  write(join(root, 'hub.json'), { url: 'https://other.example.ts.net', push: true })
  assert.deepEqual((await cli('outbox')).pending, [ago(1), date])
})

test('the key survives a restrictive umask and rejects replacement, loss, and hard links', async (t) => {
  const { machine, root, setup, run, cli } = scratch(t)
  await setup(undefined, '--since', date)
  const preload = join(machine.root, 'umask.mjs')
  writeFileSync(preload, 'process.umask(0o200)\n')
  const result = await runCli({ machine, preload, script: manifest, args: ['collect', '--night', night, '--root', root] })
  assert.equal(result.status, 0, result.stderr)
  const key = join(root, 'wire.key')
  assert.equal(statSync(key).mode & 0o777, 0o600)
  const original = readFileSync(key)
  writeFileSync(key, 'a'.repeat(64))
  assert.match((await run(['collect', '--night', night])).stderr, /does not match/u)
  rmSync(key)
  assert.match((await run(['collect', '--night', night])).stderr, /missing/u)
  assert.equal(existsSync(key), false)
  const db = dbFor(root)
  const fingerprint = db.prepare("SELECT value FROM client_state WHERE name = 'wireKeyFingerprint'").get().value
  db.prepare("DELETE FROM client_state WHERE name = 'wireKeyFingerprint'").run()
  assert.match((await run(['collect', '--night', night])).stderr, /missing/u)
  db.prepare("INSERT INTO client_state VALUES ('wireKeyFingerprint', ?)").run(fingerprint)
  db.close()
  writeFileSync(key, original, { mode: 0o600 })
  const link = join(root, 'other-key')
  linkSync(key, link)
  assert.match((await run(['collect', '--night', night])).stderr, /wire.key/u)
  rmSync(link)
  const ledger = dbFor(root)
  const stat = fs.fstatSync
  const mock = t.mock.method(fs, 'fstatSync', (fd) => Object.assign(stat(fd), { uid: process.getuid() + 1 }))
  syncBuiltinESMExports()
  try {
    assert.throws(() => wireKey({ db: ledger, root }), /wire.key/u)
  } finally {
    mock.mock.restore()
    syncBuiltinESMExports()
    ledger.close()
  }
  await cli('collect', '--night', night)
  const emptyLedger = dbFor(root)
  emptyLedger.exec('DELETE FROM days')
  emptyLedger.close()
  rmSync(key)
  assert.match((await run(['collect', '--night', night])).stderr, /missing/u)
  assert.equal(existsSync(key), false)
})

test('private root and ledger file are checked before opening state', async (t) => {
  const { machine, root, setup, run } = scratch(t)
  mkdirSync(root, { mode: 0o755 })
  assert.match((await run(['setup', '--source', machine.personal, '--no-enable'])).stderr, /mode 0700/u)
  chmodSync(root, 0o700)
  await setup()
  const target = join(machine.root, 'private-probe')
  writeFileSync(target, 'untouched')
  const ledger = join(root, 'ledger.db')
  rmSync(ledger, { force: true })
  symlinkSync(target, ledger)
  assert.match((await run(['status'])).stderr, /ELOOP|symbolic link/u)
  assert.equal(readFileSync(target, 'utf8'), 'untouched')
  rmSync(root, { recursive: true })
  symlinkSync(machine.root, root)
  assert.match((await run(['status'])).stderr, /mode 0700/u)
})

test('catch-up fills the gap, ignores a transcript without cwd, and prunes expired days', async (t) => {
  const { machine, root, setup, cli } = scratch(t)
  await setup(undefined, '--since', ago(3))
  writeClaudeSession({ machine, id: 'missing-cwd', cwd: machine.personal, rows: [claude.user({ text: 'Synthetic prompt', at: `${date}T12:00:00Z` })] })
  const file = writeClaudeSession({ machine, id: 'no-cwd', cwd: machine.personal, rows: [claude.user({ text: 'Synthetic prompt', at: `${date}T12:00:00Z` })] })
  writeFileSync(file, readFileSync(file, 'utf8').replace(/,"cwd":"[^"]*"/gu, ''))
  await cli('collect', '--night', date)
  const db = dbFor(root)
  const former = ago(1)
  db.prepare("UPDATE days SET owner = 'migrated' WHERE date = ?").run(former)
  const frozen = db.prepare('SELECT body FROM days WHERE date = ?').get(former).body
  db.prepare("INSERT INTO days (date, owner, body) VALUES (?, 'native', '{}')").run(ago(ledgerDays))
  // A fixed night keeps every date in the window due, whatever the clock reads.
  await cli('collect', '--if-due', '--night', date)
  assert.deepEqual(db.prepare('SELECT date FROM days ORDER BY date').all().map((row) => row.date), [ago(3), ago(2), former])
  assert.equal(db.prepare('SELECT body FROM days WHERE date = ?').get(former).body, frozen)
  assert.equal((await cli('print', '--night', night)).rows.filter(({ kind }) => kind === 'session').length, 1)
  db.close()
})

test('the hourly run fills missing days and leaves a saved native day as it was', async (t) => {
  const { machine, root, setup, cli } = scratch(t)
  await setup(undefined, '--since', ago(2))
  await cli('collect', '--night', date)
  const db = dbFor(root)
  t.after(() => db.close())
  const saved = db.prepare('SELECT body FROM days WHERE date = ?').get(ago(1)).body
  writeClaudeSession({ machine, id: 'written-later', cwd: machine.personal, rows: [claude.user({ text: 'A prompt read after the day was saved', at: `${ago(1)}T12:00:00Z` })] })
  // A fixed night keeps every date in the window due, whatever the clock reads.
  await cli('collect', '--if-due', '--night', date)
  assert.deepEqual(db.prepare('SELECT date FROM days ORDER BY date').all().map((row) => row.date), [ago(2), ago(1)])
  assert.equal(db.prepare('SELECT body FROM days WHERE date = ?').get(ago(1)).body, saved)
})

test('a fork keeps the original review as context without counting it as another round', async (t) => {
  const { machine, setup, cli } = scratch(t)
  await setup()
  const at = `${date}T12:00:00Z`
  const review = (round) => {
    const title = `review-loop round ${round}/2 example/app#42`
    const call = claude.tool({ name: 'mcp__t3-code__delegate_task', input: { role: 'review', title }, at })
    return [call, claude.result({ toolUseId: call.message.content[0].id, text: 'Blocker: Missing check', at })]
  }
  const cwd = machine.personal
  const rows = [claude.user({ text: 'Review this', at }), ...review(1)]
  writeClaudeSession({ machine, id: 'parent', cwd, rows })
  writeClaudeSession({ machine, id: 'fork', cwd, rows: [
    ...rows.map(row => ({ ...row, forkedFrom: { sessionId: 'parent' } })), ...review(2),
  ] })
  await cli('collect', '--night', night)
  const day = await cli('print', '--night', night)
  const rounds = day.rows.filter(row => row.kind === 'review-round')
  assert.deepEqual(rounds.map(row => [row.round, row.findings.blocker, row.newFindings.blocker]).sort(), [[1, 1, 1], [2, 1, 0]])
})

test('a date reads the same transcripts alone, in a batch, and after an older transcript grows', async (t) => {
  const { machine, root, setup, cli } = scratch(t)
  const day = ago(1)
  const old = `${dateBefore({ date: day, days: 5 })}T12:00:00.000Z`
  await setup(undefined, '--since', dateBefore({ date: day, days: 6 }))
  const launch = claude.tool({ name: 'Agent', at: old, input: { subagent_type: 'reviewer', description: 'Review' } })
  const result = claude.result({ toolUseId: launch.message.content[0].id, at: old, text: 'Started.\nagentId: ag-1' })
  // The delegate's result is only in the launcher, which was last written five days before `day`.
  const launcher = writeClaudeSession({ machine, id: 'launcher', cwd: machine.personal, rows: [claude.user({ text: 'Review it', at: old }), launch, result] })
  const oldMs = Date.parse(old) / 1000
  fs.utimesSync(launcher, oldMs, oldMs)
  writeClaudeSession({ machine, id: 'fork', cwd: machine.personal, rows: [
    claude.user({ text: 'Review it', at: old }), launch,
    claude.user({ text: 'Check the docs too', at: `${day}T12:00:00.000Z` }),
    claude.tool({ name: 'SendMessage', at: `${day}T12:01:00.000Z`, input: { to: 'ag-1', message: 'Check the docs too' } }),
  ] })
  // A fixed night keeps every date in the window due, whatever the clock reads.
  await cli('collect', '--if-due', '--night', date)
  const db = dbFor(root)
  t.after(() => db.close())
  const body = () => db.prepare('SELECT body FROM days WHERE date = ?').get(day).body
  const batch = body()
  await cli('collect', '--night', date)
  assert.equal(body(), batch, 'alone as in a batch')
  writeFileSync(launcher, `${readFileSync(launcher, 'utf8')}${JSON.stringify({ ...claude.user({ text: 'Later', at: `${date}T12:00:00.000Z` }), sessionId: 'launcher', cwd: machine.personal })}\n`)
  await cli('collect', '--night', date)
  assert.equal(body(), batch, 'after a later row in the launcher')
})

test('the collector drops a delegate whose launch result came after its local midnight', () => {
  const midnight = new Date(2026, 11, 2).getTime()
  const event = (kind, seconds, fields) => ({ kind, at: new Date(midnight + seconds * 1000).toISOString(), ...fields })
  const session = { host: 'claude', id: 'p1', hash: 'h-p1', cwds: [], kind: 'interactive', events: [
    event('tool', -10, { toolUseId: 'd1', name: 'Agent', input: { subagent_type: 'reviewer', description: 'Review' } }),
    event('result', 5, { toolUseId: 'd1', text: 'Started.\nagentId: ag-1' }),
    event('tool', 10, { toolUseId: 's1', name: 'SendMessage', input: { to: 'ag-1', message: 'Check the docs too' } }),
  ] }
  const { delegates, otherSends } = readDelegates([session])
  assert.deepEqual([delegates.length, otherSends.map(({ event: send }) => send.toolUseId)], [0, ['s1']])
})

// A client ledger and the transcript folders that an in-process collect reads.
const hourlyClient = (t) => {
  const { machine } = scratch(t)
  const root = join(machine.root, 'client')
  mkdirSync(root, { mode: 0o700 })
  const db = openLedger(root)
  t.after(() => db.close())
  for (const [key, value] of Object.entries({ CLAUDE_CONFIG_DIR: machine.env.CLAUDE_CONFIG_DIR, CODEX_HOME: machine.env.CODEX_HOME })) {
    const previous = process.env[key]
    process.env[key] = value
    t.after(() => { process.env[key] = previous })
  }
  return { machine, root, db, config: { sources: [{ root: machine.personal, work: false }], since: date } }
}

test('a day is due for the hourly run 30 minutes after it ends', (t) => {
  const { root, db, config } = hourlyClient(t)
  const collectAt = (time) => collectDays({ root, db, config, date, collectorRelease: 'unknown', ifDue: true, now: Date.parse(`${night}T${time}Z`) })
  assert.deepEqual(collectAt('00:29:59'), { status: 'current', date })
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM days').get().count, 0)
  assert.deepEqual(collectAt('00:30:00'), { status: 'collected', date, escaped: 'measured' })
  assert.deepEqual(db.prepare('SELECT date FROM days').all().map((row) => row.date), [date])
})

test('the hourly run retries a day gh could not measure until the next day ends, then saves it unmeasured', (t) => {
  const { machine, root, db, config } = hourlyClient(t)
  // The review names its pull request by number only; the checkout's origin qualifies it.
  reviewOn({ machine, on: date, pr: '#7' })
  let ghWorks = false
  const listed = []
  const ghList = ({ repo }) => {
    listed.push(repo)
    return ghWorks ? [{ number: 7, title: 'feat: export', mergedAt: `${date}T08:00:00Z`, files: [], labels: [] }] : null
  }
  let listMerged = ghList
  // Local times, as the hourly run reads them: the activity date is the day before the clock's date.
  const collectAt = (at) => {
    const now = Date.parse(at)
    return collectDays({ root, db, config, date: dateBefore({ date: localDate(now), days: 1 }), collectorRelease: 'unknown', ifDue: true, now, listMerged })
  }
  const saved = () => db.prepare('SELECT date FROM days').all().map((row) => row.date)
  const following = dateBefore({ date: night, days: -1 })
  // A day that another run saves while this one waits on gh keeps that run's pull requests only.
  listMerged = (args) => {
    db.prepare("INSERT INTO days (date, owner, body) VALUES (?, 'native', 'other run')").run(date)
    return ghList(args)
  }
  assert.equal(collectAt(`${night}T00:30:00`).status, 'retrying')
  assert.deepEqual(db.prepare('SELECT pr FROM reviewed_prs').all(), [])
  db.prepare('DELETE FROM days').run()
  listMerged = ghList
  assert.deepEqual(collectAt(`${night}T00:30:00`), { status: 'retrying', date, escaped: 'unmeasured' })
  assert.deepEqual(saved(), [])
  // A retry after the checkout is gone still measures the pull request the first attempt resolved.
  rmSync(join(machine.personal, '.git'), { recursive: true, force: true })
  ghWorks = true
  listed.length = 0
  assert.deepEqual(collectAt(`${night}T01:30:00`), { status: 'collected', date, escaped: 'measured' })
  assert.deepEqual(listed, ['example/app'])
  assert.deepEqual(saved(), [date])
  db.prepare('DELETE FROM days').run()
  ghWorks = false
  assert.deepEqual(collectAt(`${night}T23:59:59`), { status: 'retrying', date, escaped: 'unmeasured' })
  assert.deepEqual(saved(), [])
  // Once the day after it has ended, the day is saved without escaped fixes.
  assert.deepEqual(collectAt(`${following}T00:00:00`), { status: 'collected', date: night, escaped: 'unmeasured' })
  assert.deepEqual(saved(), [date])
})

test('the reviewed-PR store keeps each saved date\'s pull requests when the day is measured again, and prunes them 12 weeks after the ledger', async (t) => {
  const { machine, root, setup, cli } = scratch(t)
  await setup(undefined, '--since', date)
  session({ machine, text: 'Check the workflow. review-loop round 1.' })
  await cli('collect', '--night', night)
  const db = dbFor(root)
  t.after(() => db.close())
  const stored = () => db.prepare('SELECT date, pr FROM reviewed_prs ORDER BY date, pr').all().map((row) => [row.date, row.pr])
  assert.deepEqual(stored(), [[date, `${privateStrings[2]}#5`]])
  const kept = [ago(ledgerDays), 'example/kept#1']
  db.prepare('INSERT INTO reviewed_prs (date, pr) VALUES (?, ?)').run(...kept)
  db.prepare('INSERT INTO reviewed_prs (date, pr) VALUES (?, ?)').run(ago(ledgerDays + 12 * 7), 'example/expired#1')
  session({ machine, text: 'Check the workflow again.', rounds: false })
  await cli('collect', '--night', night)
  assert.deepEqual(stored(), [kept, [date, `${privateStrings[2]}#5`]])
  db.prepare("UPDATE days SET owner = 'migrated'").run()
  db.prepare('DELETE FROM reviewed_prs WHERE date = ?').run(date)
  session({ machine, text: 'Check the workflow. review-loop round 1.' })
  await cli('collect', '--night', night)
  assert.deepEqual(stored(), [kept])
})

test('a retained day re-measures its escaped fixes from pull requests reviewed before the ledger cutoff', async (t) => {
  const { machine, root, setup, cli } = scratch(t)
  const day = ago(ledgerDays - 10)
  const reviewedOn = ago(ledgerDays + 20)
  const nightOf = dateBefore({ date: day, days: -1 })
  await setup(undefined, '--since', day)
  await cli('collect', '--night', nightOf)
  const fixture = join(machine.root, 'merged.json')
  write(fixture, [
    { number: 7, title: 'feat: export', mergedAt: `${reviewedOn}T12:00:00Z`, files: [{ path: 'src/export.js' }], labels: [] },
    { number: 8, title: 'fix: export rows', mergedAt: `${dateBefore({ date: reviewedOn, days: -2 })}T12:00:00Z`, files: [{ path: 'src/export.js' }], labels: [] },
  ])
  machine.env.GH_FIXTURE = fixture
  const db = dbFor(root)
  t.after(() => db.close())
  db.prepare('INSERT INTO reviewed_prs (date, pr) VALUES (?, ?)').run(reviewedOn, 'example/app#7')
  await cli('collect', '--night', nightOf)
  const escaped = (await cli('print', '--night', nightOf)).rows.filter(({ kind }) => kind === 'escaped-fixes')
  assert.deepEqual(escaped.map(({ fixes, reviewed, pending }) => [fixes, reviewed, pending]), [[1, 1, 0]])
})

// A review round on `on` for the pull request `pr`, in the personal checkout.
const reviewOn = ({ machine, on, pr }) => {
  const review = claude.tool({ name: 'mcp__t3-code__delegate_task', at: `${on}T09:01:00.000Z`, input: { role: 'review', title: `Round 1 for ${pr}`, task: 'Check the export. review-loop round 1.' } })
  writeClaudeSession({ machine, id: `review-${on}`, cwd: machine.personal, rows: [
    claude.user({ text: 'Check the export. review-loop round 1.', at: `${on}T09:00:00.000Z` }), review,
    claude.result({ toolUseId: review.message.content[0].id, at: `${on}T09:02:00.000Z`, text: '{"taskId":"review-task","providerInstanceId":"codex"}\nVERDICT: APPROVE' }),
  ] })
}

test('measuring a day again after its checkout lost its origin keeps the day\'s reviewed pull request and escaped fixes', async (t) => {
  const { machine, root, setup, cli } = scratch(t)
  await setup(undefined, '--since', date)
  // The review names its pull request by number only; the checkout's origin qualifies it.
  reviewOn({ machine, on: date, pr: '#7' })
  const fixture = join(machine.root, 'merged.json')
  write(fixture, [
    { number: 7, title: 'feat: export', mergedAt: `${date}T08:00:00Z`, files: [{ path: 'src/export.js' }], labels: [] },
    { number: 8, title: 'fix: export rows', mergedAt: `${date}T12:00:00Z`, files: [{ path: 'src/export.js' }], labels: [] },
  ])
  machine.env.GH_FIXTURE = fixture
  await cli('collect', '--night', night)
  const db = dbFor(root)
  t.after(() => db.close())
  const stored = () => db.prepare('SELECT date, pr FROM reviewed_prs').all().map((row) => [row.date, row.pr])
  const escaped = async () => (await cli('print', '--night', night)).rows.filter(({ kind }) => kind === 'escaped-fixes')
  assert.deepEqual(stored(), [[date, 'example/app#7']])
  const measured = await escaped()
  assert.equal(measured[0].reviewed, 1)
  rmSync(join(machine.personal, '.git'), { recursive: true, force: true })
  await cli('collect', '--night', night)
  assert.deepEqual(stored(), [[date, 'example/app#7']])
  assert.deepEqual(await escaped(), measured)
})

test('an hourly run that loses the race for a missing day writes neither the day nor its pull requests', async (t) => {
  const { machine, root, setup, cli } = scratch(t)
  const day = ago(1)
  await setup(undefined, '--since', day)
  reviewOn({ machine, on: day, pr: 'example/app#5' })
  await cli('collect', '--if-due', '--night', ago(2))
  const db = dbFor(root)
  t.after(() => db.close())
  // Another hourly run saves the day between this run's read and its write.
  db.exec(`CREATE TRIGGER other_run BEFORE INSERT ON days WHEN NEW.date = '${day}' AND NOT EXISTS (SELECT 1 FROM days WHERE date = '${day}')
    BEGIN INSERT INTO days (date, owner, body) VALUES ('${day}', 'native', 'other run'); END`)
  // A fixed night keeps every date in the window due, whatever the clock reads.
  await cli('collect', '--if-due', '--night', date)
  assert.equal(db.prepare('SELECT body FROM days WHERE date = ?').get(day).body, 'other run')
  assert.deepEqual(db.prepare('SELECT pr FROM reviewed_prs WHERE date = ?').all(day), [])
})

test('when gh fails, the day is saved without escaped fixes and status says they were not measured', async (t) => {
  const { machine, setup, cli } = scratch(t)
  await setup(undefined, '--since', date)
  session({ machine, text: 'Check the workflow. review-loop round 1.' })
  await cli('collect', '--night', night)
  const day = await cli('print', '--night', night)
  assert.ok(day.rows.some(({ kind }) => kind === 'review-round'))
  assert.equal(day.rows.some(({ kind }) => kind === 'escaped-fixes'), false)
  assert.equal((await cli('status')).lastCollect.escaped, 'unmeasured')
})

test('a day that becomes migrated between the read and the write is preserved', async (t) => {
  const { root, setup, cli } = scratch(t)
  await setup(undefined, '--since', date)
  await cli('collect', '--night', night)
  const db = dbFor(root)
  // This trigger changes ownership at insertion, after the collector checked the date.
  db.exec(`CREATE TRIGGER acquire_migrated BEFORE INSERT ON days WHEN NEW.date = '${date}'
    BEGIN UPDATE days SET owner = 'migrated', body = 'migration won' WHERE date = NEW.date; END`)
  await cli('collect', '--night', night)
  assert.equal(db.prepare('SELECT body FROM days WHERE date = ?').get(date).body, 'migration won')
  db.close()
})

test('setup previews sources and since, swaps runners, and creates a safe timer environment', async (t) => {
  const { machine, root, run } = scratch(t)
  const preview = await run(['setup', '--source', machine.personal, '--dry-run', '--no-enable'])
  assert.equal(preview.status, 0, preview.stderr)
  const dry = JSON.parse(preview.stdout)
  assert.deepEqual(dry.sources, [{ root: machine.personal, work: false }])
  assert.equal(dry.since, night)
  assert.equal(existsSync(root), false)
  const withLiteral = { ...machine, env: { ...machine.env, CODEX_HOME: join(machine.root, '$model%name') } }
  const apply = () => runCli({ machine: withLiteral, script: manifest, args: ['setup', '--source', machine.personal, '--root', root, '--no-enable'] })
  assert.equal((await apply()).status, 0)
  const target = readlinkSync(join(root, 'runner'))
  assert.equal((await apply()).status, 0)
  assert.equal(readlinkSync(join(root, 'runner')), target)
  const unit = readFileSync(join(machine.env.XDG_CONFIG_HOME, 'systemd/user/workflow-analytics.service'), 'utf8')
  assert.match(unit, /^Environment="PATH=.+/mu)
  // The fixture's gh sits in a folder without git; escaped fixes need it on the timer's PATH.
  assert.equal(existsSync(join(machine.bin, 'git')), false)
  assert.ok(unit.match(/^Environment="PATH=(.+)"$/mu)[1].split(':').includes(machine.bin), 'the timer PATH lacks gh')
  assert.ok(unit.includes('Environment="CODEX_HOME=' + join(machine.root, '$model%%name') + '"'))
  const bad = { ...withLiteral, env: { ...withLiteral.env, CODEX_HOME: '/synthetic/with\nnewline' } }
  const rejected = await runCli({ machine: bad, script: manifest, args: ['setup', '--root', root, '--no-enable'] })
  assert.match(rejected.stderr, /control character/u)
  assert.match((await run(['setup', '--hub', 'https://[::1]', '--no-enable'])).stderr, /hub URL/u)
  const runner = join(root, 'runner')
  rmSync(runner)
  mkdirSync(runner)
  assert.match((await apply()).stderr, /runner must be a symbolic link/u)
})

test('status records a failed collection, and plain HTTP requires explicit manual dev mode', async (t) => {
  const { root, cli, run, setup } = scratch(t)
  await setup(undefined, '--since', date)
  assert.match((await run(['setup', '--hub', 'http://127.0.0.1:1', '--no-enable'])).stderr, /hub URL/u)
  assert.notEqual((await run(['setup', '--hub', 'http://127.0.0.1:1', '--dev'])).status, 0)
  writeFileSync(join(root, 'classifiers.json'), '{')
  assert.equal((await run(['collect', '--night', night])).status, 1)
  const { lastCollect } = await cli('status')
  assert.equal(lastCollect.status, 'failed')
  assert.ok(Number.isFinite(Date.parse(lastCollect.at)))
})

test('the hook accepts a tilde root and rejects invalid, linked, or blocking status files', async (t) => {
  const { root, setup, machine } = scratch(t)
  const origin = 'https://hub.example.ts.net'
  await setup(origin, '--push')
  const paths = ['hub.json', 'status.json'].map((name) => join(root, name))
  const [, cache] = paths
  const valid = { origin, status: { night, failed: false } }
  const hook = (rootPath = root) => {
    const result = spawnSync(process.execPath, [fileURLToPath(new URL('hooks/status.mjs', plugin))], {
      env: { ...machine.env, WORKFLOW_ANALYTICS_ROOT: rootPath }, encoding: 'utf8', timeout: 700,
    })
    assert.equal(result.error, undefined)
    return result.stdout
  }
  // The hub may be two days ahead of this machine; three days ahead is invalid.
  const future = dateBefore({ date: night, days: -3 })
  for (const bad of [{ ...valid, injected: true }, { ...valid, status: { night: future, failed: false } }]) {
    write(cache, bad)
    assert.equal(hook(), '')
  }
  write(cache, valid)
  for (const path of paths) {
    const saved = readFileSync(path)
    const outside = join(machine.root, 'linked-json')
    writeFileSync(outside, saved)
    rmSync(path)
    symlinkSync(outside, path)
    assert.equal(hook(), '')
    rmSync(path)
    execFileSync('mkfifo', [path])
    assert.equal(hook(), '')
    assert.throws(() => readSmallJson(path), /expected a JSON file/u)
    rmSync(path)
    writeFileSync(path, Buffer.concat([saved, Buffer.alloc(4096, 32)]))
    assert.equal(hook(), '')
    writeFileSync(path, saved)
  }
  const expired = join(root, 'notice-2000-01-01')
  writeFileSync(expired, '')
  assert.match(hook('~/.workflow-analytics'), /report .* is ready/u)
  assert.equal(existsSync(expired), false)
})

test('manual macOS setup keeps the plist in the client root and retries a failed bootstrap', async (t) => {
  const { root, machine } = scratch(t)
  const preload = join(machine.root, 'macos.mjs')
  writeFileSync(preload, "Object.defineProperty(process, 'platform', { value: 'darwin' })\n")
  writeFileSync(join(machine.bin, 'launchctl'), [
    '#!/bin/sh', 'printf "%s\\n" "$1" >> "$TEST_LAUNCH_LOG"',
    'case "$1" in',
    '  bootout) touch "$TEST_LAUNCH_LOG.stopping" ;;',
    '  print) if [ -e "$TEST_LAUNCH_LOG.stopping" ]; then rm "$TEST_LAUNCH_LOG.stopping"; exit 0; fi; exit 1 ;;',
    '  bootstrap) if [ -e "$TEST_LAUNCH_LOG.stopping" ]; then exit 1; fi',
    '    if [ ! -e "$TEST_LAUNCH_LOG.failed" ]; then touch "$TEST_LAUNCH_LOG.failed"; exit 1; fi ;;',
    'esac',
  ].join('\n') + '\n', { mode: 0o755 })
  const log = join(machine.root, 'launchctl.log')
  const setup = (...flags) => runCli({ machine, preload, script: manifest, args: [
    'setup', '--source', machine.personal, '--root', root, ...flags,
  ], env: { TEST_LAUNCH_LOG: log } })
  const manual = await setup('--no-enable')
  assert.equal(manual.status, 0, manual.stderr)
  const agent = join(machine.home, 'Library/LaunchAgents/dev.workflow-analytics.plist')
  assert.equal(existsSync(agent), false)
  const plist = JSON.parse(manual.stdout).units[0]
  assert.ok(plist.startsWith(root + '/'))
  assert.match(readFileSync(plist, 'utf8'), /<key>PATH<\/key><string>[^<]+/u)
  assert.match(readFileSync(plist, 'utf8'), /workflow-analytics.mjs<\/string><string>hourly<\/string>/u)
  const activated = await setup()
  assert.equal(activated.status, 0, activated.stderr)
  assert.equal(readFileSync(log, 'utf8'), 'bootout\nprint\nprint\nbootstrap\nbootout\nprint\nprint\nbootstrap\n')
  assert.ok(existsSync(agent))
})

const rejectingHub = async (t, responses) => {
  const received = []
  const bodies = []
  const url = await localHub(t, (body) => {
    bodies.push(body)
    received.push(JSON.parse(body).date)
    return responses.shift() ?? 200
  })
  return { received, bodies, url }
}

const collectTwoDays = async ({ setup, cli }, url) => {
  await setup(url, '--push', '--since', ago(1), '--dev')
  await cli('collect', '--night', date)
  await cli('collect', '--night', night)
}

test('retry-rejected can recover one date or every rejected date', async (t) => {
  const client = scratch(t)
  const { received, url } = await rejectingHub(t, [400, 400, 400, 400])
  await collectTwoDays(client, url)
  const push = (...flags) => client.cli('push', '--dev', ...flags)
  assert.deepEqual((await push()).rejected, [ago(1), date])
  assert.deepEqual((await push('--retry-rejected', '--date', date)).rejected, [ago(1), date])
  assert.deepEqual(received, [ago(1), date, date])
  assert.deepEqual((await push('--retry-rejected')).rejected, [ago(1)])
  assert.deepEqual(received, [ago(1), date, date, ago(1), date])
  assert.match((await client.run(['push', '--dev', '--date', date])).stderr, /--date requires --retry-rejected/u)
})

test('an installed collector release change retries rejected rows with their original body', async (t) => {
  const client = scratch(t)
  const { received, bodies, url } = await rejectingHub(t, [400])
  await collectTwoDays(client, url)
  const push = () => client.cli('push', '--dev')
  assert.deepEqual((await push()).rejected, [ago(1)])
  await push()
  assert.deepEqual(received, [ago(1), date])
  // An installed runner upgrade can leave older collected rows byte-for-byte unchanged.
  const path = join(client.root, 'runner/.claude-plugin/plugin.json')
  const installed = JSON.parse(readFileSync(path, 'utf8'))
  write(path, { ...installed, version: '99.0.1' })
  assert.deepEqual((await push()).rejected, [])
  assert.deepEqual(received, [ago(1), date, ago(1)])
  assert.equal(bodies.at(-1), bodies[0])
})

test('a hard link left by interrupted key creation is removed on the next run', async (t) => {
  const { root, setup, cli, run } = scratch(t)
  await setup()
  await cli('collect', '--night', night)
  const key = join(root, 'wire.key')
  const temporary = `${key}.608807bb-f896-4cc7-84b5-58279f04f87c.tmp`
  linkSync(key, temporary)
  await cli('collect', '--night', night)
  assert.equal(existsSync(temporary), false)
  assert.equal(statSync(key).nlink, 1)
  linkSync(key, join(root, 'unrelated-key-link'))
  assert.match((await run(['collect', '--night', night])).stderr, /link count 2/u)
})

test('explicit HTTPS setup replaces an existing loopback dev hub', async (t) => {
  const { root, setup, cli } = scratch(t)
  await setup('http://127.0.0.1:9000', '--dev', '--push')
  const url = 'https://hub.example.ts.net'
  await cli('setup', '--hub', url, '--no-enable')
  assert.deepEqual(JSON.parse(readFileSync(join(root, 'hub.json'), 'utf8')), { url, push: false })
  await cli('setup', '--hub', url, '--push', '--no-enable')
  await cli('setup', '--hub', url, '--no-enable')
  assert.deepEqual(JSON.parse(readFileSync(join(root, 'hub.json'), 'utf8')), { url, push: true })
})

test('the README quickstart previews the requested night on a fresh setup', async (t) => {
  const { machine, cli } = scratch(t)
  const readme = readFileSync(new URL('../../README.md', import.meta.url), 'utf8')
  const setup = readme.split('\n').find((line) => line.startsWith('node "$client" setup ') && !line.includes('--dry-run'))
  assert.ok(setup)
  const substitutions = { '"$PWD"': machine.personal, '"$first_day"': date }
  await cli(...setup.split(' ').slice(2).map((word) => substitutions[word] ?? word), '--no-enable')
  const preview = await cli('print', '--night', night)
  assert.equal(preview.rows.find(({ kind }) => kind === 'day').date, date)
})

test('413 and 415 skip forward while 403 and 429 keep the queue intact', async (t) => {
  for (const [code, permanent] of [[413, true], [415, true], [403, false], [429, false]]) {
    await t.test(String(code), async (subtest) => {
      const client = scratch(subtest)
      const { received, url } = await rejectingHub(subtest, [code])
      await collectTwoDays(client, url)
      const first = await client.run(['push', '--dev'])
      assert.equal(first.status, permanent ? 0 : 1, first.stderr)
      assert.deepEqual(JSON.parse(first.stdout).rejected, permanent ? [ago(1)] : [])
      assert.deepEqual(received, permanent ? [ago(1), date] : [ago(1)])
      await client.cli('push', '--dev')
      assert.deepEqual(received, permanent ? [ago(1), date] : [ago(1), ago(1), date])
    })
  }
})
