// The words about a test of a tunnel, for the Settings page and the tunnel menu alike: what the answer main sent means, and how it is
// said. Pure.
import type { TunnelTestReply } from '../../../main/permissions/tunnel-views.js'

/** The person's own address, or an installed tunnel, named. */
export type ProxyTestResult =
  | { readonly ok: true, readonly authentication: 'none' | 'password' }
  | { readonly ok: false, readonly reason: 'no-proxy' | 'unreachable' | 'silent' | 'not-socks5' | 'refused' }
  | TunnelTestReply

const REASONS = ['no-proxy', 'unreachable', 'silent', 'not-socks5', 'refused'] as const

/** An answer that is not one of main's is read as "nothing answered", never as a proxy that works. */
export function resultOf (reply: unknown): ProxyTestResult {
  if (typeof reply === 'object' && reply !== null) {
    const { ok, authentication, reason, ms, detail, tunnel } = reply as { ok?: unknown, authentication?: unknown, reason?: unknown, ms?: unknown, detail?: unknown, tunnel?: unknown }
    if (typeof tunnel === 'string' && tunnel !== '') {
      return ok === true && typeof ms === 'number' && Number.isFinite(ms) && ms >= 0 ? { tunnel, ok: true, ms } : { tunnel, ok: false, detail: typeof detail === 'string' ? detail : '' }
    }
    if (ok === true && (authentication === 'none' || authentication === 'password')) return { ok: true, authentication }
    const known = REASONS.find((candidate) => candidate === reason)
    if (ok === false && known !== undefined) return { ok: false, reason: known }
  }
  return { ok: false, reason: 'unreachable' }
}

/** The result in words for the person, about the tunnel rather than the protocol. */
export function proxyTestWords (result: ProxyTestResult): string {
  if ('tunnel' in result) {
    if (result.ok) return `${result.tunnel} carried a connection in ${String(Math.max(1, Math.round(result.ms / 1000)))} s.`
    return result.detail === '' ? `${result.tunnel} did not carry a connection.` : `${result.tunnel} did not carry a connection: ${result.detail}`
  }
  if (result.ok) return result.authentication === 'password' ? 'The tunnel answered. Orivon signs in to it for you, with a different name for each site.' : 'The tunnel answered.'
  switch (result.reason) {
    case 'no-proxy': return 'Enter an address first.'
    case 'unreachable': return 'Nothing answered at that address.'
    case 'silent': return 'It did not answer in time.'
    case 'not-socks5': return 'Something answered, but it is not a SOCKS5 server.'
    case 'refused': return 'The tunnel answered, but it takes neither of the ways Orivon signs in.'
  }
}
