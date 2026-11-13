// The program the operating system hands the links of a scheme to, read before a protocol integration takes those links into the
// browser. Nothing here loads Electron: the caller hands over how the system is asked.
//
// Test builds only: ORIVON_TEST_SYSTEM_LINK_APPS=tg=Telegram Desktop,otpauth=Authenticator stands the system's table in with those
// pairs, so an end-to-end run never depends on which programs the machine has installed. Gated on the compiled-in flag the developer
// grant uses (../dev/dev-grant.ts): scripts/check-dev-grant-absent.mjs looks for the variable's name in an ordinary build.
import type { App } from 'electron'
import type { SystemApp } from '../integrations/scheme-holder.js'

declare const __ORIVON_DEV_GRANT_ENABLED__: boolean | undefined
const SEAM_ENABLED = typeof __ORIVON_DEV_GRANT_ENABLED__ !== 'undefined' && __ORIVON_DEV_GRANT_ENABLED__ === true

/** `scheme=Name` pairs separated by commas; a pair that is not one, or names no scheme or no program, is left out. */
export function parseSystemLinkApps (raw: string | undefined): ReadonlyMap<string, string> {
  const apps = new Map<string, string>()
  for (const pair of (raw ?? '').split(',')) {
    const at = pair.indexOf('=')
    const scheme = pair.slice(0, at).trim().toLowerCase()
    const name = pair.slice(at + 1).trim()
    if (at > 0 && scheme !== '' && name !== '') apps.set(scheme, name)
  }
  return apps
}

/** Undefined outside a test build, where SEAM_ENABLED is a literal `false` and this whole branch is dead code. */
export function testSystemLinkApps (env: NodeJS.ProcessEnv = process.env): ReadonlyMap<string, string> | undefined {
  if (!SEAM_ENABLED) return undefined
  const raw = env['ORIVON_TEST_SYSTEM_LINK_APPS']
  return raw === undefined ? undefined : parseSystemLinkApps(raw)
}

export interface SystemLinkAppsHost {
  /** The system's own answer for a URL (`app.getApplicationNameForProtocol`): a name, or an empty string when nothing handles it. */
  readonly nameFor: (url: string) => string
  /** The browser's own name, so a scheme the browser is registered for is not read as another program's. Read when a scheme is asked about. */
  readonly ownName: () => string
  /** A test build's pairs, which replace the system's answer. */
  readonly test?: ReadonlyMap<string, string> | undefined
}

/** Whether `name` is the browser itself, as the system spells it (a `.desktop` suffix on Linux, another case). */
const isOwnName = (name: string, own: string): boolean => own !== '' && name.toLowerCase().includes(own.toLowerCase())

/** Reads the program the system hands the links of a scheme to; a system that cannot say, or names the browser itself, is nobody. */
export function systemLinkApps (host: SystemLinkAppsHost): SystemApp {
  return (scheme) => {
    if (host.test !== undefined) return host.test.get(scheme)
    const name = host.nameFor(`${scheme}://`).trim()
    return name === '' || isOwnName(name, host.ownName()) ? undefined : name
  }
}

/** The reader over the running app: the system's table, or a test build's pairs. */
export const systemLinkAppsOf = (app: Pick<App, 'getApplicationNameForProtocol' | 'getName'>): SystemApp =>
  systemLinkApps({ nameFor: (url) => app.getApplicationNameForProtocol(url), ownName: () => app.getName(), test: testSystemLinkApps() })
