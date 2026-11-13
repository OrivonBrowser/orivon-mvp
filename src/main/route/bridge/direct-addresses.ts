// Which of the addresses this computer's resolver gave a host a bridge may dial, when the computer's setting sends the host outside any
// proxy. Chromium, connecting itself, would reach whatever the name resolves to; the bridge connects from main for a page that cannot see
// what it reaches, so a name on the internet that resolves to this computer or its network (a rebinding) must not be dialled. A host
// the computer itself treats as local is the exception, since Chromium would reach it: a single label, an address literal, a name Chromium
// sends to no proxy whatever the setting says (`localhost`, `*.localhost`) or a name the system sends direct while it sends an ordinary
// host to a proxy (an exception of its own list or script). Pure over the question it is handed.

import { isIP } from 'node:net'
import type { FrontTarget } from '../front.js'
import { dialledAddresses } from '../front-addresses.js'
import { parseProxyAnswer } from '../name-relay/proxy-answer.js'
import type { DirectAddresses } from '../name-relay/relay-opener.js'
import { BASE_CANARIES } from '../proxy-mirror/canaries.js'

export interface DirectAddressesDeps {
  /** Which proxy the system names for a URL (`systemProxyFor`). */
  readonly systemAnswer: (url: string) => Promise<string>
}

/** A host with no dot but a root one: `intranet`, `localhost`, `printer.`. An address literal has dots or colons, so it is never one. */
function isSingleLabel (host: string): boolean {
  const bare = host.replace(/\.$/, '')
  return bare !== '' && !bare.includes('.') && !bare.includes(':')
}

/** The ordinary site of `BASE_CANARIES` that is of the scheme `url` is, whose answer shows whether the system sends ordinary hosts to a proxy. */
function canaryFor (url: string): string {
  const scheme = new URL(url).protocol
  return BASE_CANARIES.find((canary) => canary.startsWith(scheme)) ?? BASE_CANARIES[0] as string
}

/**
 * Whether the system's setting makes `target` an exception: the system sends it direct (the caller knows that) and sends an ordinary host of the
 * same scheme to a proxy. Where it sends ordinary hosts direct too, nothing marks this one as local, and where it cannot be asked the answer is no.
 */
async function isExcepted (target: FrontTarget, systemAnswer: DirectAddressesDeps['systemAnswer']): Promise<boolean> {
  try {
    return parseProxyAnswer(await systemAnswer(canaryFor(target.url))).kind === 'proxies'
  } catch {
    return false
  }
}

/**
 * Whether Chromium sends a request for `url` to no proxy whatever the setting says: `localhost`, `*.localhost`, and the loopback and link-local
 * addresses. The bridge's `<-loopback>` takes that rule from the sessions so that it sees these requests, which it must then carry as Chromium would.
 */
export function bypassesProxies (url: string): boolean {
  let host: string
  try {
    host = new URL(url).hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase()
  } catch {
    return false
  }
  if (host === 'localhost' || host.endsWith('.localhost')) return true
  if (isIP(host) === 4) return host.startsWith('127.') || host.startsWith('169.254.')
  return isIP(host) === 6 && (host === '::1' || /^fe[89ab]/.test(host))
}

export function createDirectAddresses (deps: DirectAddressesDeps): DirectAddresses {
  return async (target, found) => {
    const dialled = dialledAddresses(found)
    if (dialled.length === found.length) return found
    // An address literal names no host to look up, so there is nothing for a rebinding to change: the page asked for that very address. What Chromium sends to no proxy it
    // resolves and reaches itself, so `localhost`, `*.localhost` and the loopback and link-local literals are this computer's own whatever the setting says.
    if (bypassesProxies(target.url) || isSingleLabel(target.host) || isIP(target.host.replace(/^\[|\]$/g, '')) !== 0 || await isExcepted(target, deps.systemAnswer)) return found
    return dialled
  }
}
