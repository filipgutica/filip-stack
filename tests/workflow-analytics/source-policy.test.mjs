import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

const fieldGuide = new URL('../../plugins/field-guide/', import.meta.url)
const analytics = new URL('../../plugins/workflow-analytics/', import.meta.url)

test('both plugins ship identical reader, hub gate, and runner install files', () => {
  for (const name of ['dream-reader', 'dream-sessions', 'dream-text', 'dream-tool-calls', 'dream-tool-outcomes', 'hub-gate', 'runner-files', 'runner-install', 'serve-route', 'setup-errors']) {
    const original = readFileSync(new URL(`skills/field-guide/scripts/${name}.mjs`, fieldGuide))
    assert.ok(original.equals(readFileSync(new URL(`scripts/${name}.mjs`, analytics))), name)
  }
})

// Match shell commands and literal argument arrays. The scan catches direct calls.
const hostTranscriptPath = /archived_sessions|[.]claude[/\\]projects|[.]codex[/\\]sessions|(?:claudeRoot\(\)|CLAUDE_CONFIG_DIR|['"][.]claude['"])[^\n]*['"]projects['"]|(?:codexRoot\(\)|CODEX_HOME|['"][.]codex['"])[^\n]*['"]sessions['"]/iu
const githubApi = /\bgh[ \t]+api\b[^\n]*|['"]gh['"]\s*,\s*\[\s*['"]api['"][^\]]*/gu
const githubWriteFlag = /\b(?:POST|PUT|PATCH|DELETE)\b|--(?:raw-)?field\b|--input\b|(?:^|[\s'"])-(?:f|F)(?=[\s'"])/u

test('the public plugins have one transcript reader and no publishing code', () => {
  for (const [plugin, reader] of [
    [fieldGuide, 'skills/field-guide/scripts/dream-reader.mjs'],
    [analytics, 'scripts/dream-reader.mjs'],
  ]) {
    for (const path of readdirSync(plugin, { recursive: true })) {
      if (!/\.(?:mjs|cjs|js|sh)$/u.test(path) || path.startsWith('hub/ui/')) continue
      const file = new URL(path, plugin)
      const source = readFileSync(file, 'utf8')
      if (path !== reader) {
        assert.doesNotMatch(source, hostTranscriptPath, fileURLToPath(file))
      }
      assert.doesNotMatch(source, /\bgh\s+pr\s+create\b|\bgit\s+push\b|['"]gh['"]\s*,\s*\[\s*['"]pr['"]\s*,\s*['"]create['"]|['"]git['"]\s*,\s*\[\s*['"]push['"]/u, fileURLToPath(file))
      assert.doesNotMatch(source, /api\.github\.com|\bmutation\s*\{/u, fileURLToPath(file))
      for (const [command] of source.matchAll(githubApi)) {
        assert.doesNotMatch(command, githubWriteFlag, fileURLToPath(file))
      }
    }
  }
})

// A guide-root path is read in two places only: the import of the legacy files, and the export
// path setup records, which only the Field Guide lane reads.
const guideRootReads = [
  { pattern: /metrics\.jsonl|ledger\.jsonl|review-value\.json|['"]dream['"]|[.]field-guide\b/u, allowed: ['scripts/field-guide-import.mjs'] },
  { pattern: /analytics-export\.json/u, allowed: ['scripts/field-guide-wire.mjs'] },
  { pattern: /\bfieldGuideExportIn\(/u, allowed: ['scripts/field-guide-wire.mjs', 'scripts/workflow-analytics.mjs'] },
  { pattern: /\bfieldGuideBodies\(/u, allowed: ['scripts/field-guide-wire.mjs', 'scripts/field-guide-lane.mjs'] },
]

test('workflow-analytics reads a Field Guide root only through the import and the configured export', () => {
  for (const path of readdirSync(analytics, { recursive: true })) {
    if (!/\.(?:mjs|cjs|js|sh)$/u.test(path) || path.startsWith('hub/ui/')) continue
    const file = new URL(path, analytics)
    const source = readFileSync(file, 'utf8')
    for (const { pattern, allowed } of guideRootReads) {
      if (!allowed.includes(path)) assert.doesNotMatch(source, pattern, fileURLToPath(file))
    }
  }
})
