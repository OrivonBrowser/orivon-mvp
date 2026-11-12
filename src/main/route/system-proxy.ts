// The one question T20 asks: does a proxy apply to this computer's own connections, as the system says? While the whole browser
// is on the tunnel the default session is pointed at the tunnel's front, so asking it would always answer "a proxy", and every
// unrouted app's `orivon.net` would be refused. The answer comes from a session of its own that only ever follows the system.
// Main supplies it once; nothing asks before then, and a question asked then fails, which counts as a proxy.
//
// A name the verifier serves is never put to that session: it stays on `{ mode: 'system' }` and so hands the name to whatever script
// the system names, which can resolve it or send it anywhere. Those names are asked of a session that holds the copy of the
// system's settings, and refused without a question where no session does. A name under a namespace an installed resolver claims
// and the launch did not map is Chromium's own name until the next start: the copy knows only the suffixes the launch mapped, so
// no session may answer for it, and it is refused before either is asked.

import { GENERIC_PROXY_PROBE_URL } from '../../broker/policy/proxy-guard.js'
import { BUILTIN_ADDRESSES } from '../../protocols/builtin.js'
import { namesVerifierHost } from './verifier-name-guard.js'

type SystemProxyProbe = (url: string) => Promise<string>

let probe: SystemProxyProbe | undefined
let routedProbe: SystemProxyProbe | undefined

/** Called once at start by whoever owns the routes: `next` answers for ordinary hosts, and `routed` for the names the verifier serves. */
export function setSystemProxyProbe (next: SystemProxyProbe | undefined, routed?: SystemProxyProbe): void {
  probe = next
  routedProbe = routed
}

/** Whether `url` names a host under a namespace that is claimed and not mapped, in any spelling of the name. */
function namesPendingHost (url: string): boolean {
  try {
    return BUILTIN_ADDRESSES.pendingSuffixOf(new URL(url).hostname) !== undefined
  } catch {
    return false
  }
}

/** Chromium's answer for `url` on the system's proxy settings: `DIRECT`, or the proxy it names. A name the verifier serves is answered by the session that holds the copy of the settings, and rejects where that session would hand it to the system's script; a name that is claimed and not yet mapped rejects without a question. */
export async function systemProxyFor (url: string): Promise<string> {
  if (namesPendingHost(url)) throw new Error('the system proxy is not asked about a name Orivon is to serve')
  if (namesVerifierHost(url)) {
    if (routedProbe === undefined) throw new Error('the system proxy cannot be asked about this name yet')
    return await routedProbe(url)
  }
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
