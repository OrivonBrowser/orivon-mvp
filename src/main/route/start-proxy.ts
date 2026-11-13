// The proxy the start itself names (`--proxy-server`, `--proxy-pac-url`, `--proxy-auto-detect`, `--no-proxy-server`), as the
// config a session that follows the computer takes in its place. Chromium lets these outrank the computer's setting and a
// session set to `{ mode: 'system' }` does not, so a session that is set at all must be set to what the start said. Pure over
// the command line it is handed, with one memory of what it read before the launch added a switch of its own: no `electron` value.

import type { SystemProxyConfig } from './system-follow.js'

/** What this reads of `app.commandLine`. */
export interface StartSwitches {
  readonly hasSwitch: (name: string) => boolean
  readonly getSwitchValue: (name: string) => string
}

/**
 * The config the start's own proxy switches make, or undefined when it names none (the computer's setting then applies, as
 * Chromium applies it). The order is the one Electron applies them in: no proxy, a script, detection, servers. A list of
 * servers or a script address that is empty is no proxy, as Chromium reads it. The script is applied as `setProxy` applies
 * one, which fails a request the script cannot answer instead of sending it direct.
 */
export function startProxyConfig (commandLine: StartSwitches): SystemProxyConfig | undefined {
  if (commandLine.hasSwitch('no-proxy-server')) return { mode: 'direct' }
  if (commandLine.hasSwitch('proxy-pac-url')) {
    const pacScript = commandLine.getSwitchValue('proxy-pac-url')
    return pacScript === '' ? { mode: 'direct' } : { mode: 'pac_script', pacScript }
  }
  if (commandLine.hasSwitch('proxy-auto-detect')) return { mode: 'auto_detect' }
  if (commandLine.hasSwitch('proxy-server')) {
    const proxyRules = commandLine.getSwitchValue('proxy-server')
    if (proxyRules === '') return { mode: 'direct' }
    const proxyBypassRules = commandLine.getSwitchValue('proxy-bypass-list')
    return proxyBypassRules === '' ? { mode: 'fixed_servers', proxyRules } : { mode: 'fixed_servers', proxyRules, proxyBypassRules }
  }
  return undefined
}

let named: SystemProxyConfig | undefined

/** Reads the proxy the start names, before the launch adds a proxy switch of its own (the dead end's, `launch-dead-end.ts`), which would read as the start's. Before ready, once. */
export function rememberStartProxy (commandLine: StartSwitches): void {
  named = startProxyConfig(commandLine)
}

/** The proxy the start named, as `rememberStartProxy` read it; undefined when it named none. */
export function startedWithProxy (): SystemProxyConfig | undefined {
  return named
}

/** Forgets it. Testing only. */
export function forgetStartProxy (): void {
  named = undefined
}
