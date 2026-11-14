// The one question T20 asks: does a proxy apply to this computer's own connections, as the system says? While the whole browser
// is on the tunnel the default session is pointed at the tunnel's front, so asking it would always answer "a proxy", and every
// unrouted app's `orivon.net` would be refused. The answer comes from a session of its own that only ever follows the system.
// Main supplies it once; nothing asks before then, and a question asked then fails, which counts as a proxy.
//
// A host on the integration path is never put to that session under its name: it stays on `{ mode: 'system' }` and so hands the name to
// whatever script the system names, which can resolve it or send it anywhere. The table of top-level domains says which hosts those
// are (`NAME_ROUTER`), including a domain whose row was revoked; the question is refused before any session is asked. A dial to an
// address the chain gave is asked about the address, which the script cannot resolve, and a name the chain released to the engine is
// asked by `systemProxyForEngineName`, whose name is Chromium's own.

import { isIntegrationHost } from '../../protocols/integration-path-host.js'

type SystemProxyProbe = (url: string) => Promise<string>

let probe: SystemProxyProbe | undefined

/** Called once at start by whoever owns the routes: `next` answers for ordinary hosts. */
export function setSystemProxyProbe (next: SystemProxyProbe | undefined): void {
  probe = next
}

/** Whether `url` names a host the table puts on the integration path, in any spelling of the name. A URL that does not parse names none, and the question for it is asked as before, which fails on it. */
function namesIntegrationHost (url: string): boolean {
  try {
    return isIntegrationHost(new URL(url).hostname)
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

/** The question T20 asks for a net call of an app: a name on the integration path is refused, as it is for every asker. */
export const systemProxyForApp = systemProxyFor
