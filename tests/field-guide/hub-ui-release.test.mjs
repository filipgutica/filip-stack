import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { parse } from 'yaml'

const repo = fileURLToPath(new URL('../../', import.meta.url))
const app = 'apps/field-guide-hub-ui'
const analyticsApp = 'apps/workflow-analytics-ui'
const analyticsShipped = 'plugins/workflow-analytics/hub/ui'
const shipped = 'plugins/field-guide/hub/ui'
const loader = 'plugins/field-guide/skills/field-guide/scripts'
const assetsScript = 'scripts/hub-ui-assets.mjs'
const releaseConfig = JSON.parse(readFileSync(join(repo, '.releaserc.json'), 'utf8'))
const prepare = releaseConfig.plugins.find(([name]) => name === '@semantic-release/exec')[1].prepareCmd
const gitConfig = releaseConfig.plugins.find(([name]) => name === '@semantic-release/git')[1]
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()

test('only the read-only CI job builds the uploaded UI and the write job copies that artifact', () => {
  const { jobs: { validate, release } } = parse(readFileSync(join(repo, '.github/workflows/ci.yml'), 'utf8'))
  assert.deepEqual(validate.permissions, { contents: 'read' })
  assert.equal(release.needs, 'validate')
  const releaseCommands = release.steps.flatMap(({ run }) => run ? [run] : [])
  assert.deepEqual(releaseCommands, ['pnpm install --frozen-lockfile --ignore-scripts', 'npx semantic-release'])
  const upload = validate.steps.findIndex(({ uses }) => uses?.startsWith('actions/upload-artifact@'))
  const download = release.steps.find(({ uses }) => uses?.startsWith('actions/download-artifact@'))
  const checksBeforeUpload = validate.steps.slice(0, upload).map(({ run }) => run ?? '').join('\n')
  assert.match(checksBeforeUpload, /field-guide-hub-ui install --frozen-lockfile --ignore-scripts/u)
  assert.match(checksBeforeUpload, /field-guide-hub-ui build/u)
  assert.match(checksBeforeUpload, /field-guide-hub-ui test:browser/u)
  assert.equal(validate.steps[upload].with.name, download.with.name)
  assert.equal(release.steps.find(({ run }) => run === 'npx semantic-release').env.HUB_UI_ARTIFACT, download.with.path)
  const analyticsUpload = validate.steps.findIndex(({ with: config }) => config?.name === 'workflow-analytics-ui')
  const analyticsDownload = release.steps.find(({ with: config }) => config?.name === 'workflow-analytics-ui')
  const analyticsChecks = validate.steps.slice(0, analyticsUpload).map(({ run }) => run ?? '').join('\n')
  assert.match(analyticsChecks, /workflow-analytics-ui install --frozen-lockfile --ignore-scripts/u)
  assert.match(analyticsChecks, /workflow-analytics-ui build/u)
  assert.match(analyticsChecks, /workflow-analytics-ui test:browser/u)
  assert.equal(release.steps.find(({ run }) => run === 'npx semantic-release').env.ANALYTICS_UI_ARTIFACT, analyticsDownload.with.path)
  for (const path of [shipped, analyticsShipped]) assert.ok(gitConfig.assets.includes(`${path}/**`))
})

const sourceRepository = (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'fg-ui-release-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  git(dir, 'init', '-qb', 'main')
  git(dir, 'config', 'user.name', 'Test')
  git(dir, 'config', 'user.email', 'test@example.com')
  for (const file of [assetsScript, 'scripts/stamp-version.mjs', 'package.json', '.claude-plugin', '.agents/plugins',
    `${app}/app-data.json`, `${analyticsApp}/app-data.json`, 'plugins/workflow-analytics/scripts/hub-ui.mjs', loader, ...['workflow', 'field-guide', 'guardrails'].flatMap((plugin) => (
      ['.claude-plugin', '.codex-plugin', '.antigravity-plugin'].map((host) => `plugins/${plugin}/${host}`)
    ))]) cpSync(join(repo, file), join(dir, file), { recursive: true })
  git(dir, 'add', '.')
  git(dir, 'commit', '-qm', 'source')
  return dir
}

const run = ({ directory, args, env = {} }) => spawnSync(process.execPath, [assetsScript, ...args], {
  cwd: directory, env: { ...process.env, ...env }, encoding: 'utf8',
})

const makeArtifact = ({ producer, file, bytes }) => {
  const directory = join(producer, app, 'dist')
  rmSync(directory, { recursive: true, force: true })
  mkdirSync(join(directory, 'assets'), { recursive: true })
  writeFileSync(join(directory, 'index.html'), '<main><!-- hub-page-data --></main>\n')
  writeFileSync(join(directory, 'assets', file), bytes)
  const analytics = join(producer, analyticsApp, 'dist')
  cpSync(directory, analytics, { recursive: true })
  return { directory, analytics, result: run({ directory: producer, args: ['manifest'] }) }
}

const assertBytes = ({ consumer, directory, destination = shipped, committed = false }) => {
  for (const file of ['index.html', 'manifest.json', ...readdirSync(join(directory, 'assets')).map((name) => `assets/${name}`)]) {
    const bytes = committed
      ? execFileSync('git', ['show', `HEAD:${destination}/${file}`], { cwd: consumer })
      : readFileSync(join(consumer, destination, file))
    assert.deepEqual(bytes, readFileSync(join(directory, file)), file)
  }
}

test('release prepare restores tested bytes for the same source and replaces obsolete assets', (t) => {
  const producer = sourceRepository(t)
  const publish = (artifact) => {
    assert.equal(artifact.result.status, 0, artifact.result.stderr)
    // Use the real release prepare command in a clean checkout without UI build dependencies.
    execFileSync('sh', ['-ec', prepare], {
      cwd: consumer, env: { ...process.env, HUB_UI_ARTIFACT: artifact.directory, ANALYTICS_UI_ARTIFACT: artifact.analytics }, encoding: 'utf8',
    })
  }
  const consumer = join(producer, 'release-checkout')
  git(producer, 'clone', '-q', producer, consumer)
  git(consumer, 'config', 'user.name', 'Test')
  git(consumer, 'config', 'user.email', 'test@example.com')
  const first = makeArtifact({ producer, file: 'first.js', bytes: 'export const first = true;\n' })
  publish(first)
  assertBytes({ consumer, directory: first.directory })
  assertBytes({ consumer, directory: first.analytics, destination: analyticsShipped })
  git(consumer, 'add', '-A', shipped)
  git(consumer, 'commit', '-qm', 'release')
  const edited = makeArtifact({ producer: consumer, file: 'first.js', bytes: 'export const first = false;\n' })
  assert.equal(edited.result.status, 0, edited.result.stderr)
  cpSync(edited.directory, join(consumer, shipped), { recursive: true })
  publish(first)
  assertBytes({ consumer, directory: first.directory })
  assert.equal(git(consumer, 'status', '--porcelain', '--', shipped), '')
  assert.ok(existsSync(join(consumer, shipped, 'assets/first.js')))

  writeFileSync(join(producer, app, 'app-data.json'), '{ "dataVersion": 2 }\n')
  git(producer, 'add', app + '/app-data.json')
  git(producer, 'commit', '-qm', 'new UI source')
  const next = makeArtifact({ producer, file: 'next.js', bytes: 'export const next = true;\n' })
  const wrongTree = run({ directory: consumer, args: ['prepare'], env: { HUB_UI_ARTIFACT: next.directory, ANALYTICS_UI_ARTIFACT: next.analytics } })
  assert.equal(wrongTree.status, 1)
  assert.match(wrongTree.stderr, /sourceTree does not match/u)
  git(consumer, 'fetch', '-q', 'origin', 'main')
  git(consumer, 'cherry-pick', 'origin/main')
  publish(next)
  assertBytes({ consumer, directory: next.directory })
  assertBytes({ consumer, directory: next.analytics, destination: analyticsShipped })
  assert.equal(existsSync(join(consumer, shipped, 'assets/first.js')), false)
  git(consumer, 'add', '-A', shipped)
  git(consumer, 'commit', '-qm', 'next release')
  assertBytes({ consumer, directory: next.directory, committed: true })
  assert.match(git(consumer, 'show', '--name-status', '--format='), /D\s+.*assets\/first\.js/u)
  const base = git(consumer, 'rev-parse', 'HEAD^')
  assert.equal(run({ directory: consumer, args: ['guard', 'HEAD'] }).status, 0)
  const guarded = run({ directory: consumer, args: ['guard', base] })
  assert.equal(guarded.status, 1)
  assert.match(guarded.stderr, /Only release commits may edit Hub UI assets/u)
})

test('an analytics-only source change leaves the released Field Guide manifest byte identical', (t) => {
  const producer = sourceRepository(t)
  const { directory, analytics, result } = makeArtifact({ producer, file: 'app.js', bytes: 'export {};\n' })
  assert.equal(result.status, 0, result.stderr)
  const env = { HUB_UI_ARTIFACT: directory, ANALYTICS_UI_ARTIFACT: analytics }
  const publish = () => {
    const result = run({ directory: producer, args: ['prepare'], env })
    assert.equal(result.status, 0, result.stderr)
  }
  publish()
  const fieldGuideManifest = join(producer, shipped, 'manifest.json')
  const analyticsManifest = join(producer, analyticsShipped, 'manifest.json')
  const previousFieldGuide = readFileSync(fieldGuideManifest)
  const previousAnalytics = readFileSync(analyticsManifest)
  writeFileSync(join(producer, analyticsApp, 'app-data.json'), '{ "dataVersion": 2 }\n')
  git(producer, 'add', analyticsApp + '/app-data.json')
  git(producer, 'commit', '-qm', 'analytics source change')
  const rebuilt = run({ directory: producer, args: ['manifest'] })
  assert.equal(rebuilt.status, 0, rebuilt.stderr)
  publish()
  assert.deepEqual(readFileSync(fieldGuideManifest), previousFieldGuide)
  assert.notDeepEqual(readFileSync(analyticsManifest), previousAnalytics)
})

test('manifest generation rejects an output over 1.5 MB', (t) => {
  const producer = sourceRepository(t)
  const { result } = makeArtifact({ producer, file: 'big.js', bytes: Buffer.alloc(1_500_000, 32) })
  assert.equal(result.status, 1)
  assert.match(result.stderr, /above the 1500000 byte limit/u)
})
