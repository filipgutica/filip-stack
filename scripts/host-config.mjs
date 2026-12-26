#!/usr/bin/env node
// Applies host-config/ to the Claude, Codex, and shared agent directories in a home directory.
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { constants, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { hostConfigManifestPath } from '../plugins/field-guide/skills/field-guide/scripts/host-config-manifest.mjs'

const scriptPath = fileURLToPath(import.meta.url)
const repoRoot = join(dirname(scriptPath), '..')
const sourceRoot = join(repoRoot, 'host-config')
const sharedGuidancePath = (home) => join(process.env.XDG_CONFIG_HOME || join(home, '.config'), 'filip-stack', 'field-guide.json')
// Confirmations and event triggers travel in a second file beside the shared guidance.
const sharedAnnotationsPath = (home) => join(dirname(sharedGuidancePath(home)), 'field-guide-annotations.json')
// A guide with hub.json syncs with the Field Guide hub instead, so host config leaves the dotfile
// route off and both files on disk. Removing hub.json turns the route back on.
const hubConfigPath = (home) => join(home, '.field-guide', 'hub.json')
const hubNotice = (home) => `Field Guide syncs with the hub that ${hubConfigPath(home)} names, so the shared preference files are left as they are\n`
// Folders where host config once installed the design system, which now ships as the design-system plugin.
// Kept only to retire old installs.
const retiredDesignFolders = ['design-system', 'design-language']
const designPluginNotice = 'The design system now ships as the design-system plugin. Install it with '
  + '`claude plugin marketplace add filipgutica/design-system && claude plugin install design-system@design-system` and '
  + '`codex plugin marketplace add filipgutica/design-system && codex plugin add design-system@design-system`.'
const fieldGuideScript = join(repoRoot, 'plugins', 'field-guide', 'skills', 'field-guide', 'scripts', 'field-guide.mjs')
const blockStart = '<!-- filip-stack:host-config:begin (managed by filip-stack; edit host-config/ there) -->'
const blockEnd = '<!-- filip-stack:host-config:end -->'

// Install managed scripts before Codex grants access to them, even if apply
// is interrupted. Claude settings already follow all file installs.
const fileRoots = [['claude', '.claude'], ['agents', '.agents'], ['codex', '.codex']]
// The shared guidance installs as ~/.agents/AGENTS.md. Its source is not named AGENTS.md, so
// agents working in this repository never load the unrendered template as a rule.
// Each host's guidance file gets a managed block, and text outside the block stays local.
// Claude imports the shared file; Codex has no imports, so its block holds the full text.
const sharedGuidanceTarget = '.agents/AGENTS.md'
const guidanceTargets = [
  ['claude', '.claude/CLAUDE.md', ({ home }) => `@${join(home, sharedGuidanceTarget)}\n`],
  ['codex', '.codex/AGENTS.md', ({ shared }) => shared],
]

const commands = ['status', 'apply', 'update', 'field-guide-sync']
const usage = `Usage: host-config.mjs <${commands.join('|')}> [--home <dir>] [--force]`

const fail = (message) => {
  process.stderr.write(`host-config: ${message}\n`)
  process.exit(1)
}

const parseArgs = (argv) => {
  const [command, ...rest] = argv
  if (!commands.includes(command)) fail(usage)
  const options = { home: homedir(), force: false }
  for (let index = 0; index < rest.length; index += 1) {
    if (rest[index] === '--force' && ['apply', 'update'].includes(command)) options.force = true
    else if (rest[index] === '--home' && rest[index + 1]) options.home = resolve(rest[(index += 1)])
    else fail(usage)
  }
  return { command, options }
}

const read = (path) => readFileSync(path, 'utf8')
const hash = (text) => createHash('sha256').update(text).digest('hex')

const listFiles = (directory) => (
  readdirSync(directory, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name !== '.DS_Store')
    .map((entry) => join(entry.parentPath, entry.name))
)

// Model names live only in models.json. Templates name a model as {{model:<provider>.<tier>.<id|label>}}.
let roster
const renderModel = (placeholder, provider, tier, field) => {
  roster ??= JSON.parse(read(join(sourceRoot, 'models.json')))
  return roster[provider]?.[tier]?.[field] ?? fail(`${placeholder} is not defined in host-config/models.json`)
}
// Homebrew removes old versioned binaries. Use only the corresponding
// formula's stable path, verified against this process, never a PATH search.
const nodeCommand = () => {
  const binary = process.execPath
  const stable = binary.replace(/\/Cellar\/(node(?:@\d+)?)\/[^/]+\/bin\/node$/u, '/opt/$1/bin/node')
  if (stable === binary) return binary
  try {
    return realpathSync(stable) === binary ? stable : binary
  } catch {
    return binary
  }
}
const runtime = nodeCommand()

// {{include:<file>}} pulls in a shared part from host-config/, such as the rules every delegation file repeats.
const renderText = ({ text, home, rules = false }) => text
  .replace(/^\{\{include:([\w.-]+)\}\}\n/gmu, (_, file) => read(join(sourceRoot, file)))
  .replace(/\{\{(HOME|NODE)\}\}/gu, (_, key) => {
    const value = key === 'HOME' ? home : runtime
    // These placeholders occur inside double-quoted Starlark strings in rules.
    return rules ? JSON.stringify(value).slice(1, -1) : value
  })
  .replace(/\{\{model:([a-z]+)\.([a-z]+)\.(id|label)\}\}/g, renderModel)

const desiredTargets = ({ home }) => {
  const targets = new Map()
  for (const [source, target] of fileRoots) {
    const directory = join(sourceRoot, source)
    for (const file of listFiles(directory)) {
      const relativePath = join(target, relative(directory, file))
      targets.set(relativePath, { kind: 'file', content: renderText({ text: read(file), home, rules: file.endsWith('.rules') }) })
    }
  }
  const shared = renderText({ text: read(join(sourceRoot, 'guidance.md')), home })
  targets.set(sharedGuidanceTarget, { kind: 'file', content: shared })
  for (const [host, target, render] of guidanceTargets) {
    const content = render({ home, shared })
    if (hasDelimiterLine(content)) fail(`${host} guidance must not contain a filip-stack delimiter line`)
    targets.set(target, { kind: 'block', content })
  }
  return targets
}

// Delimiters count only as whole lines, so text can quote them.
const delimiterOffsets = ({ text, delimiter }) => {
  const offsets = []
  let offset = 0
  for (const line of text.split('\n')) {
    if (line === delimiter) offsets.push(offset)
    offset += line.length + 1
  }
  return offsets
}

const hasDelimiterLine = (text) => (
  text.split('\n').some((line) => line === blockStart || line === blockEnd)
)

const splitBlock = ({ text, path }) => {
  const starts = delimiterOffsets({ text, delimiter: blockStart })
  const ends = delimiterOffsets({ text, delimiter: blockEnd })
  if (starts.length === 0 && ends.length === 0) return null
  if (starts.length !== 1 || ends.length !== 1 || ends[0] < starts[0]) fail(`${path} must contain exactly one filip-stack block`)
  const afterEnd = ends[0] + blockEnd.length
  return {
    before: text.slice(0, starts[0]),
    body: text.slice(starts[0] + blockStart.length + 1, ends[0]),
    after: text.slice(text[afterEnd] === '\n' ? afterEnd + 1 : afterEnd),
  }
}

// Returns the managed text of a target: the whole file, or the block body.
// `unmarked` means a guidance file exists but has no block yet.
const readManaged = ({ home, target, kind }) => {
  const path = join(home, target)
  if (!existsSync(path)) return { content: null }
  const text = read(path)
  if (kind === 'file') return { content: text }
  const block = splitBlock({ text, path })
  if (block) return { content: block.body }
  return text.trim().length === 0 ? { content: null } : { content: text, unmarked: true }
}

const readManifest = (home) => {
  const path = hostConfigManifestPath(home)
  return existsSync(path) ? JSON.parse(read(path)) : { commit: null, files: {} }
}

const sourceCommit = () => {
  const git = (args) => spawnSync('git', ['-C', repoRoot, ...args], { encoding: 'utf8' })
  const head = git(['rev-parse', '--short', 'HEAD']).stdout.trim() || 'unknown'
  const dirty = git(['status', '--porcelain', '--', 'host-config']).stdout.trim().length > 0
  return dirty ? `${head}+dirty` : head
}

// Returns the retired design folder that holds `target`, or undefined.
const designFolderOf = (target) => retiredDesignFolders.find((folder) => target.startsWith(`${folder}/`))

// The retired design folders were filip-stack's, so a symlink there points at something the user owns.
// Host config never reads or removes a file there through one; it reports the path as `symlink`.
// Other targets, such as a CLAUDE.md linked from a dotfile manager, still follow links.
const throughSymlink = ({ home, target }) => {
  if (!designFolderOf(target)) return false
  const parts = target.split('/')
  return parts.some((_, index) => lstatSync(join(home, ...parts.slice(0, index + 1)), { throwIfNoEntry: false })?.isSymbolicLink())
}

// A linked or special file could redirect a newly privileged command outside
// the managed installation. Check before reading it or writing any grant.
const checkStatusReader = (home) => {
  const target = join(home, '.agents/scripts/ci-status.mjs')
  for (const path of [join(home, '.agents'), dirname(target), target]) {
    const entry = lstatSync(path, { throwIfNoEntry: false })
    if (!entry) return
    if (path === target ? !entry.isFile() || entry.nlink !== 1 : !entry.isDirectory()) {
      fail(`Cannot install ci-status.mjs through a link or special file at ${path}`)
    }
  }
}

// Classifies each target as current, update, edited, remove, edited-remove, or symlink.
// A target is edited when its managed text differs from both the repository
// version and the version this script last applied.
const plan = ({ home }) => {
  checkStatusReader(home)
  const manifest = readManifest(home)
  const desired = desiredTargets({ home })
  const entries = []
  for (const [target, { kind, content }] of desired) {
    const current = readManaged({ home, target, kind })
    const appliedHash = manifest.files[target]
    let state = 'update'
    if (current.content === content && !current.unmarked) state = 'current'
    else if (current.unmarked) state = 'edited'
    else if (current.content !== null && hash(current.content) !== appliedHash) state = 'edited'
    entries.push({ target, kind, content, current, state })
  }
  for (const [target, appliedHash] of Object.entries(manifest.files)) {
    if (!desired.has(target)) entries.push({ target, kind: 'file', content: null, ...retiredState({ home, target, appliedHash }) })
  }
  return { manifest, entries }
}

// Classifies a target that was applied earlier but that the sources no longer produce.
const retiredState = ({ home, target, appliedHash }) => {
  if (throughSymlink({ home, target })) return { current: { content: null }, state: 'symlink' }
  const current = readManaged({ home, target, kind: 'file' })
  return { current, state: current.content === null || hash(current.content) === appliedHash ? 'remove' : 'edited-remove' }
}

const printDiff = ({ target, current, content }) => {
  const directory = mkdtempSync(join(tmpdir(), 'host-config-diff-'))
  const local = join(directory, 'local')
  const repository = join(directory, 'filip-stack')
  writeFileSync(local, current.content ?? '')
  writeFileSync(repository, content ?? '')
  const result = spawnSync('diff', ['-u', '--label', `local/${target}`, '--label', `filip-stack/${target}`, local, repository], { encoding: 'utf8' })
  process.stdout.write(result.stdout)
  rmSync(directory, { recursive: true, force: true })
}

// Fleet sync runs from a plain checkout without installed dependencies. Skip TOML
// strings and comments before looking for a table header or a root assignment.
// Brackets inside a multiline array are values, not table headers.
const codexConfigTarget = '.codex/config.toml'
const part = /[\w-]+|"(?:\\.|[^"\\\n])*"|'[^'\n]*'/
const keyPath = `(?:${part.source})(?:[ \\t]*\\.[ \\t]*(?:${part.source}))*`
const literals = /#[^\n]*|"""(?:\\[\s\S]|[^"\\]|"(?!""))*"{3,5}|'''[\s\S]*?'{3,5}|"(?:\\.|[^"\\\n])*"|'[^'\n]*'/
// Decode escapes within each key separately. A dot inside quotes stays literal.
const normalize = (name) => Array.from(name.matchAll(new RegExp(part, 'g')), ([raw]) => {
  const key = raw.startsWith('"')
    ? raw.replace(/\\(?:u([\da-fA-F]{4})|U([\da-fA-F]{8})|x([\da-fA-F]{2})|.)/g,
      (escape, short, long, byte) => short || long || byte ? String.fromCodePoint(parseInt(short || long || byte, 16)) : escape)
    : raw
  return key.replace(/^(["'])([\w-]+)\1$/, '$2')
}).join('.')

const codexAssignment = function* ({ text, match, prefix, inline = false }) {
  const [token, name, raw] = match
  const key = prefix + normalize(name)
  const value = raw.trimEnd()
  const start = match.index + token.length
  if (['features', 'features.async_compaction'].includes(key) && value.startsWith('{')) {
    yield* inlineSettings(text, start + 1, key + '.')
  } else if (inline && key === 'features.async_compaction' && /^(true|false)$/.test(value)) {
    // Replace a shorthand flag inside an inline table with a nested table.
    yield { prefix: key + '.', start, end: start + value.length, inline: true }
  } else {
    yield { key, value, start: match.index, end: start + value.length }
  }
}

// Only descend into the two managed tables. Skip strings, arrays and local tables intact.
const inlineSettings = function* (text, start, prefix) {
  const assignment = new RegExp(`(${keyPath})[ \\t]*=[ \\t]*(?=([^,}#\\r\\n]*))`)
  const tokens = new RegExp([assignment.source, literals.source, /[\[\]{}]/.source].join('|'), 'g')
  tokens.lastIndex = start
  let depth = 0
  let empty = true
  for (const match of text.matchAll(tokens)) {
    const [token, name] = match
    if (token === '}' && !depth) {
      yield { prefix, start, inline: true, empty }
      return
    }
    if (token === '{' || token === '[') depth++
    if (token === '}' || token === ']') depth--
    if (!name || depth) continue
    empty = false
    yield* codexAssignment({ text, match, prefix, inline: true })
  }
  fail(`Unclosed inline table in ${codexConfigTarget}`)
}

const codexSettings = function* (text) {
  const assignment = new RegExp(`^[ \\t]*(${keyPath})[ \\t]*=[ \\t]*(?=([^#\\r\\n]*))`)
  const header = new RegExp(`^[ \\t]*\\[[ \\t]*(${keyPath})[ \\t]*\\][ \\t]*(?:#[^\\n]*)?(?:\\r?\\n|$)`)
  const tokens = new RegExp([assignment.source, header.source, literals.source, /[\[\]{}]/.source].join('|'), 'gm')
  let depth = 0
  let prefix = ''
  for (const match of text.matchAll(tokens)) {
    const [token, name, , table] = match
    if (table && depth === 0) {
      prefix = normalize(table) + '.'
      yield { prefix, start: match.index + token.length }
    } else if (name && depth === 0 && prefix !== null) {
      yield* codexAssignment({ text, match, prefix })
    } else if (token === '[' || token === '{') {
      if (!depth && token === '[' && !text.slice(text.lastIndexOf('\n', match.index) + 1, match.index).trim()) prefix = null
      depth++
    } else if (token === ']' || token === '}') depth--
  }
}

const updateCodexSetting = ({ key, value, start, end, pending, text, newline, edits }) => {
  const replacement = pending.get(key)
  if (!replacement && !['model_context_window', 'model_auto_compact_token_limit', 'features.async_compaction'].includes(key)) return
  if (!/^(?:true|false|[+\-]?(?:[\d_]+|0x[\da-fA-F_]+|0o[0-7_]+|0b[01_]+))$/.test(value)) {
    fail(`Expected a boolean or integer for ${key} in ${codexConfigTarget}`)
  }
  if (replacement) {
    const content = key === 'model_context_window' ? key + ' = ' + replacement : text.slice(start, end - value.length) + replacement
    edits.push({ start, end, content })
    pending.delete(key)
  } else {
    // Remove old limits, duplicate windows and the shorthand boolean flag.
    edits.push({ start, end: text.startsWith(newline, end) ? end + newline.length : end, content: '' })
  }
}

const formatCodexFields = ({ fields, table, text, newline }) => {
  const { start, end, inline, empty } = table
  if (end) return `{ ${fields.join(', ')} }`
  if (inline) return fields.join(', ') + (empty ? '' : ',')
  const separator = start && text[start - 1] !== '\n' ? newline : ''
  return separator + fields.join(newline) + newline
}

const insertCodexSettings = ({ tables, pending, text, newline, edits }) => {
  // Insert missing keys inside the deepest existing table to avoid redefining it.
  tables.sort((a, b) => b.prefix.length - a.prefix.length)
  for (const table of tables) {
    const { prefix, start, end } = table
    const fields = []
    for (const [key, value] of pending) {
      if (!key.startsWith(prefix)) continue
      fields.push(key.slice(prefix.length) + ' = ' + value)
      pending.delete(key)
    }
    if (!fields.length) continue
    const content = formatCodexFields({ fields, table, text, newline })
    edits.push({ start, end: end ?? start, content })
  }
}

const codexConfig = (home) => {
  const defaults = read(join(sourceRoot, 'codex-defaults.toml'))
  const pending = new Map(Array.from(codexSettings(defaults), ({ key, value }) => [key, value]))
  const path = join(home, codexConfigTarget)
  const before = existsSync(path) ? read(path) : ''
  const bom = before.startsWith('\uFEFF') ? '\uFEFF' : ''
  const text = before.slice(bom.length)
  const newline = text.includes('\r\n') ? '\r\n' : '\n'
  const tables = [{ prefix: '', start: 0 }]
  const edits = []
  for (const setting of codexSettings(text)) {
    if (setting.prefix) {
      tables.push(setting)
      continue
    }
    updateCodexSetting({ ...setting, pending, text, newline, edits })
  }
  insertCodexSettings({ tables, pending, text, newline, edits })
  let result = text
  for (const { start, end, content } of edits.sort((a, b) => b.start - a.start)) {
    result = result.slice(0, start) + content + result.slice(end)
  }
  const after = bom + result
  return { target: codexConfigTarget, path, before, after, state: before === after ? 'current' : 'update' }
}

// Writes a merged settings file: the Codex config or the Claude settings. Keep these files out of
// the manifest. Retiring a managed file deletes it in full.
const writeMerged = ({ target, path, state, before, after }) => {
  if (state === 'current') return
  mkdirSync(dirname(path), { recursive: true })
  const current = existsSync(path) ? read(path) : ''
  if (current !== before) fail(`${target} changed during apply. Retry sync.`)
  if (existsSync(path)) backUp(path)
  writeFileSync(path, after, { mode: 0o600 })
  process.stdout.write(`wrote ${target}\n`)
}

const claudeSettingsTarget = '.claude/settings.json'

// Apply puts this prefix on each shared auto mode rule it writes, so a later apply can update or remove
// the shared rules and leave the machine's own rules alone.
const sharedRulePrefix = '[filip-stack] '
const isSharedRule = (rule) => typeof rule === 'string' && rule.startsWith(sharedRulePrefix)
// Claude Code replaces its built-in rules with the list unless the list holds "$defaults", so a new
// list starts with it. A machine that has a list keeps its own choice.
const mergeAutoMode = ({ local, shared, home }) => {
  const isObject = local === undefined || (local !== null && typeof local === 'object' && !Array.isArray(local))
  const { allow = ['$defaults'] } = (isObject && local) || {}
  if (!isObject || !Array.isArray(allow)) {
    fail(`autoMode in ${claudeSettingsTarget} must be an object, and its allow a list. Fix it, then rerun apply.`)
  }
  const rules = (shared?.allow ?? []).map((text) => sharedRulePrefix + renderText({ text, home }))
  if (JSON.stringify(allow.filter(isSharedRule)) === JSON.stringify(rules)) return local
  return { ...local, allow: [...allow.filter((rule) => !isSharedRule(rule)), ...rules] }
}

// Sets the top-level keys in host-config/claude-settings.json, such as the fleet's default output
// style, merges its auto mode rules, and keeps every other setting. The file keeps its indent unit,
// line endings and key order.
const claudeSettings = (home) => {
  const { autoMode, ...defaults } = JSON.parse(read(join(sourceRoot, 'claude-settings.json')))
  const path = join(home, claudeSettingsTarget)
  const before = existsSync(path) ? read(path) : ''
  const bom = before.startsWith('﻿') ? '﻿' : ''
  const text = before.slice(bom.length)
  let settings = {}
  if (text.trim()) {
    try {
      settings = JSON.parse(text)
    } catch {
      fail(`${claudeSettingsTarget} is not valid JSON. Fix it, then rerun apply.`)
    }
    if (settings === null || typeof settings !== 'object' || Array.isArray(settings)) {
      fail(`${claudeSettingsTarget} must hold a JSON object. Fix it, then rerun apply.`)
    }
  }
  defaults.autoMode = mergeAutoMode({ local: settings.autoMode, shared: autoMode, home })
  if (Object.entries(defaults).every(([key, value]) => JSON.stringify(settings[key]) === JSON.stringify(value))) {
    return { target: claudeSettingsTarget, path, before, after: before, state: 'current' }
  }
  const newline = text.includes('\r\n') ? '\r\n' : '\n'
  const indent = text.match(/^([ \t]+)"/m)?.[1] ?? '  '
  const trailing = text.trim() && !/\r?\n$/.test(text) ? '' : newline
  const after = bom + JSON.stringify({ ...settings, ...defaults }, null, indent).replaceAll('\n', newline) + trailing
  return { target: claudeSettingsTarget, path, before, after, state: 'update' }
}

// An external fleet updater reads the target states after exactly two header lines.
const status = ({ home }) => {
  const { manifest, entries } = plan({ home })
  process.stdout.write(`applied: ${manifest.commit ?? 'never'}\nrepository: ${sourceCommit()}\n`)
  entries.push({ target: codexConfigTarget, state: codexConfig(home).state })
  entries.push({ target: claudeSettingsTarget, state: claudeSettings(home).state })
  for (const { target, state } of entries) process.stdout.write(`${state.padEnd(13)} ${target}\n`)
}

// Manifests from before the design-system plugin also hold a `designSystem` key, which a rewrite drops.
const writeManifest = ({ home, commit, files }) => {
  const path = hostConfigManifestPath(home)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, `${JSON.stringify({ commit, files }, null, 2)}\n`)
}

// Copies to the first free name of <path>.bak, <path>.bak.1, ... COPYFILE_EXCL never replaces an
// existing backup and never follows a symlink at the backup path, and the copy keeps the file's
// permissions, so a private file's backup stays private.
const backUp = (path) => {
  for (let index = 0; ; index += 1) {
    const backup = index === 0 ? `${path}.bak` : `${path}.bak.${index}`
    try {
      copyFileSync(path, backup, constants.COPYFILE_EXCL)
    } catch (error) {
      if (error.code === 'EEXIST') continue
      throw error
    }
    process.stdout.write(`backed up ${path} to ${backup}\n`)
    return
  }
}

const writeTarget = ({ home, target, kind, content, current }) => {
  const path = join(home, target)
  mkdirSync(dirname(path), { recursive: true })
  if (kind === 'file' || current.content === null || current.unmarked) {
    const block = `${blockStart}\n${content}${blockEnd}\n`
    writeFileSync(path, kind === 'file' ? content : block)
    return
  }
  const { before, after } = splitBlock({ text: read(path), path })
  writeFileSync(path, `${before}${blockStart}\n${content}${blockEnd}\n${after}`)
}

// Apply has retired the managed files in `folders` by now. A folder goes only when nothing but empty
// folders remains; anything else, such as a .bak backup, is the user's to keep. lstat does not follow a
// symlinked folder, and the recursive listing does not descend into a symlinked subfolder.
const removeEmptyDesignFolders = ({ home, folders }) => {
  for (const folder of folders) {
    const path = join(home, folder)
    if (!lstatSync(path, { throwIfNoEntry: false })?.isDirectory()) continue
    if (readdirSync(path, { recursive: true, withFileTypes: true }).every((entry) => entry.isDirectory())) {
      rmSync(path, { recursive: true })
      process.stdout.write(`removed ${folder}/\n`)
      continue
    }
    process.stdout.write(`kept ${path}: it still holds files filip-stack does not manage. Remove it when you no longer need them.\n`)
  }
}

const runFieldGuide = ({ home, args }) => {
  const result = spawnSync(process.execPath, [
    fieldGuideScript, ...args, '--repo-root', repoRoot, '--guide-root', join(home, '.field-guide'),
  ], { encoding: 'utf8' })
  if (result.status !== 0) fail(`field-guide ${args[0]} failed: ${result.stderr.trim()}`)
  return JSON.parse(result.stdout).result
}

// Import validates both files before it changes the guide.
const importSharedGuidance = ({ home }) => {
  const annotations = sharedAnnotationsPath(home)
  const result = runFieldGuide({
    home,
    args: ['import', '--input', sharedGuidancePath(home), ...(existsSync(annotations) ? ['--annotations', annotations] : [])],
  })
  process.stdout.write(`field-guide: created ${result.created.length}, promoted ${result.promoted.length}, `
    + `retired ${result.retired.length}, restored ${result.restored.length}\n`)
}

// Removes a target the sources no longer produce. A retired design-system file behind a symlink
// is the user's: apply leaves the link and its target alone and only stops tracking the path.
const retire = ({ home, target, state }) => {
  if (state === 'symlink') {
    process.stdout.write(`kept ${target}: it is or sits inside a symlink, so filip-stack leaves it in place and no longer tracks it\n`)
    return
  }
  rmSync(join(home, target), { force: true })
  process.stdout.write(`removed ${target}\n`)
}

// Stops apply before it changes anything when a target changed locally, unless --force backs each one up.
const refuseLocalEdits = ({ entries, force }) => {
  const edited = entries.filter(({ state }) => state === 'edited' || state === 'edited-remove')
  if (edited.length === 0 || force) return
  for (const entry of edited) printDiff(entry)
  fail(`${edited.length} target(s) changed locally. Rerun with --force to back up each one before apply overwrites or removes it. `
    + 'To keep a change to a file filip-stack still ships, move it into host-config/ first.')
}

const apply = ({ home, force }) => {
  const { manifest, entries } = plan({ home })
  refuseLocalEdits({ entries, force })
  const config = codexConfig(home)
  const settings = claudeSettings(home)
  const files = { ...manifest.files }
  // Record each change at once, so an interrupted apply still tracks exactly the files it manages.
  const saveProgress = () => writeManifest({ home, commit: manifest.commit, files })
  for (const entry of entries) {
    if (entry.state === 'current') {
      files[entry.target] = hash(entry.content)
      continue
    }
    if (entry.state.startsWith('edited')) backUp(join(home, entry.target))
    // Retired targets, which the sources no longer produce, have no content.
    if (entry.content === null) {
      retire({ home, ...entry })
      delete files[entry.target]
      saveProgress()
      continue
    }
    if (entry.current.unmarked) {
      process.stdout.write(`${entry.target} had no filip-stack block; restore any machine-local text from the backup below the block\n`)
    }
    writeTarget({ home, ...entry })
    files[entry.target] = hash(entry.content)
    saveProgress()
    process.stdout.write(`wrote ${entry.target}\n`)
  }
  writeMerged(config)
  writeMerged(settings)
  writeManifest({ home, commit: sourceCommit(), files })
  const retiredFolders = new Set(entries.filter(({ content }) => content === null).map(({ target }) => designFolderOf(target)).filter(Boolean))
  removeEmptyDesignFolders({ home, folders: retiredFolders })
  if (retiredFolders.size > 0) process.stdout.write(`${designPluginNotice}\n`)
  const path = sharedGuidancePath(home)
  if (existsSync(hubConfigPath(home))) {
    process.stdout.write(hubNotice(home))
  } else if (existsSync(path)) {
    runFieldGuide({ home, args: ['init'] })
    importSharedGuidance({ home })
  } else {
    process.stdout.write(`No shared Field Guide preferences were found; put them at ${path}\n`)
  }
}

// On a machine with the Field Guide nightly timer, copies the pulled scripts into its runner and
// rewrites its unit; the timer itself stays as it was. A machine without the timer gets nothing.
// The installed unit keeps the guide root it was installed with.
const refreshNightlyRunner = ({ home }) => {
  const dreamScript = join(repoRoot, 'plugins', 'field-guide', 'skills', 'field-guide', 'scripts', 'field-guide-dream.mjs')
  const result = spawnSync(process.execPath, [dreamScript, 'install', '--if-installed', '--no-enable'], { stdio: 'inherit', env: { ...process.env, HOME: home } })
  if (result.status !== 0) fail('refreshing the Field Guide nightly runner failed')
}

// Pulls the checkout, then runs apply and, when the dotfile exists, field-guide-sync in new processes,
// so the pulled script and sources apply.
// host-config ships from main, so update refuses to pull and apply another branch.
const update = ({ home, force }) => {
  const branch = spawnSync('git', ['-C', repoRoot, 'branch', '--show-current'], { encoding: 'utf8' }).stdout.trim()
  if (branch !== 'main') fail(`update runs only on main, but ${repoRoot} is on ${branch || 'a detached HEAD'}; switch to main or use apply`)
  const pull = spawnSync('git', ['-C', repoRoot, 'pull', '--ff-only'], { stdio: 'inherit' })
  if (pull.status !== 0) fail('git pull --ff-only failed; resolve the checkout and rerun')
  const applied = spawnSync(process.execPath, [scriptPath, 'apply', '--home', home, ...(force ? ['--force'] : [])], { stdio: 'inherit' })
  if (applied.status === 0) refreshNightlyRunner({ home })
  // Without a dotfile the machine has not opted in to syncing, so update creates none.
  if (applied.status !== 0 || !existsSync(sharedGuidancePath(home))) process.exit(applied.status ?? 1)
  const synced = spawnSync(process.execPath, [scriptPath, 'field-guide-sync', '--home', home], { stdio: 'inherit' })
  process.exit(synced.status ?? 1)
}

// Imports the synced dotfile first so the export keeps records from other machines.
const fieldGuideSync = ({ home }) => {
  if (existsSync(hubConfigPath(home))) {
    process.stdout.write(hubNotice(home))
    return
  }
  const path = sharedGuidancePath(home)
  runFieldGuide({ home, args: ['init'] })
  if (existsSync(path)) importSharedGuidance({ home })
  mkdirSync(dirname(path), { recursive: true })
  runFieldGuide({ home, args: ['export', '--output', path, '--annotations', sharedAnnotationsPath(home)] })
  process.stdout.write(`exported shared guidance to ${path} and ${sharedAnnotationsPath(home)}; add both to your dotfile manager\n`)
}

const { command, options } = parseArgs(process.argv.slice(2))
if (command === 'status') status(options)
if (command === 'apply') apply(options)
if (command === 'update') update(options)
if (command === 'field-guide-sync') fieldGuideSync(options)
