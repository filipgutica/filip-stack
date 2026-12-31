import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { cliAt } from '../field-guide/older-cli.mjs'
import { copyHostConfig, snapshot } from './host-config-fixture.mjs'

const sourceRoot = fileURLToPath(new URL('../../host-config/', import.meta.url))
// Tests run a copy of the script in a fixture repository.
const fixtureRoot = mkdtempSync(join(tmpdir(), 'host-config-fixture-'))
copyHostConfig({ repo: join(fixtureRoot, 'repo') })
// Field Guide needs its repository root to be a git checkout.
assert.equal(spawnSync('git', ['init', '-q', join(fixtureRoot, 'repo')]).status, 0)
const script = join(fixtureRoot, 'repo/scripts/host-config.mjs')
const blockStart = '<!-- filip-stack:host-config:begin'
const blockEnd = '<!-- filip-stack:host-config:end -->\n'

const run = ({ home, command, args = [], expectFailure = false, scriptPath = script, xdgConfigHome }) => {
  const env = { ...process.env }
  delete env.XDG_CONFIG_HOME
  if (xdgConfigHome !== undefined) env.XDG_CONFIG_HOME = xdgConfigHome
  const result = spawnSync(process.execPath, [scriptPath, command, '--home', home, ...args], { encoding: 'utf8', env })
  assert.equal(result.status !== 0, expectFailure, result.stderr || result.stdout)
  return result
}

const read = (path) => readFileSync(path, 'utf8')
const installedNode = (home) => {
  const rules = read(join(home, '.codex/rules/filip-stack.rules'))
  return JSON.parse(rules.match(/pattern = (\[.*ci-status\.mjs"\])/u)[1])[0]
}
const sharedRules = (home) => JSON.parse(read(join(sourceRoot, 'claude-settings.json'))).autoMode.allow
  .map((rule) => `[filip-stack] ${rule.replaceAll('{{HOME}}', home).replaceAll('{{NODE}}', installedNode(home))}`)
const states = (home) => run({ home, command: 'status' }).stdout.split('\n').slice(2).filter(Boolean)

test('apply renders both hosts into an empty home and is idempotent', () => {
  const home = mkdtempSync(join(tmpdir(), 'host-config-'))
  const result = run({ home, command: 'apply' })
  assert.ok(result.stdout.includes(`No shared Field Guide preferences were found; put them at ${join(home, '.config/filip-stack/field-guide.json')}\n`))
  assert.equal(existsSync(join(home, '.field-guide')), false)

  // Claude imports the shared guidance; Codex has no imports, so its block holds the same text.
  const shared = read(join(home, '.agents/AGENTS.md'))
  assert.match(shared, /## Communication and design/)
  assert.doesNotMatch(shared, /\{\{/)
  assert.equal(read(join(home, '.claude/CLAUDE.md')), `${blockStart} (managed by filip-stack; edit host-config/ there) -->\n@${join(home, '.agents/AGENTS.md')}\n${blockEnd}`)
  assert.equal(read(join(home, '.codex/AGENTS.md')), `${blockStart} (managed by filip-stack; edit host-config/ there) -->\n${shared}${blockEnd}`)
  for (const profile of ['.claude/agents/critic.md', '.codex/agents/critic.toml']) assert.ok(existsSync(join(home, profile)), profile)
  // The design system ships as a plugin, so apply installs no design folder and records no version.
  for (const folder of ['design-system', 'design-language']) assert.equal(existsSync(join(home, folder)), false)
  const manifest = JSON.parse(read(join(home, '.agents/.filip-stack-host-config.json')))
  assert.deepEqual(Object.keys(manifest), ['commit', 'files'])

  const before = read(join(home, '.agents/.filip-stack-host-config.json'))
  assert.ok(states(home).every((line) => line.startsWith('current')))
  const again = run({ home, command: 'apply' })
  assert.doesNotMatch(again.stdout, /^(wrote|removed) /m)
  assert.equal(read(join(home, '.agents/.filip-stack-host-config.json')), before)
})

test('only the managed runtime and CI reader receive the new grant, including in a home with spaces', (t) => {
  const home = mkdtempSync(join(tmpdir(), 'host config '))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const { stdout } = run({ home, command: 'apply' })
  assert.match(stdout, /wrote .*ci-status\.mjs[\s\S]*wrote .*filip-stack\.rules/u)
  const reader = `${home}/.agents/scripts/ci-status.mjs`
  assert.equal(read(reader), read(join(sourceRoot, 'agents/scripts/ci-status.mjs')))
  const node = installedNode(home)
  assert.equal(realpathSync(node), process.execPath)
  const command = `"${node}" "${reader}"`
  assert.ok(read(join(home, '.agents/AGENTS.md')).includes(command))
  const { autoMode, permissions } = JSON.parse(read(join(home, '.claude/settings.json')))
  assert.ok(autoMode.allow.some((rule) => rule.includes(command)))
  assert.equal(permissions, undefined)
  const rules = join(home, '.codex/rules/filip-stack.rules')
  assert.ok(read(rules).includes(`pattern = [${JSON.stringify(node)}, ${JSON.stringify(reader)}]`))
  if (spawnSync('codex', ['--version']).error) return
  const check = (...args) => {
    const result = spawnSync('codex', ['execpolicy', 'check', '--rules', rules, '--', ...args], { encoding: 'utf8' })
    assert.equal(result.status, 0, result.stderr)
    return JSON.parse(result.stdout).decision
  }
  assert.equal(check(node, reader, 'demo'), 'allow')
  assert.equal(check('op', 'read', 'op://vault/item/field'), 'prompt')
  for (const args of [
    ['gh', 'api'], [node, '-e', '0'], [node, './ci-status.mjs'], ['node', reader], ['sh', reader],
    ['bash', '-lc', `${command} demo && gh run rerun 42`], ['zsh', '-c', `${command} demo > report`],
  ]) {
    assert.notEqual(check(...args), 'allow')
  }
})

test('Homebrew upgrades preserve the exact grant only through the matching formula link', (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'host-config-brew-')))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const stable = join(root, 'opt/node')
  mkdirSync(dirname(stable))
  const apply = (version, linked) => {
    const keg = join(root, 'Cellar/node', version)
    const node = join(keg, 'bin/node')
    mkdirSync(dirname(node), { recursive: true })
    writeFileSync(node, '')
    if (linked) {
      rmSync(stable, { force: true })
      symlinkSync(keg, stable)
    }
    const home = join(root, 'home')
    const setup = 'data:text/javascript,' + encodeURIComponent(`process.execPath = ${JSON.stringify(node)}`)
    const result = spawnSync(process.execPath, ['--import', setup, script, 'apply', '--home', home], { encoding: 'utf8' })
    assert.equal(result.status, 0, result.stderr)
    return installedNode(home)
  }
  assert.equal(apply('24.0', true), join(stable, 'bin/node'))
  assert.equal(apply('24.1', true), join(stable, 'bin/node'))
  assert.equal(apply('24.2', false), join(root, 'Cellar/node/24.2/bin/node'))
})

test('a linked CI reader cannot get a grant or overwrite the link target', (t) => {
  const home = mkdtempSync(join(tmpdir(), 'host-config-link-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const scripts = join(home, '.agents/scripts')
  const external = join(home, 'elsewhere')
  mkdirSync(scripts, { recursive: true })
  symlinkSync(external, join(scripts, 'ci-status.mjs'))
  assert.match(run({ home, command: 'apply', expectFailure: true }).stderr, /ci-status\.mjs/u)
  for (const path of [external, join(home, '.codex/rules/filip-stack.rules'), join(home, '.claude/settings.json')]) {
    assert.equal(existsSync(path), false)
  }
})

const compaction = [
  'features.async_compaction_root_only = false',
  'features.async_compaction.enabled = true',
  'features.async_compaction.model_async_compact_threshold_percent = 65',
  '',
].join('\n')
const memoryOff = 'features.memories = false\nfeatures.external_agent_memory_import = false\n'
const codexDefaults = compaction + memoryOff

test('Codex starts with background compaction for roots and delegates', () => {
  const home = mkdtempSync(join(tmpdir(), 'host-config-codex-'))
  const config = join(home, '.codex/config.toml')
  run({ home, command: 'apply' })
  assert.equal(read(config), 'model_context_window = 400000\n' + codexDefaults)
  if (process.platform !== 'win32') assert.equal(statSync(config).mode & 0o777, 0o600)
  // The manifest retires entire files. It must never own the user's config.
  assert.equal(JSON.parse(read(join(home, '.agents/.filip-stack-host-config.json'))).files['.codex/config.toml'], undefined)
})

test('Codex sync preserves local TOML, normalizes root settings and skips a second write', () => {
  const home = mkdtempSync(join(tmpdir(), 'host-config-codex-'))
  const config = join(home, '.codex/config.toml')
  mkdirSync(dirname(config))
  const local = [
    'model = "local-model"', 'model_reasoning_effort = "high"', '# model_context_window = 1',
    'developer_instructions = """', '[example]', 'model_context_window = 12', '"""',
    'matrix = [', '  [1, 2],', ']', '',
  ].join('\r\n')
  const profile = '[profiles.local]\r\nmodel_context_window = 80000\r\nmodel_reasoning_effort = "low"'
  const old = '"model_context_window" = 128_000 # old\r\nmodel_context_window = 200000\r\nmodel_auto_compact_token_limit = 90000\r\n'
  writeFileSync(config, local + old + profile, { mode: 0o600 })
  assert.ok(states(home).some((line) => /^update +\.codex[/\\]config\.toml$/.test(line)))
  assert.equal(read(config), local + old + profile)
  run({ home, command: 'apply' })
  const expected = codexDefaults.replaceAll('\n', '\r\n') + local + 'model_context_window = 400000 # old\r\n' + profile
  assert.equal(read(config), expected)
  assert.equal(read(`${config}.bak`), local + old + profile)
  assert.ok(states(home).every((line) => line.startsWith('current')))
  assert.doesNotMatch(run({ home, command: 'apply' }).stdout, /^wrote /m)
  assert.equal(read(config), expected)

  assert.equal(existsSync(`${config}.bak.1`), false)
  writeFileSync(config, local + profile)
  run({ home, command: 'apply' })
  assert.equal(read(config), 'model_context_window = 400000\r\n' + codexDefaults.replaceAll('\n', '\r\n') + local + profile)
})

test('Codex keeps a multiline inline table separate from the root setting after it', () => {
  const home = mkdtempSync(join(tmpdir(), 'host-config-inline-'))
  const config = join(home, '.codex/config.toml')
  mkdirSync(dirname(config))
  const nested = 'profiles.local = {\n  model_context_window = 80000 }\n'
  writeFileSync(config, nested + 'model_context_window = 100000\n')
  run({ home, command: 'apply' })
  assert.equal(read(config), codexDefaults + nested + 'model_context_window = 400000\n')
})

test('Codex updates existing feature tables without changing unrelated flags or profiles', () => {
  const home = mkdtempSync(join(tmpdir(), 'host-config-codex-'))
  const config = join(home, '.codex/config.toml')
  mkdirSync(dirname(config))
  const profile = '[profiles.local.features]\nasync_compaction = false\n'
  const flags = '[features]\nother = true\nmemories = true # local\nexternal_agent_memory_import = true\nasync_compaction_root_only = true # local\n'
  const table = '[features.async_compaction]\nenabled = false\nmodel_async_compact_threshold_percent = 80\n'
  writeFileSync(config, flags + table + profile)
  run({ home, command: 'apply' })
  assert.equal(read(config), 'model_context_window = 400000\n' + flags.replaceAll('true #', 'false #').replace('import = true', 'import = false') +
    table.replace('false', 'true').replace('80', '65') + profile)
  assert.doesNotMatch(run({ home, command: 'apply' }).stdout, /^wrote /m)

  writeFileSync(config, '[features]\nasync_compaction = false\nother = true\n' + profile)
  run({ home, command: 'apply' })
  assert.equal(read(config), 'model_context_window = 400000\n[features]\n' +
    codexDefaults.replaceAll('features.', '') + 'other = true\n' + profile)
})

test('Codex merges inline feature tables, including nested values and shorthand flags', () => {
  const home = mkdtempSync(join(tmpdir(), 'host-config-codex-'))
  const config = join(home, '.codex/config.toml')
  mkdirSync(dirname(config))
  const other = 'other = { items = ["a,b", "}"] }'
  const settings = 'enabled = true, model_async_compact_threshold_percent = 65'
  const memory = 'memories = false, external_agent_memory_import = false'
  for (const [local, expected] of [
    ['features = { }', 'features = {async_compaction_root_only = false, async_compaction.enabled = true, async_compaction.model_async_compact_threshold_percent = 65, ' + memory + ' }'],
    [`features = { ${other}, async_compaction = false }`, `features = {async_compaction_root_only = false, ${memory}, ${other}, async_compaction = { ${settings} } }`],
    ['[features]\nasync_compaction = { enabled = false }', '[features]\nasync_compaction_root_only = false\n' + memory.replace(', ', '\n') + '\nasync_compaction = {model_async_compact_threshold_percent = 65, enabled = true }'],
  ]) {
    writeFileSync(config, local)
    assert.ok(states(home).some((line) => line.startsWith('update')))
    run({ home, command: 'apply' })
    assert.equal(read(config), 'model_context_window = 400000\n' + expected)
    assert.doesNotMatch(run({ home, command: 'apply' }).stdout, /^wrote /m)
  }
})

test('Codex recognizes escaped table names and leaves quoted dots literal', () => {
  const home = mkdtempSync(join(tmpdir(), 'host-config-codex-'))
  const config = join(home, '.codex/config.toml')
  mkdirSync(dirname(config))
  const header = '["featur\\u0065s"]\n'
  const unrelated = '"async_compaction.enabled" = false\n'
  writeFileSync(config, header + unrelated)
  run({ home, command: 'apply' })
  assert.equal(read(config), 'model_context_window = 400000\n' + header + codexDefaults.replaceAll('features.', '') + unrelated)
})

test('Claude starts with the Brief output style, kept out of the manifest', () => {
  const home = mkdtempSync(join(tmpdir(), 'host-config-claude-'))
  const settings = join(home, '.claude/settings.json')
  run({ home, command: 'apply' })
  // A list without "$defaults" would switch off Claude Code's built-in auto mode rules.
  assert.equal(read(settings), `${JSON.stringify({ outputStyle: 'Brief', autoMemoryEnabled: false, autoMode: { allow: ['$defaults', ...sharedRules(home)] } }, null, 2)}\n`)
  assert.ok(existsSync(join(home, '.claude/output-styles/brief.md')))
  if (process.platform !== 'win32') assert.equal(statSync(settings).mode & 0o777, 0o600)
  // The manifest retires entire files. It must never own the user's settings.
  assert.equal(JSON.parse(read(join(home, '.agents/.filip-stack-host-config.json'))).files['.claude/settings.json'], undefined)
})

test('Claude sync sets only the shared settings, keeps local settings and skips a second write', () => {
  const home = mkdtempSync(join(tmpdir(), 'host-config-claude-'))
  const settings = join(home, '.claude/settings.json')
  mkdirSync(dirname(settings))
  const local = '{\r\n\t"model": "opus",\r\n\t"autoMemoryEnabled": true,\r\n\t"outputStyle": "Concise",\r\n\t"permissions": { "allow": ["Bash(ls)"] },\r\n\t"autoMode": { "allow": [] }\r\n}'
  writeFileSync(settings, local)
  assert.ok(states(home).some((line) => /^update +\.claude[/\\]settings\.json$/.test(line)))
  run({ home, command: 'apply' })
  const expected = '{\r\n\t"model": "opus",\r\n\t"autoMemoryEnabled": false,\r\n\t"outputStyle": "Brief",\r\n\t"permissions": {\r\n\t\t"allow": [\r\n\t\t\t"Bash(ls)"\r\n\t\t]\r\n\t},\r\n\t"autoMode": {\r\n\t\t"allow": [\r\n'
    + `${sharedRules(home).map((rule) => `\t\t\t${JSON.stringify(rule)}`).join(',\r\n')}\r\n\t\t]\r\n\t}\r\n}`
  assert.equal(read(settings), expected)
  assert.equal(read(`${settings}.bak`), local)
  assert.ok(states(home).every((line) => line.startsWith('current')))
  assert.doesNotMatch(run({ home, command: 'apply' }).stdout, /^wrote /m)
  assert.equal(existsSync(`${settings}.bak.1`), false)
})

test('Claude sync replaces only the shared auto mode rules', () => {
  const home = mkdtempSync(join(tmpdir(), 'host-config-claude-'))
  const settings = join(home, '.claude/settings.json')
  mkdirSync(dirname(settings))
  const local = { outputStyle: 'Brief', autoMode: { soft_deny: ['$defaults', 'Local block'], allow: ['$defaults', '[filip-stack] Retired rule', 'Local rule'] } }
  writeFileSync(settings, JSON.stringify(local))
  run({ home, command: 'apply' })
  const synced = JSON.parse(read(settings))
  assert.deepEqual(synced.autoMode, { soft_deny: ['$defaults', 'Local block'], allow: ['$defaults', 'Local rule', ...sharedRules(home)] })
  // A rule the user adds after the shared ones is not a reason to rewrite the file.
  synced.autoMode.allow.push('Later local rule')
  writeFileSync(settings, JSON.stringify(synced))
  assert.ok(states(home).every((line) => line.startsWith('current')))

  // A source without shared rules retires them and adds nothing to a machine that never had any.
  const repo = join(mkdtempSync(join(tmpdir(), 'host-config-fixture-')), 'repo')
  copyHostConfig({ repo })
  writeFileSync(join(repo, 'host-config/claude-settings.json'), '{ "outputStyle": "Brief" }')
  const scriptPath = join(repo, 'scripts/host-config.mjs')
  run({ home, command: 'apply', scriptPath })
  assert.deepEqual(JSON.parse(read(settings)).autoMode.allow, ['$defaults', 'Local rule', 'Later local rule'])
  writeFileSync(settings, '{}')
  run({ home, command: 'apply', scriptPath })
  assert.deepEqual(JSON.parse(read(settings)), { outputStyle: 'Brief' })
})

test('apply refuses unreadable Claude settings before it changes anything', () => {
  const home = mkdtempSync(join(tmpdir(), 'host-config-claude-'))
  const settings = join(home, '.claude/settings.json')
  mkdirSync(dirname(settings))
  writeFileSync(settings, '{ "outputStyle": "Concise", }')
  const result = run({ home, command: 'apply', expectFailure: true })
  assert.match(result.stderr, /\.claude[/\\]settings\.json is not valid JSON/)
  writeFileSync(settings, '["outputStyle"]')
  assert.match(run({ home, command: 'apply', expectFailure: true }).stderr, /\.claude[/\\]settings\.json must hold a JSON object/)
  for (const autoMode of [null, [], { allow: 'Local rule' }]) {
    writeFileSync(settings, JSON.stringify({ autoMode }))
    assert.match(run({ home, command: 'apply', expectFailure: true }).stderr, /autoMode in \.claude[/\\]settings\.json must be an object/)
  }
  assert.deepEqual(readdirSync(home).sort(), ['.claude'])
  assert.deepEqual(readdirSync(join(home, '.claude')), ['settings.json'])
})

test('apply refuses a Codex config it cannot merge before it changes anything', () => {
  const home = mkdtempSync(join(tmpdir(), 'host-config-codex-'))
  const config = join(home, '.codex/config.toml')
  mkdirSync(dirname(config))
  for (const [local, message] of [
    ['model_context_window = "large"\n', /Expected a boolean or integer for model_context_window in \.codex\/config\.toml/],
    ['features = { other = true\n', /Unclosed inline table in \.codex\/config\.toml/],
  ]) {
    writeFileSync(config, local)
    assert.match(run({ home, command: 'apply', expectFailure: true }).stderr, message)
    assert.equal(read(config), local)
    assert.deepEqual(readdirSync(home), ['.codex'])
    assert.deepEqual(readdirSync(join(home, '.codex')), ['config.toml'])
  }
})

// An external fleet updater reads the target states after exactly two header lines.
test('status prints a two-line header, then one state line per target', () => {
  const home = mkdtempSync(join(tmpdir(), 'host-config-status-'))
  run({ home, command: 'apply' })
  const [applied, repository, ...targets] = run({ home, command: 'status' }).stdout.trimEnd().split('\n')
  assert.match(applied, /^applied: \S+$/)
  assert.match(repository, /^repository: \S+$/)
  assert.ok(targets.length > 0)
  for (const line of targets) assert.match(line, /^current +\S+$/)
})

const portableGuidance = (learning) => ({
  schemaVersion: 1,
  active: [{ subjectKey: 'testing', linkedSubjects: [], learning, confidence: 'high', examples: [] }],
  retired: [],
})

for (const mode of ['unset', 'empty', 'custom']) {
  test(`apply imports shared preferences with XDG_CONFIG_HOME ${mode}`, () => {
    const home = mkdtempSync(join(tmpdir(), 'host-config-import-'))
    const xdgConfigHome = mode === 'custom' ? mkdtempSync(join(tmpdir(), 'host-config-xdg-')) : mode === 'empty' ? '' : undefined
    const path = join(xdgConfigHome || join(home, '.config'), 'filip-stack/field-guide.json')
    const preferences = portableGuidance('Name tests after behavior.')
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, JSON.stringify(preferences))

    const result = run({ home, command: 'apply', xdgConfigHome })
    assert.match(result.stdout, /field-guide: created 1, promoted 0, retired 0, restored 0/)
    const memory = JSON.parse(read(join(home, '.field-guide/memory.json')))
    assert.deepEqual(memory.guidance.map(({ learning }) => learning), ['Name tests after behavior.'])
    assert.equal(read(path), JSON.stringify(preferences))
  })

  test(`field-guide-sync writes the dotfile and leaves the repository unchanged with XDG_CONFIG_HOME ${mode}`, () => {
    const repo = mkdtempSync(join(tmpdir(), 'host-config-sync-repo-'))
    const initialized = spawnSync('git', ['init', '-q', repo], { encoding: 'utf8' })
    assert.equal(initialized.status, 0, initialized.stderr)
    copyHostConfig({ repo })
    // A leftover export must never be imported or overwritten.
    mkdirSync(join(repo, 'host-config/field-guide'), { recursive: true })
    writeFileSync(join(repo, 'host-config/field-guide/shared.json'), JSON.stringify(portableGuidance('Legacy guidance.')))
    const before = snapshot(repo)
    const home = mkdtempSync(join(tmpdir(), 'host-config-sync-home-'))
    const xdgConfigHome = mode === 'custom' ? mkdtempSync(join(tmpdir(), 'host-config-sync-xdg-')) : mode === 'empty' ? '' : undefined
    const path = join(xdgConfigHome || join(home, '.config'), 'filip-stack/field-guide.json')
    const options = { home, scriptPath: join(repo, 'scripts/host-config.mjs'), xdgConfigHome }

    // Seed local guidance, then remove the dotfile to exercise first-time export.
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, JSON.stringify(portableGuidance('Name tests after behavior.')))
    run({ ...options, command: 'apply' })
    rmSync(dirname(path), { recursive: true })
    const result = run({ ...options, command: 'field-guide-sync' })
    assert.ok(result.stdout.includes(`exported shared guidance to ${path}`))
    assert.match(result.stdout, /add both to your dotfile manager/)
    assert.equal(JSON.parse(read(join(dirname(path), 'field-guide-annotations.json'))).schemaVersion, 1)
    assert.deepEqual(JSON.parse(read(path)), { ...portableGuidance('Name tests after behavior.'), schemaVersion: 2 })

    // Merge another machine's guidance before exporting the combined preferences.
    writeFileSync(path, JSON.stringify(portableGuidance('Keep tests focused.')))
    run({ ...options, command: 'field-guide-sync' })
    assert.deepEqual(JSON.parse(read(path)).active.map(({ learning }) => learning), [
      'Keep tests focused.', 'Name tests after behavior.',
    ])
    assert.deepEqual(snapshot(repo), before)
    if (mode === 'custom') assert.equal(existsSync(join(home, '.config/filip-stack/field-guide.json')), false)
  })
}

test('field-guide-sync refuses an unsupported dotfile version before it exports', () => {
  const home = mkdtempSync(join(tmpdir(), 'host-config-sync-version-'))
  const path = join(home, '.config/filip-stack/field-guide.json')
  const future = JSON.stringify({ ...portableGuidance('Name tests after behavior.'), schemaVersion: 99 })
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, future)

  const result = run({ home, command: 'field-guide-sync', expectFailure: true })
  assert.match(result.stderr, /unsupported shared guidance export version: 99/)
  assert.doesNotMatch(result.stdout, /exported shared guidance/)
  assert.equal(read(path), future)
})

test('field-guide-sync carries confirmations and their revocation in a second portable file', async () => {
  const fieldGuideScript = join(fixtureRoot, 'repo/plugins/field-guide/skills/field-guide/scripts/field-guide.mjs')
  const { confirmFromPrompt } = await import(fieldGuideScript)
  const xdgConfigHome = mkdtempSync(join(tmpdir(), 'host-config-annotations-xdg-'))
  const path = join(xdgConfigHome, 'filip-stack/field-guide.json')
  const annotationsPath = join(xdgConfigHome, 'filip-stack/field-guide-annotations.json')
  const [first, second] = ['first', 'second'].map((name) => mkdtempSync(join(tmpdir(), `host-config-annotations-${name}-`)))
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, JSON.stringify(portableGuidance('Remove merged worktrees without asking.')))
  run({ home: first, command: 'apply', xdgConfigHome })
  const [{ id, fingerprint }] = JSON.parse(read(join(first, '.field-guide/memory.json'))).guidance
  const outstanding = (home) => {
    const record = JSON.parse(read(join(home, '.field-guide/annotations.json'))).records[fingerprint]
    return record.confirmations.filter((entry) => !record.acknowledged.includes(entry.id) && record.revocations.every((revocation) => entry.seen.includes(revocation)))
  }

  confirmFromPrompt({ guideRoot: join(first, '.field-guide'), prompt: `confirm fg:${id}`, mainThread: true, host: 'codex' })
  run({ home: first, command: 'field-guide-sync', xdgConfigHome })
  assert.equal(JSON.parse(read(annotationsPath)).records[fingerprint].confirmations.length, 1)
  assert.doesNotMatch(read(annotationsPath), /worktrees/)
  run({ home: second, command: 'apply', xdgConfigHome })
  assert.equal(outstanding(second).length, 1)

  const unconfirmed = spawnSync(process.execPath, [fieldGuideScript, 'unconfirm', '--id', id, '--repo-root', join(fixtureRoot, 'repo'), '--guide-root', join(second, '.field-guide')], { encoding: 'utf8' })
  assert.equal(unconfirmed.status, 0, unconfirmed.stderr)
  run({ home: second, command: 'field-guide-sync', xdgConfigHome })
  run({ home: first, command: 'field-guide-sync', xdgConfigHome })
  assert.deepEqual(outstanding(first), [])

  const exported = read(path)
  writeFileSync(annotationsPath, JSON.stringify({ schemaVersion: 1, records: { [fingerprint]: { confirmations: [{ id: 'forged' }], triggers: [], acknowledged: [] } } }))
  const refused = run({ home: first, command: 'field-guide-sync', xdgConfigHome, expectFailure: true })
  assert.match(refused.stderr, /annotation/)
  assert.equal(read(path), exported)
})

test('apply keeps text outside the guidance block and refuses local edits inside it', () => {
  const home = mkdtempSync(join(tmpdir(), 'host-config-edits-'))
  run({ home, command: 'apply' })
  const path = join(home, '.codex/AGENTS.md')
  writeFileSync(path, `Local preface.\n\n${read(path)}\nLocal note.\n`)
  run({ home, command: 'apply' })
  assert.match(read(path), /^Local preface\.\n\n<!-- filip-stack/)
  assert.match(read(path), /Local note\.\n$/)

  writeFileSync(path, read(path).replace('## Evidence', '## Local evidence'))
  const refused = run({ home, command: 'apply', expectFailure: true })
  assert.match(refused.stdout, /^-## Local evidence$/m)
  assert.match(read(path), /## Local evidence/)

  // A private file keeps its permissions in the backup, whatever the umask.
  chmodSync(path, 0o600)
  run({ home, command: 'apply', args: ['--force'] })
  assert.match(read(`${path}.bak`), /## Local evidence/)
  assert.equal(statSync(`${path}.bak`).mode & 0o777, 0o600)
  assert.doesNotMatch(read(path), /## Local evidence/)
  assert.match(read(path), /^Local preface\./)
})

test('apply --force never writes a backup through a symlink at the backup path', () => {
  const home = mkdtempSync(join(tmpdir(), 'host-config-backup-link-'))
  run({ home, command: 'apply' })
  const path = join(home, '.codex/AGENTS.md')
  writeFileSync(path, read(path).replace('## Evidence', '## Local evidence'))
  const outside = join(home, 'outside.md')
  symlinkSync(outside, `${path}.bak`)
  run({ home, command: 'apply', args: ['--force'] })
  assert.equal(existsSync(outside), false)
  assert.equal(lstatSync(`${path}.bak`).isSymbolicLink(), true)
  assert.match(read(`${path}.bak.1`), /## Local evidence/)
})

// Only retired design-system files are left alone behind a symlink; a guidance file linked from a dotfile manager is written through the link.
test('apply writes a symlinked guidance file through its link', () => {
  const home = mkdtempSync(join(tmpdir(), 'host-config-linked-guidance-'))
  const dotfile = join(mkdtempSync(join(tmpdir(), 'host-config-dotfiles-')), 'CLAUDE.md')
  writeFileSync(dotfile, 'Local note.\n')
  mkdirSync(join(home, '.claude'))
  symlinkSync(dotfile, join(home, '.claude/CLAUDE.md'))
  run({ home, command: 'apply', args: ['--force'] })
  assert.ok(lstatSync(join(home, '.claude/CLAUDE.md')).isSymbolicLink())
  assert.match(read(dotfile), /^@.*\/\.agents\/AGENTS\.md$/m)
})

test('apply treats only whole delimiter lines as block markers', () => {
  const home = mkdtempSync(join(tmpdir(), 'host-config-delimiters-'))
  run({ home, command: 'apply' })
  const path = join(home, '.claude/CLAUDE.md')
  const block = read(path)
  const suffix = 'Quoted: <!-- filip-stack:host-config:end --> stays.\nNo trailing newline'
  writeFileSync(path, `${block}${suffix}`)
  writeFileSync(join(home, '.codex/AGENTS.md'), read(join(home, '.codex/AGENTS.md')).replace('## Evidence', '## Local evidence'))
  run({ home, command: 'apply', args: ['--force'] })
  assert.equal(read(path), `${block}${suffix}`)

  writeFileSync(path, `${block}${block}`)
  assert.match(run({ home, command: 'apply', expectFailure: true }).stderr, /exactly one filip-stack block/)
})

test('an interrupted apply keeps the files it wrote in the manifest', () => {
  const home = mkdtempSync(join(tmpdir(), 'host-config-interrupted-'))
  writeFileSync(join(home, '.codex'), 'not a directory\n')
  run({ home, command: 'apply', expectFailure: true })
  const manifest = JSON.parse(read(join(home, '.agents/.filip-stack-host-config.json')))
  assert.ok(manifest.files['.claude/agents/critic.md'])
  assert.equal(manifest.commit, null)
})

test('apply refuses to replace a guidance file without a block unless forced', () => {
  const home = mkdtempSync(join(tmpdir(), 'host-config-unmarked-'))
  mkdirSync(join(home, '.claude'), { recursive: true })
  writeFileSync(join(home, '.claude/CLAUDE.md'), '# Existing guidance\n')
  run({ home, command: 'apply', expectFailure: true })

  run({ home, command: 'apply', args: ['--force'] })
  assert.equal(read(join(home, '.claude/CLAUDE.md.bak')), '# Existing guidance\n')
  assert.ok(read(join(home, '.claude/CLAUDE.md')).startsWith(blockStart))
})

// Installs from before the shared file held the full guidance in the Claude block.
test('apply turns an unedited full Claude block into an import and keeps local text', () => {
  const home = mkdtempSync(join(tmpdir(), 'host-config-upgrade-'))
  run({ home, command: 'apply' })
  const manifestPath = join(home, '.agents/.filip-stack-host-config.json')
  const oldBody = '# Global Engineering Principles\n\nOld full guidance.\n'
  writeFileSync(join(home, '.claude/CLAUDE.md'), `Local preface.\n\n${blockStart} (managed by filip-stack; edit host-config/ there) -->\n${oldBody}${blockEnd}Local note.\n`)
  rmSync(join(home, '.agents/AGENTS.md'))
  const manifest = JSON.parse(read(manifestPath))
  manifest.files['.claude/CLAUDE.md'] = createHash('sha256').update(oldBody).digest('hex')
  delete manifest.files['.agents/AGENTS.md']
  writeFileSync(manifestPath, JSON.stringify(manifest))

  run({ home, command: 'apply' })
  const claude = read(join(home, '.claude/CLAUDE.md'))
  assert.match(claude, /^Local preface\.\n\n<!-- filip-stack/)
  assert.ok(claude.split('\n').includes(`@${join(home, '.agents/AGENTS.md')}`))
  assert.match(claude, /Local note\.\n$/)
  assert.doesNotMatch(claude, /Old full guidance/)
  assert.match(read(join(home, '.agents/AGENTS.md')), /## Skills and delegation/)
  assert.ok(states(home).every((line) => line.startsWith('current')))
})

test('apply retires the old role file but protects local edits', () => {
  const home = mkdtempSync(join(tmpdir(), 'host-config-removal-'))
  run({ home, command: 'apply' })
  const manifestPath = join(home, '.agents/.filip-stack-host-config.json')
  const retired = '.agents/roles.md'
  writeFileSync(join(home, retired), 'retired\n')
  const manifest = JSON.parse(read(manifestPath))
  manifest.files[retired] = createHash('sha256').update('retired\n').digest('hex')
  writeFileSync(manifestPath, JSON.stringify(manifest))

  writeFileSync(join(home, retired), 'edited\n')
  run({ home, command: 'apply', expectFailure: true })
  assert.equal(read(join(home, retired)), 'edited\n')
  writeFileSync(join(home, retired), 'retired\n')
  run({ home, command: 'apply' })
  assert.equal(existsSync(join(home, retired)), false)
  assert.equal(JSON.parse(read(manifestPath)).files[retired], undefined)
})

const hubJson = (home) => join(home, '.field-guide/hub.json')
const pointAtHub = (home) => {
  mkdirSync(dirname(hubJson(home)), { recursive: true })
  writeFileSync(hubJson(home), JSON.stringify({ url: 'https://hub.example.com' }))
}

test('with a hub configured, apply and field-guide-sync leave the dotfile route off and both files as they are', () => {
  const home = mkdtempSync(join(tmpdir(), 'host-config-hub-'))
  const path = join(home, '.config/filip-stack/field-guide.json')
  const annotationsPath = join(dirname(path), 'field-guide-annotations.json')
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, JSON.stringify(portableGuidance('Name tests after behavior.')))
  writeFileSync(annotationsPath, JSON.stringify({ schemaVersion: 1, records: {} }))
  const files = () => [read(path), read(annotationsPath)]
  const before = files()
  pointAtHub(home)

  for (const command of ['apply', 'field-guide-sync']) {
    const result = run({ home, command })
    assert.match(result.stdout, /Field Guide syncs with the hub that .*hub\.json names/u, command)
    assert.doesNotMatch(result.stdout, /field-guide: created|exported shared guidance/u, command)
    assert.deepEqual(files(), before, command)
    assert.equal(existsSync(join(home, '.field-guide/memory.json')), false, command)
  }

  // Without hub.json the route works as before.
  rmSync(hubJson(home))
  assert.match(run({ home, command: 'field-guide-sync' }).stdout, /exported shared guidance/u)
  assert.deepEqual(JSON.parse(read(join(home, '.field-guide/memory.json'))).guidance.map(({ learning }) => learning), ['Name tests after behavior.'])
})

// The dotfile route as the last release before the hub shipped it.
const preHubCommit = '7623ba13337d0e1b68e593bbc1785c54377e1097'

test('rollback from the hub: without hub.json, field-guide-sync writes legacy files with the seed, every confirmation and trigger, and a hub-era tombstone', async () => {
  const scripts = '../../plugins/field-guide/skills/field-guide/scripts'
  const { confirmFromPrompt, syncStore } = await import(`${scripts}/field-guide.mjs`)
  const { runSync } = await import(`${scripts}/sync-client.mjs`)
  const { mergeStates, projectState, stateDigest, stateOf, verifyNothingLost } = await import(`${scripts}/sync-merge.mjs`)
  const { detailHash, fingerprintFor } = await import(`${scripts}/portable-schema.mjs`)
  const sharedFingerprint = (record) => fingerprintFor({ scope: { kind: 'shared' }, ...record })
  const xdgConfigHome = mkdtempSync(join(tmpdir(), 'host-config-rollback-xdg-'))
  const home = mkdtempSync(join(tmpdir(), 'host-config-rollback-'))
  const guideRoot = join(home, '.field-guide')
  const path = join(xdgConfigHome, 'filip-stack/field-guide.json')
  const annotationsPath = join(dirname(path), 'field-guide-annotations.json')
  const legacy = () => stateOf({ guidance: JSON.parse(read(path)), annotations: JSON.parse(read(annotationsPath)) })
  const fieldGuide = (...args) => {
    const result = spawnSync(process.execPath, [join(fixtureRoot, 'repo', scripts.slice(6), 'field-guide.mjs'), ...args, '--repo-root', join(fixtureRoot, 'repo'), '--guide-root', guideRoot], { encoding: 'utf8' })
    assert.equal(result.status, 0, result.stderr)
    return JSON.parse(result.stdout).result
  }

  // The dotfile route seeds the store with two records, one with every detail field.
  const tools = { subjectKey: 'tools', linkedSubjects: ['editor'], learning: 'Keep tools current.', confidence: 'medium', generic: true, examples: [{ kind: 'pattern', language: 'sh', code: 'pnpm up' }] }
  const editor = { subjectKey: 'editor', linkedSubjects: [], learning: 'Format on save.', confidence: 'high', examples: [] }
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, JSON.stringify({ schemaVersion: 2, active: [tools, editor], retired: [] }))
  run({ home, command: 'apply', xdgConfigHome })
  const idOf = (record) => sharedFingerprint(record).replace('fingerprint', 'guidance')
  confirmFromPrompt({ guideRoot, prompt: `confirm fg:${idOf(tools).slice(12, 20)}`, mainThread: true, host: 'claude' })
  fieldGuide('annotate', '--id', idOf(editor), '--triggers', 'handoff')
  run({ home, command: 'field-guide-sync', xdgConfigHome })

  // Hub era. The hub holds another machine's confirmed record and a tombstone for a fingerprint
  // this machine never held, which only sync-state.json can keep.
  pointAtHub(home)
  const docs = { subjectKey: 'docs', linkedSubjects: [], learning: 'Link the spec.', confidence: 'high', examples: [] }
  const docsConfirmation = { id: `annotation:v1:${'d'.repeat(64)}`, at: '2026-01-01T00:00:00.000Z', seen: [] }
  const tombstone = { fingerprint: `fingerprint:v1:${'9'.repeat(64)}`, retirements: [`retirement:v1:${'8'.repeat(64)}`], acknowledged: [] }
  let hubState = {
    active: [docs],
    retired: [tombstone],
    annotations: { schemaVersion: 1, records: { [sharedFingerprint(docs)]: { confirmations: [docsConfirmation], triggers: [], acknowledged: [], revocations: [] } } },
  }
  const post = async (route, body) => {
    if (route === '/sync/v1/receipt') return { recorded: true }
    const { schemaVersion, ...incoming } = body.state
    hubState = mergeStates([hubState, incoming])
    const answer = projectState(hubState)
    return { revision: 1, state: { schemaVersion: 3, ...answer }, digest: stateDigest(answer), origins: {} }
  }
  const savedXdg = process.env.XDG_CONFIG_HOME
  process.env.XDG_CONFIG_HOME = xdgConfigHome
  try {
    await runSync({ guideRoot, post, store: syncStore })
  } finally {
    if (savedXdg === undefined) delete process.env.XDG_CONFIG_HOME
    else process.env.XDG_CONFIG_HOME = savedXdg
  }
  const seed = JSON.parse(read(join(guideRoot, 'sync-seed.json')))
  assert.equal(seed.verified, true)
  assert.equal(JSON.parse(read(join(guideRoot, 'sync-state.json'))).state.schemaVersion, 3)
  assert.equal(JSON.parse(read(join(guideRoot, 'memory.json'))).guidance.some(({ fingerprint }) => fingerprint === tombstone.fingerprint), false)
  assert.equal(legacy().retired.length, 0, 'the old dotfile must not hold the tombstone')

  // Rollback: remove hub.json and run field-guide-sync.
  rmSync(hubJson(home))
  run({ home, command: 'field-guide-sync', xdgConfigHome })
  const rolledBack = legacy()
  // Every seeded record is still active, so each manifest detail hash is in the legacy file.
  const hashes = Object.fromEntries(rolledBack.active.map((record) => [sharedFingerprint(record), detailHash(record)]))
  assert.deepEqual(Object.keys(seed.manifest.details).sort(), [tools, editor].map(sharedFingerprint).sort())
  for (const [fingerprint, hash] of Object.entries(seed.manifest.details)) assert.equal(hashes[fingerprint], hash, fingerprint)
  const legacyIds = (fingerprint, kind) => (rolledBack.annotations.records[fingerprint]?.[kind] ?? []).map(({ id }) => id)
  for (const [fingerprint, sets] of Object.entries(seed.manifest.annotations)) {
    for (const kind of ['confirmations', 'triggers']) {
      assert.deepEqual(sets[kind].filter((id) => !legacyIds(fingerprint, kind).includes(id)), [], `${kind} of ${fingerprint}`)
    }
  }
  assert.equal(legacyIds(sharedFingerprint(tools), 'confirmations').length, 1)
  assert.equal(legacyIds(sharedFingerprint(editor), 'triggers').length, 1)
  assert.deepEqual(legacyIds(sharedFingerprint(docs), 'confirmations'), [docsConfirmation.id])
  assert.deepEqual(rolledBack.retired.find(({ fingerprint }) => fingerprint === tombstone.fingerprint), tombstone)

  // The legacy verify: a pre-hub CLI imports both files into a new guide and exports over them,
  // as a machine on the dotfile route does, and loses nothing.
  const staged = mkdtempSync(join(tmpdir(), 'host-config-rollback-verify-'))
  const stagedPaths = { guidance: join(staged, 'field-guide.json'), annotations: join(staged, 'field-guide-annotations.json') }
  copyFileSync(path, stagedPaths.guidance)
  copyFileSync(annotationsPath, stagedPaths.annotations)
  const older = (...args) => {
    const result = spawnSync(process.execPath, [cliAt(preHubCommit), ...args, '--repo-root', join(fixtureRoot, 'repo'), '--guide-root', join(staged, 'guide')], { encoding: 'utf8' })
    assert.equal(result.status, 0, result.stderr)
  }
  older('init')
  older('import', '--input', stagedPaths.guidance, '--annotations', stagedPaths.annotations)
  older('export', '--output', stagedPaths.guidance, '--annotations', stagedPaths.annotations)
  verifyNothingLost({
    sent: rolledBack,
    received: stateOf({ guidance: JSON.parse(read(stagedPaths.guidance)), annotations: JSON.parse(read(stagedPaths.annotations)) }),
  })
})

test('update refuses to pull a checkout that is not on main', () => {
  const repo = mkdtempSync(join(tmpdir(), 'host-config-branch-'))
  spawnSync('git', ['init', '-q', '-b', 'feature', repo])
  mkdirSync(join(repo, 'scripts'))
  copyFileSync(script, join(repo, 'scripts/host-config.mjs'))
  const manifestModule = 'plugins/field-guide/skills/field-guide/scripts/host-config-manifest.mjs'
  mkdirSync(dirname(join(repo, manifestModule)), { recursive: true })
  copyFileSync(join(fixtureRoot, 'repo', manifestModule), join(repo, manifestModule))
  const home = mkdtempSync(join(tmpdir(), 'host-config-branch-home-'))
  const result = spawnSync(process.execPath, [join(repo, 'scripts/host-config.mjs'), 'update', '--home', home], { encoding: 'utf8' })
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /update runs only on main, but .* is on feature/)
  assert.deepEqual(readdirSync(home), [])
})

// A main checkout cloned from a source repository, so a commit in the source is there to pull.
const clonedCheckout = () => {
  const root = mkdtempSync(join(tmpdir(), 'host-config-update-'))
  const [source, checkout] = [join(root, 'source'), join(root, 'checkout')]
  const git = (cwd, ...args) => {
    const result = spawnSync('git', ['-c', 'user.name=test', '-c', 'user.email=test@example.com', ...args], { cwd, encoding: 'utf8' })
    assert.equal(result.status, 0, result.stderr)
  }
  const append = ({ repo = source, file, text }) => {
    writeFileSync(join(repo, file), `${read(join(repo, file))}${text}`)
    git(repo, 'commit', '-q', '-am', `change ${file}`)
  }
  copyHostConfig({ repo: source })
  git(source, 'init', '-q', '-b', 'main')
  git(source, 'add', '.')
  git(source, 'commit', '-q', '-m', 'init')
  git(root, 'clone', '-q', source, checkout)
  return { checkout, append, scriptPath: join(checkout, 'scripts/host-config.mjs') }
}

test('update applies the pulled sources with the pulled script, and leaves no dotfile or runner on a machine without them', () => {
  const { append, scriptPath } = clonedCheckout()
  append({ file: 'host-config/guidance.md', text: '\nPulled guidance.\n' })
  append({ file: 'scripts/host-config.mjs', text: "\nprocess.stdout.write(`pulled script ran ${command}\\n`)\n" })
  const home = mkdtempSync(join(tmpdir(), 'host-config-update-home-'))
  // The running script is the one from before the pull, so only a new process prints the marker.
  assert.match(run({ home, command: 'update', scriptPath }).stdout, /^pulled script ran apply$/m)
  assert.match(read(join(home, '.agents/AGENTS.md')), /\nPulled guidance\.\n$/)
  assert.equal(existsSync(join(home, '.config/filip-stack/field-guide.json')), false)
  assert.equal(existsSync(join(home, '.field-guide/runner')), false, 'no nightly timer, so no runner copy')
})

test('update applies nothing when the checkout cannot fast-forward', () => {
  const { checkout, append, scriptPath } = clonedCheckout()
  append({ file: 'host-config/guidance.md', text: '\nUpstream.\n' })
  append({ repo: checkout, file: 'host-config/guidance.md', text: '\nLocal commit.\n' })
  const home = mkdtempSync(join(tmpdir(), 'host-config-update-home-'))
  assert.match(run({ home, command: 'update', scriptPath, expectFailure: true }).stderr, /git pull --ff-only failed/)
  assert.deepEqual(readdirSync(home), [])
})

test('update refuses a local edit, and --force backs it up', () => {
  const { scriptPath } = clonedCheckout()
  const home = mkdtempSync(join(tmpdir(), 'host-config-update-home-'))
  const path = join(home, '.claude/CLAUDE.md')
  mkdirSync(dirname(path))
  writeFileSync(path, '# Existing guidance\n')
  assert.match(run({ home, command: 'update', scriptPath, expectFailure: true }).stderr, /changed locally/)
  assert.equal(read(path), '# Existing guidance\n')
  run({ home, command: 'update', scriptPath, args: ['--force'] })
  assert.equal(read(`${path}.bak`), '# Existing guidance\n')
  assert.ok(read(path).startsWith(blockStart))
})

test('update syncs an existing Field Guide dotfile unless a hub is configured', () => {
  const { scriptPath } = clonedCheckout()
  const home = mkdtempSync(join(tmpdir(), 'host-config-update-home-'))
  const path = join(home, '.config/filip-stack/field-guide.json')
  mkdirSync(dirname(path), { recursive: true })
  // Guidance saved on this machine reaches the dotfile alongside another machine's.
  writeFileSync(path, JSON.stringify(portableGuidance('Name tests after behavior.')))
  run({ home, command: 'apply', scriptPath })
  writeFileSync(path, JSON.stringify(portableGuidance('Keep tests focused.')))
  run({ home, command: 'update', scriptPath })
  assert.deepEqual(JSON.parse(read(path)).active.map(({ learning }) => learning), [
    'Keep tests focused.', 'Name tests after behavior.',
  ])

  pointAtHub(home)
  writeFileSync(path, JSON.stringify(portableGuidance('Write the test first.')))
  const before = read(path)
  assert.match(run({ home, command: 'update', scriptPath }).stdout, /Field Guide syncs with the hub/u)
  assert.equal(read(path), before)
})

// Writes the nightly unit this platform uses, as an earlier install left it.
const installNightlyUnit = ({ home, guideRoot }) => {
  const [directory, units] = process.platform === 'darwin'
    ? ['Library/LaunchAgents', { 'dev.field-guide.nightly.plist': `<string>--guide-root</string><string>${guideRoot}</string>\n` }]
    : ['.config/systemd/user', {
      'field-guide-nightly.timer': '[Timer]\n',
      'field-guide-nightly.service': `[Service]\nExecStart="node" "script" "run" "--if-due" "--guide-root" "${guideRoot}"\n`,
    }]
  mkdirSync(join(home, directory), { recursive: true })
  for (const [name, text] of Object.entries(units)) writeFileSync(join(home, directory, name), text)
}

test('update refreshes the nightly runner under the guide root its unit names, unless the runner is held', () => {
  const { checkout, append, scriptPath } = clonedCheckout()
  const home = mkdtempSync(join(tmpdir(), 'host-config-update-home-'))
  const guideRoot = join(home, 'custom-guide')
  mkdirSync(guideRoot)
  installNightlyUnit({ home, guideRoot })
  const gate = 'plugins/field-guide/skills/field-guide/scripts/hub-gate.mjs'
  const installedGate = join(guideRoot, 'runner/scripts/hub-gate.mjs')
  const update = () => run({ home, command: 'update', scriptPath })

  for (const change of ['first install', 'later upgrade']) {
    append({ file: gate, text: `// ${change}\n` })
    update()
    assert.ok(read(installedGate).includes(change), change)
  }

  const receipt = join(guideRoot, 'setup.json')
  writeFileSync(receipt, JSON.stringify({ ...JSON.parse(read(receipt)), held: true }))
  append({ file: gate, text: '// change while held\n' })
  update()
  assert.match(read(join(checkout, gate)), /change while held/)
  assert.doesNotMatch(read(installedGate), /change while held/)
})

// A fixture repository whose models.json the test edits.
const rosterFixture = (edit) => {
  const root = mkdtempSync(join(tmpdir(), 'host-config-roster-'))
  copyHostConfig({ repo: join(root, 'repo') })
  assert.equal(spawnSync('git', ['init', '-q', join(root, 'repo')]).status, 0)
  const rosterPath = join(root, 'repo/host-config/models.json')
  const roster = JSON.parse(read(rosterPath))
  edit(roster)
  writeFileSync(rosterPath, JSON.stringify(roster))
  return join(root, 'repo/scripts/host-config.mjs')
}

test('one models.json edit renames a model in the guidance and every agent profile', () => {
  let old
  const scriptPath = rosterFixture((roster) => {
    old = roster.claude.fast
    roster.claude.fast = { id: 'claude-haiku-9-9', label: 'Haiku 9.9' }
  })
  const home = mkdtempSync(join(tmpdir(), 'host-config-roster-home-'))
  run({ home, command: 'apply', scriptPath })
  assert.match(read(join(home, '.claude/agents/explorer.md')), /^model: claude-haiku-9-9$/m)
  assert.match(read(join(home, '.claude/agents/explorer.md')), /Runs on Haiku 9\.9 /)
  for (const host of ['claude', 'codex', 'antigravity']) assert.match(read(join(home, `.agents/delegation/${host}.md`)), /`claude-haiku-9-9`/)
  for (const entry of readdirSync(home, { recursive: true, withFileTypes: true }).filter((item) => item.isFile())) {
    const text = read(join(entry.parentPath, entry.name))
    assert.doesNotMatch(text, /\{\{(?:model|include):/, entry.name)
    for (const name of [old.id, old.label]) assert.ok(!text.includes(name), `${entry.name} still names ${name}`)
  }
})

test('apply fails on a model placeholder that models.json does not define', () => {
  const scriptPath = rosterFixture((roster) => { delete roster.codex.balanced })
  const result = run({ home: mkdtempSync(join(tmpdir(), 'host-config-roster-home-')), command: 'apply', scriptPath, expectFailure: true })
  assert.match(result.stderr, /\{\{model:codex\.balanced\.id\}\}/)
})

test('only the Codex fast-tier role requests fast mode', () => {
  const { codex } = JSON.parse(read(join(sourceRoot, 'models.json')))
  const home = mkdtempSync(join(tmpdir(), 'host-config-fast-'))
  run({ home, command: 'apply' })
  const agentsDir = join(home, '.codex/agents')
  const profiles = readdirSync(agentsDir).map((name) => [name, read(join(agentsDir, name))])
  assert.ok(profiles.some(([, text]) => text.split('\n').includes(`model = "${codex.fast.id}"`)), 'a Codex profile runs the fast tier')
  for (const [name, text] of profiles) {
    const runsFast = text.split('\n').some((line) => line.trim() === `model = "${codex.fast.id}"`)
    const tiers = text.split('\n').filter((line) => /^\s*"?service_tier"?\s*=/.test(line)).map((line) => line.trim())
    assert.deepEqual(tiers, runsFast ? ['service_tier = "priority"'] : [], name)
  }
  const delegation = read(join(home, '.agents/delegation/codex.md'))
  assert.ok(delegation.includes(`target ${codex.fast.label} with \`serviceTier: priority\` (fast mode) and other Codex models with \`serviceTier: default\``))
  assert.ok(delegation.includes(`In T3 start a ${codex.fast.label} subagent with \`delegate_task\`, not a native spawn, unless this thread already runs in fast mode`))
  assert.ok(delegation.includes(`Outside T3, run ${codex.fast.label} only through \`explorer\``))
})

test('every delegation file the guidance names ships with the shared rules', () => {
  const home = mkdtempSync(join(tmpdir(), 'host-config-delegation-'))
  run({ home, command: 'apply' })
  const paths = [...read(join(home, '.agents/AGENTS.md')).matchAll(/`(\/[^`]*\/delegation\/\w+\.md)`/gu)].map(([, path]) => path)
  assert.equal(paths.length, 3)
  for (const path of paths) assert.match(read(path), /^## Limits and fallback$/mu, path)
})

test('host-config sources name models only in models.json', () => {
  const roster = JSON.parse(read(join(sourceRoot, 'models.json')))
  const names = Object.values(roster).flatMap((tiers) => Object.values(tiers).flatMap(({ id, label }) => [id, label]))
  const files = readdirSync(sourceRoot, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name !== 'models.json')
  for (const entry of files) {
    const text = read(join(entry.parentPath, entry.name))
    for (const name of names) {
      const pattern = new RegExp(`(?<![\\w.-])${name.replaceAll('.', '\\.')}(?![\\w.-])`)
      assert.doesNotMatch(text, pattern, `${entry.name} names ${name}; use a {{model:…}} placeholder`)
    }
  }
})

test('host-config sources contain no machine-specific home paths', () => {
  const files = readdirSync(sourceRoot, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile())
  for (const entry of files) {
    assert.doesNotMatch(read(join(entry.parentPath, entry.name)), /\/Users\/|\/home\/[a-z]/, entry.name)
  }
})
