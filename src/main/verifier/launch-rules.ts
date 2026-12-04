// What the verifier fixes before Electron is ready, because Chromium reads it once at launch: `--host-resolver-rules`, which carries the
// developer-mode names, every `.localhost` name, the engine's own refusal of the names under each domain found for a proxy when the browser starts, and a test run's
// hermetic rules. No namespace is decided here: which top-level domains the verifier serves is the name router's table, read at each request, so a resolver installed
// while the browser runs works at once (`../route/` composes each session's setting from it).

import { join } from 'node:path'
import type { App } from 'electron'
import { devEthNames } from '../dev/eth-resolver.js'
import { FOUND_DOMAINS_FILE, FoundDomainsStore } from '../route/tunnel-domains-store.js'
import { answerNamesHere } from './resolver-rules.js'

/** The domains the profile's record holds, read by the record's own store before anything else has started; none when the profile cannot be told or the file cannot be read, which the store has said. */
function foundAtLaunch (app: Pick<App, 'getPath'>): string[] {
  try {
    return new FoundDomainsStore(join(app.getPath('userData'), FOUND_DOMAINS_FILE)).read().map((entry) => entry.domain)
  } catch (error) {
    console.error('[verifier] the domains found for a proxy could not be read at launch:', error)
    return []
  }
}

/** Sets the resolver rules and the developer names' secure origins. Called once, before ready. */
export function setLaunchRules (app: Pick<App, 'commandLine' | 'getPath'>): void {
  const dev = devEthNames()
  answerNamesHere(app.commandLine, { devClauses: dev.rules, found: foundAtLaunch(app) })
  if (dev.secureOrigins !== '') app.commandLine.appendSwitch('unsafely-treat-insecure-origin-as-secure', dev.secureOrigins)
}
