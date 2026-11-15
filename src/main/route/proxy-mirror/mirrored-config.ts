// The config a session takes in place of `{ mode: 'system' }`: the system's own rules and exceptions, copied. A name on the integration path is
// no exception here: it reaches the name front only through a composed script (`name-script.ts`), and a session set to a copy holds
// such a name (`../name-fence.ts`). Pure.

import type { SystemProxyConfig } from '../system-follow.js'
import { NO_NAMES } from './name-routing.js'
import { pacDataUrl, wrapPacScript } from './pac-wrapper.js'
import type { SystemSettings } from './settings-source.js'

/** What a session is set to for `settings`, or undefined when they are left to `{ mode: 'system' }`: no proxy, a script, detection, or anything that could not be read or carried. A script is `mirroredScriptConfig`'s, once it is fetched. */
export function mirroredConfig (settings: SystemSettings): SystemProxyConfig | undefined {
  if (settings.kind !== 'manual') return undefined
  return { mode: 'fixed_servers', proxyRules: settings.proxyRules, proxyBypassRules: settings.exceptions.join(';') }
}

/** What a session is set to for the system's proxy script, `text`: the script wrapped, so that it runs where it cannot reach what Orivon's own checks decide. */
export function mirroredScriptConfig (text: string): SystemProxyConfig {
  return { mode: 'pac_script', pacScript: pacDataUrl(wrapPacScript(text, NO_NAMES)) }
}
