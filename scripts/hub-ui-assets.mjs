import { execFileSync } from 'node:child_process'
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { hashAsset, loadHubUi, mediaTypeFor } from '../plugins/field-guide/skills/field-guide/scripts/hub-ui.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const app = 'apps/field-guide-hub-ui'
const shipped = 'plugins/field-guide/hub/ui'
const maxBytes = 1_500_000
const git = (args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' })
const sourceTree = () => git(['rev-parse', `HEAD:${app}`]).trim()

const verifyArtifact = (directory) => {
  const ui = loadHubUi(directory)
  if (!ui) throw new Error('Hub UI artifact has no manifest.json')
  const size = Buffer.byteLength(ui.manifestText) + ui.shell.length
    + [...ui.assets.values()].reduce((total, asset) => total + asset.bytes.length, 0)
  if (size > maxBytes) throw new Error(`Hub UI artifact is ${size} bytes, above the ${maxBytes} byte limit`)
  return { ...ui, size }
}

const manifest = () => {
  const directory = join(root, app, 'dist')
  const { dataVersion } = JSON.parse(readFileSync(join(root, app, 'app-data.json'), 'utf8'))
  const names = ['index.html', ...readdirSync(join(directory, 'assets')).sort().map((name) => `assets/${name}`)]
  const files = Object.fromEntries(names.map((name) => {
    const contentType = mediaTypeFor(name)
    if (!contentType) throw new Error(`Unexpected build output: ${name}`)
    return [name, { sha256: hashAsset(readFileSync(join(directory, name))), contentType }]
  }))
  writeFileSync(join(directory, 'manifest.json'), `${JSON.stringify({ dataVersion, sourceTree: sourceTree(), files }, null, 2)}\n`)
  console.log(`Verified ${verifyArtifact(directory).size} bytes of Hub UI build output.`)
}

const prepare = () => {
  const artifact = process.env.HUB_UI_ARTIFACT
  if (!artifact) throw new Error('HUB_UI_ARTIFACT must point to the validated Hub UI build')
  const ui = verifyArtifact(artifact)
  if (ui.manifest.sourceTree !== sourceTree()) throw new Error('Hub UI artifact sourceTree does not match this checkout')
  const destination = join(root, shipped)
  if (loadHubUi(destination)?.manifest.sourceTree === ui.manifest.sourceTree) {
    console.log('Hub UI sourceTree unchanged. Kept the released bytes.')
    return
  }
  rmSync(destination, { recursive: true, force: true })
  const files = new Map([['index.html', ui.shell], ['manifest.json', ui.manifestText]])
  for (const [name, asset] of ui.assets) files.set(name, asset.bytes)
  for (const [name, bytes] of files) {
    const path = join(destination, name)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, bytes)
  }
  console.log(`Copied ${ui.size} validated Hub UI bytes into the release.`)
}

const guard = (base) => {
  if (!base) throw new Error('Hub UI PR guard needs the base commit')
  const changed = git(['diff', '--name-only', base, 'HEAD', '--', shipped]).trim()
  if (changed) throw new Error(`Only release commits may edit Hub UI assets:\n${changed}`)
}

const [command, base] = process.argv.slice(2)
switch (command) {
  case 'manifest': manifest(); break
  case 'prepare': prepare(); break
  case 'guard': guard(base); break
  default: throw new Error('Use hub-ui-assets.mjs manifest, prepare or guard <base>')
}
