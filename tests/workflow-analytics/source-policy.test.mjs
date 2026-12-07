import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

const fieldGuide = new URL('../../plugins/field-guide/', import.meta.url)
const analytics = new URL('../../plugins/workflow-analytics/', import.meta.url)

test('both plugins ship identical reader, hub gate, and runner install files', () => {
  for (const name of ['dream-reader', 'dream-sessions', 'dream-text', 'dream-tool-calls', 'hub-gate', 'runner-files', 'runner-install', 'serve-route']) {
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

test('only the Field Guide import reads Field Guide legacy files', () => {
  for (const path of readdirSync(analytics, { recursive: true })) {
    if (!/\.(?:mjs|cjs|js|sh)$/u.test(path) || path.startsWith('hub/ui/') || path === 'scripts/field-guide-import.mjs') continue
    const file = new URL(path, analytics)
    assert.doesNotMatch(readFileSync(file, 'utf8'), /metrics\.jsonl|ledger\.jsonl|review-value\.json|['"]dream['"]/u, fileURLToPath(file))
  }
})
