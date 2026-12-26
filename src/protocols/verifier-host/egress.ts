// Every request the verifier host makes leaves through one of these. A fixed
// endpoint list gets `allowlisted`; a URL chosen by a name's resolver
// contract gets `guardedCcipRequest`. Anything else throws.

import type { Hex } from 'viem'
import { redirectRefusal } from '../../loader/electron/fetch.js'
import { readCapped } from '../gateways/gateways.js'
import { EgressRefused } from '../gateways/allowlisted-fetch.js'
import type { WebFetch } from '../gateways/allowlisted-fetch.js'
import type { CcipRequestParameters } from '../resolution/eth-call.js'
import { checkUrl } from './url-fence.js'
import type { DirectFetch } from './direct-fetch.js'

export { EgressRefused, allowlisted } from '../gateways/allowlisted-fetch.js'
export { isInternetHost } from '../servers/server-address.js'
export type { WebFetch } from '../gateways/allowlisted-fetch.js'

export interface CcipDeps {
  /** Every address the host resolves to, from the same resolver the request will use. Never asked when the name is resolved at the far end of the tunnel (`farEnd`). */
  readonly resolveHost: (host: string) => Promise<readonly string[]>
  /**
   * Dials the address this module already checked, TLS still verified
   * against the real hostname -- never a second, unpinned resolution, which
   * a rebinding resolver could answer with a private address after
   * `resolveHost` above saw only public ones (`direct-fetch.ts`). Configured
   * with `allowPost` (CCIP-Read's non-`{data}` form) and `allowRedirect`
   * (this module follows a redirect itself, per hop, rather than direct-fetch's
   * ordinary gateway rule of refusing one outright). Used only when `direct`
   * is true: a configured proxy must keep doing the resolving (T20), so
   * pinning an address would silently go around it.
   */
  readonly directFetch: DirectFetch
  /** The ordinary path, over Electron's `net`, resolving `url`'s hostname a
   * second time at connect time -- exactly the rebind window `directFetch`
   * above exists to close, accepted here only because a proxy is the one
   * thing that must not be gone around to close it. Used only when `direct`
   * is false. */
  readonly fetch: WebFetch
  /** Whether no proxy applies to this session, checked once when the host
   * started (`main/verifier/verifier-subsystem.ts`'s `ccipDirectFor`): a
   * snapshot, not re-checked per request or per URL. */
  readonly direct: boolean
  /** The request goes through the tunnel (the host's `config.front`), whose far end resolves the name: no name is resolved on this computer. */
  readonly farEnd?: boolean
  /** `FenceHost.frontCarries`: an internet name on the integration path is then asked for by name, through `fetch`. */
  readonly frontCarries?: () => boolean
}

export interface CcipLimits {
  readonly maxResponseBytes: number
  readonly timeoutMs: number
}

export const DEFAULT_CCIP_LIMITS: CcipLimits = { maxResponseBytes: 1024 * 1024, timeoutMs: 10_000 }

const MAX_URLS = 8
const HEX = /^0x(?:[0-9a-fA-F]{2})*$/

const CCIP_FENCE = { scheme: 'https', ports: ['443'] } as const

async function requestOne (template: string, parameters: CcipRequestParameters, deps: CcipDeps, limits: CcipLimits, cancelled: AbortSignal | undefined): Promise<Hex> {
  const first = template.replace('{sender}', parameters.sender.toLowerCase()).replace('{data}', parameters.data)
  const post = !template.includes('{data}')
  const timeout = AbortSignal.timeout(limits.timeoutMs)
  const signal = cancelled === undefined ? timeout : AbortSignal.any([timeout, cancelled])
  let url = first
  for (let hops = 0; ; hops++) {
    const check = await checkUrl(url, deps, CCIP_FENCE)
    if (!check.ok) throw new EgressRefused(check.refusal)
    const init: RequestInit = post
      ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ data: parameters.data, sender: parameters.sender }), signal }
      : { method: 'GET', signal }
    // The URL and address checks above run either way; only the transport
    // differs: a pinned dial also asks about its own server before it goes round a proxy (`proxy-asker.ts`).
    const response = deps.direct && check.byFront !== true
      ? await deps.directFetch(url, init, check.addresses)
      : await deps.fetch(url, { ...init, redirect: 'manual', credentials: 'omit' })
    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel()
      const location = response.headers.get('location')
      const next = location === null ? null : new URL(location, url).toString()
      const hopRefusal = next === null ? 'a redirect with no location' : redirectRefusal(first, next, hops)
      if (hopRefusal !== null || next === null) throw new EgressRefused(hopRefusal ?? 'a redirect with no location')
      url = next
      continue
    }
    if (!response.ok) {
      await response.body?.cancel()
      throw new Error(`${new URL(url).host} answered ${String(response.status)}`)
    }
    const bytes = await readCapped(response, limits.maxResponseBytes)
    const text = new TextDecoder().decode(bytes)
    const result: unknown = (response.headers.get('content-type') ?? '').startsWith('application/json') ? (JSON.parse(text) as { data?: unknown }).data : text
    if (typeof result !== 'string' || !HEX.test(result)) throw new Error(`${new URL(url).host} answered with something that is not hex`)
    return result as Hex
  }
}

/**
 * viem's CCIP-Read request, fenced: https only, port 443 only, every
 * address the host resolves to public unicast, a redirect only within the
 * same origin, and a size and time cap. With no proxy configured
 * (`deps.direct`), the request dials the address this module already
 * checked; with one configured, it goes through it by hostname instead,
 * the proxy's own resolution accepted rather than pinning around it (T20).
 * The resolver contract checks whatever comes back inside a proven call, so
 * this guards where the request goes, not what it returns.
 */
export async function guardedCcipRequest (parameters: CcipRequestParameters, deps: CcipDeps, limits: CcipLimits = DEFAULT_CCIP_LIMITS, signal?: AbortSignal): Promise<Hex> {
  const errors: string[] = []
  let refusals = 0
  for (const template of parameters.urls.slice(0, MAX_URLS)) {
    signal?.throwIfAborted()
    try {
      return await requestOne(template, parameters, deps, limits, signal)
    } catch (error) {
      if (error instanceof EgressRefused) refusals++
      errors.push(error instanceof Error ? error.message : String(error))
    }
  }
  // Every lookup refused by the fence is a refusal of the call, not a gateway being down: nothing a retry changes.
  const message = `no offchain gateway answered: ${errors.join('; ') || 'no URL given'}`
  throw errors.length > 0 && refusals === errors.length ? new EgressRefused(message) : new Error(message)
}
