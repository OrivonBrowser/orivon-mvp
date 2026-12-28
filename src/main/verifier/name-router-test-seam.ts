// Test builds only: holds the name router's first table back for a time a suite names, and makes requests for a host from the moment the router would have been
// fed until it is, so that a suite can see what a request made in that window does. Gated on the same compiled-in flag as ../dev/dev-grant.ts, so an ordinary build
// carries none of it (scripts/guards/dev-grant-absent.mjs looks for the names below in the output). Tied to Electron through the requests it makes.

import { net, session } from 'electron'
import { hostForker } from '../diagnostics/host-fork.js'
import { QUIET_HOST_LINES_PER_MINUTE } from '../diagnostics/host-output.js'

declare const __ORIVON_DEV_GRANT_ENABLED__: boolean | undefined
const SEAM_ENABLED = typeof __ORIVON_DEV_GRANT_ENABLED__ !== 'undefined' && __ORIVON_DEV_GRANT_ENABLED__ === true

/** One request the probe made: how it was made, and what it came to once it ended. */
export interface ProbeRequest {
  readonly via: string
  readonly sentAt: number
  settledAt: number | undefined
  outcome: string | undefined
}

export interface NameRouterProbe {
  /** When the router was given its first table, undefined until then. */
  fedAt: number | undefined
  readonly requests: ProbeRequest[]
}

declare global {
  var __orivonDevNameRouterProbe: NameRouterProbe | undefined
}

/** How often the probe asks again while the router waits. */
const PROBE_EVERY_MS = 400

/** How long the first table is held back: none in an ordinary build. */
export function nameRouterFeedDelayMs (): number {
  if (!SEAM_ENABLED) return 0
  const asked = Number(process.env['ORIVON_TEST_NAME_ROUTER_FEED_DELAY_MS'])
  return Number.isFinite(asked) && asked > 0 ? asked : 0
}

/** Starts the probe a suite asked for: requests to `https://<host>/` by the default session, by `net.fetch` and by a utility process (no session), until `fed` is called. */
export function startNameRouterProbe (): void {
  const host = SEAM_ENABLED ? process.env['ORIVON_TEST_NAME_ROUTER_PROBE_HOST'] : undefined
  if (host === undefined || host === '') return
  const probe: NameRouterProbe = { fedAt: undefined, requests: [] }
  globalThis.__orivonDevNameRouterProbe = probe
  const childScript = process.env['ORIVON_TEST_NAME_ROUTER_PROBE_CHILD']
  const child = childScript === undefined || childScript === '' ? undefined : hostForker({ module: childScript, serviceName: 'Orivon name router probe', prefix: '[name-router-probe]', linesPerMinute: QUIET_HOST_LINES_PER_MINUTE })()
  const pending: ProbeRequest[] = []
  child?.on('message', (message: { readonly outcome?: string }) => {
    const request = pending.shift()
    if (request !== undefined) { request.settledAt = Date.now(); request.outcome = String(message.outcome) }
  })
  const make = (via: string, send: () => Promise<{ readonly status: number }>): void => {
    const request: ProbeRequest = { via, sentAt: Date.now(), settledAt: undefined, outcome: undefined }
    probe.requests.push(request)
    send().then((response) => { request.outcome = `status ${String(response.status)}` }, (error: unknown) => { request.outcome = `error ${error instanceof Error ? error.message : String(error)}` }).finally(() => { request.settledAt = Date.now() })
  }
  const url = `https://${host}/`
  const once = (): void => {
    make('default session', async () => await session.defaultSession.fetch(url))
    make('net.fetch', async () => await net.fetch(url))
    if (child !== undefined) {
      const request: ProbeRequest = { via: 'utility process', sentAt: Date.now(), settledAt: undefined, outcome: undefined }
      probe.requests.push(request)
      pending.push(request)
      child.postMessage({ url })
    }
  }
  once()
  const timer = setInterval(() => { if (probe.fedAt === undefined) once(); else clearInterval(timer) }, PROBE_EVERY_MS)
  timer.unref()
}

/** The router has its first table: the probe stops asking, and says when. */
export function noteNameRouterFed (): void {
  const probe = SEAM_ENABLED ? globalThis.__orivonDevNameRouterProbe : undefined
  if (probe !== undefined && probe.fedAt === undefined) probe.fedAt = Date.now()
}
