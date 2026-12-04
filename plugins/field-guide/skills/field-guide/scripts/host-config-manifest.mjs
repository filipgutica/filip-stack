// The host-config installer and the standalone nightly runner share the manifest location.
import { join } from 'node:path'

export const hostConfigManifestPath = (home) => join(home, '.agents', '.filip-stack-host-config.json')
