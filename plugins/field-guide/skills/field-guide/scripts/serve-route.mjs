// The Tailscale Serve route check that both hubs' setup share. It reads `tailscale serve status`
// and never changes it. Both plugins ship this file byte for byte.
import { spawnSync } from 'node:child_process'

const shellWord = (value) => (/^[\w@%+=:,./-]+$/u.test(value) ? value : `'${value.replaceAll("'", "'\\''")}'`)
export const httpsPort = (config) => config.host.split(':')[1] ?? '443'

const readServeStatus = () => {
  const answer = spawnSync('tailscale', ['serve', 'status', '--json'], { encoding: 'utf8' })
  try {
    const status = answer.status === 0 ? JSON.parse(answer.stdout.trim() || '{}') : null
    return status !== null && typeof status === 'object' ? status : null
  } catch {
    return null
  }
}

// The answer to "what uses this port": the HTTPS flags of its TCP entries and its Web handlers.
const portUse = ({ configs, port }) => {
  const tcp = configs.map((entry) => entry?.TCP?.[port]).filter(Boolean)
  // A Web key names the host or DNS name and the port; any name on this port counts.
  const webs = configs.flatMap((entry) => Object.entries(entry?.Web ?? {}).filter(([key]) => key.endsWith(`:${port}`)))
  return { tcp, webs, handlers: webs.flatMap(([, web]) => Object.entries(web?.Handlers ?? {})) }
}

// The background config's use of the port: this hub's route only when the port is HTTPS-only with
// one name and `/` as its sole handler, proxied to this hub's socket.
const backgroundRoute = ({ config, port, use: { tcp, webs, handlers } }) => {
  const httpsOnly = tcp.length === 1 && Object.keys(tcp[0]).length === 1 && tcp[0].HTTPS === true
  const [path, handler] = handlers[0] ?? []
  const ours = webs.length === 1 && handlers.length === 1 && path === '/' && Object.keys(handler ?? {}).length === 1 && handler.Proxy === `unix:${config.socket}`
  if (!httpsOnly || !ours) return 'taken'
  // Serve forwards the name a request used, and the gate accepts only the configured host.
  return webs[0][0] === `${config.host.split(':')[0]}:${port}` ? 'ready' : 'other-name'
}

/**
 * The state of the hub's port in `tailscale serve status --json`, across the node's own config,
 * each foreground session, and each service: `funnel` when Funnel is on anywhere, `missing` when
 * nothing uses the port, `ready` when the node's background config routes it to this hub under the
 * configured name, `other-name` under another name, and `taken` for anything else on the port.
 * `unknown` when it cannot be read.
 */
export const routeState = (config) => {
  const status = readServeStatus()
  if (status === null) return 'unknown'
  const sessions = [...Object.values(status.Foreground ?? {}), ...Object.values(status.Services ?? {})]
  if ([status, ...sessions].some((entry) => Object.values(entry?.AllowFunnel ?? {}).includes(true))) return 'funnel'
  const port = httpsPort(config)
  const use = portUse({ configs: [status], port })
  const other = portUse({ configs: sessions, port })
  if (!use.tcp.length && !use.webs.length && !other.tcp.length && !other.webs.length) return 'missing'
  // Only the node's background config can be this hub's route; a foreground session or a service
  // on the port is someone else's, and the background `off` command would not retire it.
  if (other.tcp.length || other.webs.length) return 'taken'
  return backgroundRoute({ config, port, use })
}

export const requireRoute = (config) => {
  const port = httpsPort(config)
  const state = routeState(config)
  if (state === 'unknown') throw new Error('could not read the Tailscale Serve status; check that Tailscale runs on this host, then rerun setup')
  if (state === 'funnel') throw new Error('Tailscale Funnel is on. Turn it off on the hub host, then rerun setup')
  if (state === 'taken') throw new Error(`port ${port} already serves another target; give this hub its own port in the config host`)
  if (state === 'other-name') throw new Error(`port ${port} serves this hub under another name; set the config host to the name the route uses`)
  return state === 'ready' ? { route: 'ready' } : { route: 'missing', command: `sudo tailscale serve --bg --https=${port} ${shellWord(`unix:${config.socket}`)}` }
}
