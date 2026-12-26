// An offchain lookup (EIP-3668) a call needs, asked of the gateway its contract names. The page asks it with its own `fetch`, which the broker holds to the patterns of the
// declaration, and whose names the browser's own resolver resolves. The declaration also reaches a server on this computer, so this fence holds a lookup to a host that could be on the
// internet: https on port 443, no redirect, a size and a time cap, and no cookie. The contract checks whatever comes back inside a proven call, so this guards where the
// request goes, not what it returns.
import type { Hex } from 'viem'
import { EgressRefused } from '../../../protocols/gateways/allowlisted-fetch.js'
import type { WebFetch } from '../../../protocols/gateways/allowlisted-fetch.js'
import type { CcipRequest, CcipRequestParameters } from '../../../protocols/resolution/eth-call.js'
import { isInternetHost } from '../../../protocols/servers/server-address.js'

export interface CcipLimits {
  readonly maxResponseBytes: number
  readonly timeoutMs: number
}

export const CCIP_LIMITS: CcipLimits = { maxResponseBytes: 1024 * 1024, timeoutMs: 10_000 }
/** How many gateways one lookup names that are tried. */
export const MAX_URLS = 8

const HEX = /^0x(?:[0-9a-fA-F]{2})*$/

/** Why `url` is no address a lookup may go to, or undefined when it is one. */
function refusalOf (url: string): string | undefined {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return 'the gateway address is not an address'
  }
  if (parsed.protocol !== 'https:') return 'an offchain lookup goes only to an https address'
  if (parsed.port !== '' && parsed.port !== '443') return 'an offchain lookup goes only to port 443'
  if (!isInternetHost(parsed.hostname)) return 'an offchain lookup goes only to a server on the internet'
  return undefined
}

async function readCapped (response: Response, limit: number): Promise<string> {
  if (response.body === null) return ''
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > limit) {
      await reader.cancel()
      throw new Error('the gateway answered with more than a lookup may hold')
    }
    chunks.push(value)
  }
  const whole = new Uint8Array(size)
  let at = 0
  for (const chunk of chunks) {
    whole.set(chunk, at)
    at += chunk.byteLength
  }
  return new TextDecoder().decode(whole)
}

async function requestOne (template: string, parameters: CcipRequestParameters, fetch: WebFetch, limits: CcipLimits, cancelled: AbortSignal | undefined): Promise<Hex> {
  const url = template.replace('{sender}', parameters.sender.toLowerCase()).replace('{data}', parameters.data)
  const post = !template.includes('{data}')
  const timeout = AbortSignal.timeout(limits.timeoutMs)
  const signal = cancelled === undefined ? timeout : AbortSignal.any([timeout, cancelled])
  const refusal = refusalOf(url)
  if (refusal !== undefined) throw new EgressRefused(refusal)
  const init: RequestInit = post
    ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ data: parameters.data, sender: parameters.sender }), signal }
    : { method: 'GET', signal }
  // `manual` sends the data nowhere but to the address named. A page's fetch answers a redirect with no status and no location, so none can be followed within its origin.
  const response = await fetch(url, { ...init, redirect: 'manual', credentials: 'omit' })
  if (response.type === 'opaqueredirect' || (response.status >= 300 && response.status < 400)) {
    await response.body?.cancel()
    throw new EgressRefused(`${new URL(url).host} redirected, and a lookup follows no redirect`)
  }
  if (!response.ok) {
    await response.body?.cancel()
    throw new Error(`${new URL(url).host} answered ${String(response.status)}`)
  }
  const text = await readCapped(response, limits.maxResponseBytes)
  const result: unknown = (response.headers.get('content-type') ?? '').startsWith('application/json') ? (JSON.parse(text) as { data?: unknown }).data : text
  if (typeof result !== 'string' || !HEX.test(result)) throw new Error(`${new URL(url).host} answered with something that is not hex`)
  return result as Hex
}

/** The request a call follows an offchain lookup with: the gateways its contract names in turn, until one answers. Every lookup the fence refused is a refusal of the call, not a gateway being down. */
export function createCcipRequest (fetch: WebFetch, limits: CcipLimits = CCIP_LIMITS): CcipRequest {
  return async (parameters, signal) => {
    const errors: string[] = []
    let refusals = 0
    for (const template of parameters.urls.slice(0, MAX_URLS)) {
      signal.throwIfAborted()
      try {
        return await requestOne(template, parameters, fetch, limits, signal)
      } catch (error) {
        if (error instanceof EgressRefused) refusals++
        errors.push(error instanceof Error ? error.message : String(error))
      }
    }
    const message = `no offchain gateway answered: ${errors.join('; ') || 'no URL given'}`
    throw errors.length > 0 && refusals === errors.length ? new EgressRefused(message) : new Error(message)
  }
}
