// The one question T20 asks: does a proxy apply to this computer's own connections, as the system says? While the whole browser
// is on the tunnel the default session is pointed at the tunnel's front, so asking it would always answer "a proxy", and every
// unrouted app's `orivon.net` would be refused. The answer comes from a session of its own that only ever follows the system.
// Main supplies it once; nothing asks before then, and a question asked then fails, which counts as a proxy.
//
// A host on the integration path is never put to that session under its name: it stays on `{ mode: 'system' }` and so hands the name to
// whatever script the system names, which can resolve it or send it anywhere. The table of top-level domains says which hosts those
// are (`NAME_ROUTER`), including a domain whose row was revoked and one the launch never mapped; the question is refused before any
// session is asked. A dial to an address the chain gave is asked about the address, which the script cannot resolve, and a name the
// chain released to the engine is asked by `systemProxyForEngineName`, whose name is Chromium's own.
// A name the verifier serves that the table leaves to the engine is asked of a session that holds the copy of the system's settings, and
// refused without a question where no session does. A name under a namespace an installed resolver claims and the launch did not map is
// Chromium's own name until the next start: the copy knows only the suffixes the launch mapped, so no session may answer for it, and it
// is refused before either is asked.

import { GENERIC_PROXY_PROBE_URL } from '../../broker/policy/proxy-guard.js'
import { BUILTIN_ADDRESSES } from '../../protocols/builtin.js'
import { isIntegrationHost } from '../../protocols/integration-path-host.js'
import { namesVerifierHost } from './verifier-name-guard.js'

type SystemProxyProbe = (url: string) => Promise<string>

let probe: SystemProxyProbe | undefined
let routedProbe: SystemProxyProbe | undefined

/** Called once at start by whoever owns the routes: `next` answers for ordinary hosts, and `routed` for the names the verifier serves. */
export function setSystemProxyProbe (next: SystemProxyProbe | undefined, routed?: SystemProxyProbe): void {
  probe = next
  routedProbe = routed
}

/** Whether `url` names a host the verifier serves or is to serve (mapped or claimed), in any spelling of the name. */
function namesClaimedUrl (url: string): boolean {
  try {
    return BUILTIN_ADDRESSES.namesClaimedHost(new URL(url).hostname)
  } catch {
    return true
  }
}

/** Whether `url` names a host under a namespace that is claimed and not mapped, in any spelling of the name. */
function namesPendingHost (url: string): boolean {
  try {
    return BUILTIN_ADDRESSES.pendingSuffixOf(new URL(url).hostname) !== undefined
  } catch {
    return false
  }
}

/** Whether `url` names a host the table puts on the integration path, in any spelling of the name. A URL that does not parse names none, and the question for it is asked as before, which fails on it. */
function namesIntegrationHost (url: string): boolean {
  try {
    return isIntegrationHost(new URL(url).hostname)
  } catch {
    return false
  }
}

/** Chromium's answer for `url` on the system's proxy settings: `DIRECT`, or the proxy it names. A host on the integration path rejects without a question; a name the verifier serves that the table leaves to the engine is answered by the session that holds the copy of the settings, and rejects where that session would hand it to the system's script; a name that is claimed and not yet mapped rejects without a question. */
export async function systemProxyFor (url: string): Promise<string> {
  if (namesIntegrationHost(url)) throw new Error('the system proxy is not asked about a name on the integration path')
  if (namesPendingHost(url)) throw new Error('the system proxy is not asked about a name Orivon is to serve')
  if (namesVerifierHost(url)) {
    if (routedProbe === undefined) throw new Error('the system proxy cannot be asked about this name yet')
    return await routedProbe(url)
  }
  if (probe === undefined) throw new Error('the system proxy cannot be asked yet')
  return await probe(url)
}

/**
 * The same question for a name the chain released to the engine: the person's order sent it to Chromium's own networking, which hands the name to
 * the computer's setting and its DNS, so the session that only follows the system is asked about the name itself. A name the launch maps or a resolver
 * claims is not asked about: Chromium cannot look it up in this run, so no answer would be one for the engine.
 */
export async function systemProxyForEngineName (url: string): Promise<string> {
  if (namesClaimedUrl(url)) throw new Error('the system proxy is not asked about a name Orivon is to serve')
  if (probe === undefined) throw new Error('the system proxy cannot be asked yet')
  return await probe(url)
}

/**
 * The question T20 asks for a net call of an app. A name that is claimed and not yet mapped is asked about as any public name is
 * (`GENERIC_PROXY_PROBE_URL`: the name goes to no session), so a system proxy still refuses the call, and without one the call
 * goes on to Chromium's resolver, which refuses it as it does a name that does not exist. An app whose grant covers every public
 * name then cannot tell, from the refusal, that the person has a namespace installed and not yet mapped. Askers that are not an
 * app's call (the name relay, the local nodes) keep `systemProxyFor`, which refuses such a name.
 */
export async function systemProxyForApp (url: string): Promise<string> {
  return await systemProxyFor(namesPendingHost(url) ? GENERIC_PROXY_PROBE_URL : url)
}
