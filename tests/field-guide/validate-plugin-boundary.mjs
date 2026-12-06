#!/usr/bin/env node

import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFile, stat } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { loadAnalyticsUi } from '../../plugins/workflow-analytics/scripts/hub-ui.mjs'
import { loadHubUi } from '../../plugins/field-guide/skills/field-guide/scripts/hub-ui.mjs'
import { fieldGuidePluginRoot, fieldGuideSkillRoot, repositoryRoot } from './plugin-paths.mjs'

const exists = async (url) => stat(url).then(() => true, () => false)
const readJson = async (url) => JSON.parse(await readFile(url, 'utf8'))

assert.ok(await exists(fieldGuidePluginRoot), 'Field Guide must be a standalone plugin')
assert.ok(await exists(new URL('SKILL.md', fieldGuideSkillRoot)), 'Field Guide plugin must include its skill')
assert.ok(await exists(new URL('scripts/field-guide.mjs', fieldGuideSkillRoot)), 'Field Guide utility must move with the skill')
assert.ok(await exists(new URL('hooks/hooks.json', fieldGuidePluginRoot)), 'Field Guide must own its lifecycle hook')
assert.ok(await exists(new URL('scripts/run-node.sh', fieldGuidePluginRoot)), 'Field Guide must own its Node launcher')

const [codexManifest, claudeManifest, codexMarketplace, claudeMarketplace, skill, hook] = await Promise.all([
  readJson(new URL('.codex-plugin/plugin.json', fieldGuidePluginRoot)),
  readJson(new URL('.claude-plugin/plugin.json', fieldGuidePluginRoot)),
  readJson(new URL('.agents/plugins/marketplace.json', repositoryRoot)),
  readJson(new URL('.claude-plugin/marketplace.json', repositoryRoot)),
  readFile(new URL('SKILL.md', fieldGuideSkillRoot), 'utf8'),
  readFile(new URL('hooks/hooks.json', fieldGuidePluginRoot), 'utf8'),
])

for (const manifest of [codexManifest, claudeManifest]) {
  assert.equal(manifest.name, 'field-guide')
  assert.equal(manifest.skills, './skills')
}
assert.ok(!('hooks' in codexManifest), 'Codex discovers the default hook without an unsupported manifest field')

const expectedEntry = {
  name: 'field-guide',
  source: { source: 'local', path: './plugins/field-guide' },
  policy: { installation: 'AVAILABLE', authentication: 'ON_INSTALL' },
  category: 'Productivity',
}
assert.deepEqual(codexMarketplace.plugins.find(({ name }) => name === 'field-guide'), expectedEntry)
assert.deepEqual(
  claudeMarketplace.plugins.find(({ name }) => name === 'field-guide'),
  { name: 'field-guide', source: './plugins/field-guide' },
)

assert.match(skill, /\$field-guide:field-guide/u)
assert.doesNotMatch(skill, /\$workflow:field-guide/u)
assert.match(hook, /\$\{PLUGIN_ROOT:-\$\{CLAUDE_PLUGIN_ROOT\}\}/u)
assert.match(hook, /scripts\/run-node\.sh/u)
assert.match(hook, /hooks\/field-guide-lifecycle\.mjs/u)

assert.ok(!await exists(new URL('skills/field-guide/', new URL('../workflow/', fieldGuidePluginRoot))))
assert.ok(!await exists(new URL('hooks/', new URL('../workflow/', fieldGuidePluginRoot))))

// Every plugin installs by copying its directory, with no install step, so its scripts import only
// Node built-ins and their own files.
const pluginFiles = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', 'plugins'], {
  cwd: fileURLToPath(repositoryRoot), encoding: 'utf8',
}).split('\n').filter(Boolean)
const bundles = new Map([
  ['plugins/field-guide/hub/ui/', loadHubUi],
  ['plugins/workflow-analytics/hub/ui/', loadAnalyticsUi],
])
for (const [prefix, load] of bundles) {
  const files = pluginFiles.filter((path) => path.startsWith(prefix))
  if (!files.length) continue
  const ui = load()
  assert.ok(ui, 'shipped Hub UI must have a manifest')
  assert.deepEqual(files.map((name) => name.slice(prefix.length)).sort(), ['manifest.json', ...Object.keys(ui.manifest.files)].sort())
}
for (const path of pluginFiles) {
  assert.ok(!path.split('/').includes('node_modules'), `${path}: plugins ship no node_modules`)
  assert.ok(!path.endsWith('/package.json'), `${path}: plugins ship no package.json`)
}
// Static imports and re-exports, side-effect imports, and dynamic imports with a literal specifier.
const specifier = /(?:^(?:import|export|\})[^'"\n]*\bfrom\s*|^import\s*|\bimport\(\s*)['"]([^'"]+)['"]/gmu
for (const path of pluginFiles.filter((each) => ![...bundles.keys()].some((prefix) => each.startsWith(prefix)) && /\.(?:mjs|cjs|js)$/u.test(each))) {
  const source = await readFile(new URL(path, repositoryRoot), 'utf8')
  for (const [, name] of source.matchAll(specifier)) {
    assert.match(name, /^(?:node:|\.\.?\/)/u, `${path} imports ${name}; plugins may import only node: built-ins and relative files`)
    if (name.startsWith('.')) {
      const root = new URL(path.split('/').slice(0, 2).join('/') + '/', repositoryRoot)
      assert.ok(new URL(name, new URL(path, repositoryRoot)).href.startsWith(root.href), `${path} imports outside its plugin: ${name}`)
    }
  }
}

console.log('Standalone Field Guide plugin boundary passed.')
