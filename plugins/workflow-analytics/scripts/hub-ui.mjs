// The hub serves only startup-verified bytes from its release artifact.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { extname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
const fail = (message) => { throw new Error(message) }
const assertObject = ({ value, label }) => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) fail(`${label} must be an object`)
}
const assertClosedFields = ({ value, fields, label }) => {
  if (Object.keys(value).some((field) => !fields.includes(field))) fail(`${label} contains an unknown field`)
}

const installedUi = fileURLToPath(new URL('../hub/ui/', import.meta.url))
const placeholder = '<!-- hub-page-data -->'
const extensions = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.woff2', 'font/woff2'],
])

/** The manifest may list the shell and the build's flat assets directory. */
export const mediaTypeFor = (name) => {
  if (name === 'index.html') return extensions.get('.html')
  const suffix = extname(name)
  if (suffix === '.html' || !/^assets\/[a-z0-9_-]+\.[a-z0-9]+$/iu.test(name)) return undefined
  return extensions.get(suffix)
}

export const hashAsset = (bytes) => createHash('sha256').update(bytes).digest('hex')

const verifiedFile = ({ directory, name, entry }) => {
  assertObject({ value: entry, label: name })
  assertClosedFields({ value: entry, fields: ['sha256', 'contentType'], label: name })
  const contentType = mediaTypeFor(name)
  if (!contentType || contentType !== entry.contentType) fail(`invalid hub UI asset name or media type: ${name}`)
  const bytes = readFileSync(join(directory, name))
  if (hashAsset(bytes) !== entry.sha256) fail(`hub UI SHA-256 mismatch: ${name}`)
  return { bytes, contentType, etag: `"${entry.sha256}"` }
}

/** Returns an in-memory manifest and its verified files, or null in a checkout without a build. */
export const loadAnalyticsUi = (directory = installedUi) => {
  let text
  try {
    text = readFileSync(join(directory, 'manifest.json'), 'utf8')
  } catch (error) {
    if (error.code === 'ENOENT') return null
    throw error
  }
  const manifest = JSON.parse(text)
  assertObject({ value: manifest, label: 'hub UI manifest' })
  assertClosedFields({ value: manifest, fields: ['dataVersion', 'sourceTree', 'files'], label: 'hub UI manifest' })
  if (!Number.isSafeInteger(manifest.dataVersion) || manifest.dataVersion < 1) fail('invalid hub UI dataVersion')
  if (typeof manifest.sourceTree !== 'string' || !/^[0-9a-f]{40}$/u.test(manifest.sourceTree)) fail('invalid hub UI sourceTree')
  assertObject({ value: manifest.files, label: 'hub UI manifest files' })
  const files = new Map(Object.entries(manifest.files).map(([name, entry]) => [name, verifiedFile({ directory, name, entry })]))
  const shell = files.get('index.html')?.bytes
  if (shell?.toString('utf8').split(placeholder).length !== 2) fail('hub UI shell must contain one hub-page-data placeholder')
  files.delete('index.html')
  return { manifest, manifestText: text, shell, assets: files }
}

const jsonEscapes = { '<': '\\u003c', '>': '\\u003e', '&': '\\u0026', '\u2028': '\\u2028', '\u2029': '\\u2029' }

/** Inserts one inert JSON block. Use a replacement function so literal dollar signs survive. */
export const renderAnalyticsPage = ({ shell, data }) => {
  const json = JSON.stringify(data).replace(/[<>&\u2028\u2029]/gu, (character) => jsonEscapes[character])
  return shell.toString('utf8').replace(placeholder, () => `<script type="application/json" id="hub-page-data">${json}</script>`)
}
