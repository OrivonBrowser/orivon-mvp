// What the verifier fixes before Electron is ready, because Chromium reads it once at launch: `--host-resolver-rules`, which carries the
// developer-mode names, every `.localhost` name, the engine's own safety rule for onion names and a test run's hermetic rules. No namespace is
// decided here: which top-level domains the verifier serves is the name router's table, read at each request, so a resolver installed
// while the browser runs works at once (`../route/` composes each session's setting from it).

import type { App } from 'electron'
import { devEthNames } from '../dev/eth-resolver.js'
import { answerNamesHere } from './resolver-rules.js'

/** Sets the resolver rules and the developer names' secure origins. Called once, before ready. */
export function setLaunchRules (app: Pick<App, 'commandLine'>): void {
  const dev = devEthNames()
  answerNamesHere(app.commandLine, { devClauses: dev.rules })
  if (dev.secureOrigins !== '') app.commandLine.appendSwitch('unsafely-treat-insecure-origin-as-secure', dev.secureOrigins)
}
