// Which of the given URLs have no proxy in front of them right now --
// the one condition a direct route of the verifier host (a CCIP-Read request
// or a record's file, `host-proxy.ts`) requires before it dials the address
// it checked, bypassing whatever proxy the system might otherwise apply. Pure with respect to
// Electron: `resolveProxy` is injected, so this stays testable under plain
// vitest the same way this directory's other `<name>.ts` files are
// (verifier-subsystem.ts is the one file here that imports `electron`).

import { withTimeout } from '../../protocols/resolution/timing.js'

/** How long one URL's proxy check may take before it counts as
 * "proxied" -- fails closed, the same direction a check that errors takes:
 * a system that cannot even answer "is there a proxy" is not one a direct
 * route should treat as proxy-free. */
const PROXY_CHECK_TIMEOUT_MS = 2_000

/**
 * Every URL in `gateways` whose exact answer from `resolveProxy` is
 * `'DIRECT'` -- Chromium's own wording for "no proxy applies to this URL",
 * which `session.resolveProxy`/`app.resolveProxy` return verbatim. A PAC
 * script can answer differently per URL, so each is checked on its
 * own rather than once for the whole list. A timeout or a thrown error
 * counts as proxied: this only ever GATES a route that dials directly,
 * so failing closed here costs nothing but a request that goes through
 * `net.fetch` by name instead.
 */
export async function unproxiedGateways (gateways: readonly string[], resolveProxy: (url: string) => Promise<string>): Promise<string[]> {
  const checked = await Promise.all(gateways.map(async (gateway) => {
    try {
      return (await withTimeout(resolveProxy(gateway), PROXY_CHECK_TIMEOUT_MS, 'the proxy check')).trim() === 'DIRECT'
    } catch {
      return false
    }
  }))
  return gateways.filter((_gateway, index) => checked[index] === true)
}

/** Whether a proxy answer (`PROXY 127.0.0.1:1234`, possibly a list) names the tunnel's front at `port` and nothing else as the way out. */
export function answersFront (answer: string, port: number): boolean {
  const choices = answer.split(';').map((choice) => choice.trim()).filter((choice) => choice !== '')
  return choices.length > 0 && choices.every((choice) => choice === `PROXY 127.0.0.1:${String(port)}` || choice === `HTTP 127.0.0.1:${String(port)}`)
}
