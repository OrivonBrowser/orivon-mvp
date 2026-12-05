// The one question T20 asks: does a proxy apply to this computer's own connections, as the system says? While the whole browser
// is on the tunnel the default session is pointed at the tunnel's front, so asking it would always answer "a proxy", and every
// unrouted app's `orivon.net` would be refused. The answer comes from a session of its own that only ever follows the system.
// Main supplies it once; nothing asks before then, and a question asked then fails, which counts as a proxy.
//
// A host on the integration path is never put to that session under its name: it stays on `{ mode: 'system' }` and so hands the name to
// whatever script the system names, which can resolve it or send it anywhere. The table of top-level domains says which hosts those
// are (`NAME_ROUTER`), including a domain whose row was revoked; the question is refused before any session is asked. A dial to an
// address the chain gave is asked about the address, which the script cannot resolve, and a name the chain released to the engine is
// asked by `systemProxyForEngineName`, whose name is Chromium's own. An app's own call is asked about a placeholder address in place of
// such a name, or of a name under a domain found for a proxy, so that it cannot tell which top-level domains the person's integrations take, or a proxy resolves, from a name nobody has.

import { isIntegrationHost } from '../../protocols/integration-path-host.js'
import { isFoundName } from './found-names.js'
import { urlAboutAddress } from './front-addresses.js'

type SystemProxyProbe = (url: string) => Promise<string>

let probe: SystemProxyProbe | undefined

/** The last answer to "does a proxy of the system's own apply?" for an ordinary host (`systemProxyAppliesNow`). */
interface Snapshot { readonly applies: boolean, readonly at: number }
const UNKNOWN: Snapshot = { applies: true, at: Number.NEGATIVE_INFINITY }
/** An ordinary host stands for this computer's own connections. */
const SNAPSHOT_URL = 'https://example.com/'
/** As long as the broker keeps its own answer for one URL (`broker/transport/proxy-probe.ts`). */
const SNAPSHOT_TTL_MS = 5_000
let snapshot: Snapshot = UNKNOWN
let asking = false

/** Called once at start by whoever owns the routes: `next` answers for ordinary hosts. */
export function setSystemProxyProbe (next: SystemProxyProbe | undefined): void {
  probe = next
  snapshot = UNKNOWN
}

/** Whether `url` names a host the table puts on the integration path, in any spelling of the name. A URL that does not parse names none, and the question for it is asked as before, which fails on it. */
function namesIntegrationHost (url: string): boolean {
  try {
    return isIntegrationHost(new URL(url).hostname)
  } catch {
    return false
  }
}

/** Whether `url` names a host under a found domain, switched on or off, in any spelling of the name. A URL that does not parse names none. */
function namesFoundHost (url: string): boolean {
  try {
    return isFoundName(new URL(url).hostname)
  } catch {
    return false
  }
}

/** Chromium's answer for `url` on the system's proxy settings: `DIRECT`, or the proxy it names. A host on the integration path rejects without a question. */
export async function systemProxyFor (url: string): Promise<string> {
  if (namesIntegrationHost(url)) throw new Error('the system proxy is not asked about a name on the integration path')
  if (probe === undefined) throw new Error('the system proxy cannot be asked yet')
  return await probe(url)
}

/**
 * The same question for a name the chain released to the engine: the person's order sent it to Chromium's own networking, which hands the name to
 * the computer's setting and its DNS, so the session that only follows the system is asked about the name itself.
 */
export async function systemProxyForEngineName (url: string): Promise<string> {
  if (probe === undefined) throw new Error('the system proxy cannot be asked yet')
  return await probe(url)
}

/** An address of TEST-NET-1, which no table puts on the integration path and which no script of the system can resolve to a name. */
const PLACEHOLDER_ADDRESS = '192.0.2.1'

/**
 * The question T20 asks for a net call of an app, and for the loader's third-party reach. A name on the integration path, and a name under a found domain (which only its
 * carrier looks up, and an app asked about here is on no route), is asked about `PLACEHOLDER_ADDRESS`, so the answer is the one a name nobody has gets: an app holding every host would otherwise read
 * the refusal of the first and the miss of the second, and learn which top-level domains the person's integrations take or which a proxy was found to resolve. The name never
 * reaches a script of the system, which could resolve it, and the call itself ends as a name that does not resolve (`chromium-resolver.ts`, `reach.ts`). A host-specific script may
 * answer the placeholder otherwise than it would the name.
 */
export async function systemProxyForApp (url: string): Promise<string> {
  return await systemProxyFor(namesIntegrationHost(url) || namesFoundHost(url) ? urlAboutAddress(url, PLACEHOLDER_ADDRESS) : url)
}

/**
 * Whether a proxy of the system's own applies to this computer's connections, as of the last answer, for a reader that cannot wait: the route a network node's host
 * leaves by is read on every connect (`RouteHub.hostKindOf`). It is the question T20 asks, so it fails closed as that one does: before the first answer, and when the
 * question fails, a proxy applies. An answer older than `SNAPSHOT_TTL_MS` is asked again in the background while the old one is read.
 */
export function systemProxyAppliesNow (now: () => number = Date.now): boolean {
  if (!asking && now() - snapshot.at >= SNAPSHOT_TTL_MS) {
    asking = true
    const ask = async (): Promise<boolean> => {
      try {
        return (await systemProxyFor(SNAPSHOT_URL)).trim() !== 'DIRECT'
      } catch {
        return true
      }
    }
    void ask().then((applies) => { snapshot = { applies, at: now() } }).finally(() => { asking = false })
  }
  return snapshot.applies
}
