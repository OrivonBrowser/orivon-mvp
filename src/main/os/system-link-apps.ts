// The program the operating system hands the links of a scheme to, read before a protocol integration takes those links into the
// browser. Nothing here loads Electron beyond its type: the caller hands over how the system is asked.
//
// Test builds only: ORIVON_TEST_SYSTEM_LINK_APPS=tg=Telegram Desktop,otpauth=Authenticator stands the system's table in with those
// pairs (a name of ? stands in a system that cannot say), and with none given stands in no program at all, so an end-to-end run never
// depends on which programs the machine has installed. Gated on the compiled-in flag the developer grant uses (../dev/dev-grant.ts):
// scripts/guards/dev-grant-absent.mjs looks for the variable's name in an ordinary build.
import type { App } from 'electron'
import type { SystemApp } from '../integrations/scheme-holder.js'
import { linuxLinkApp, realLinuxLinkHost } from './linux-link-handler.js'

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

/**
 * Undefined outside a test build, where SEAM_ENABLED is a literal `false` and this whole branch is dead code. A test build with no pairs given
 * has none, so the machine's own table, or a missing xdg-mime, never decides whether a run is asked a question.
 */
export function testSystemLinkApps (env: NodeJS.ProcessEnv = process.env): ReadonlyMap<string, string> | undefined {
  if (!SEAM_ENABLED) return undefined
  return parseSystemLinkApps(env['ORIVON_TEST_SYSTEM_LINK_APPS'])
}

export interface SystemLinkAppsHost {
  /** The system's own answer for a scheme: the program's name, or an empty string when nothing handles it. Rejects when the system cannot say. */
  readonly nameFor: (scheme: string) => Promise<string> | string
  /** The browser's own name, so a scheme the browser is registered for is not read as another program's. Read when a scheme is asked about. */
  readonly ownName: () => string
  /** A test build's pairs, which replace the system's answer. */
  readonly test?: ReadonlyMap<string, string> | undefined
}

/** The name a test build gives a scheme to stand in a system that cannot say. */
const CANNOT_SAY = '?'

/** Whether `name` is the browser itself, as the system spells it (a `.desktop` suffix on Linux, another case). */
const isOwnName = (name: string, own: string): boolean => own !== '' && name.toLowerCase().includes(own.toLowerCase())

/**
 * Reads the program the system hands the links of a scheme to; a system that names nothing, or names the browser itself, is nobody. A system
 * that cannot say rejects, and the caller (`readSystemApps`) counts the scheme as held.
 */
export function systemLinkApps (host: SystemLinkAppsHost): SystemApp {
  return async (scheme) => {
    if (host.test !== undefined) {
      const name = host.test.get(scheme)
      if (name === CANNOT_SAY) throw new Error('the test system cannot say')
      return name
    }
    const name = (await host.nameFor(scheme)).trim()
    return name === '' || isOwnName(name, host.ownName()) ? undefined : name
  }
}

/**
 * The reader over the running app: the system's table, or a test build's pairs. Linux asks `xdg-mime` apart from the main thread
 * (`linux-link-handler.ts`); Windows and macOS ask the registry or Launch Services through Electron, which answer at once from a table
 * the system keeps and throw when they cannot.
 */
export const systemLinkAppsOf = (app: Pick<App, 'getApplicationNameForProtocol' | 'getName'>): SystemApp =>
  systemLinkApps({
    nameFor: async (scheme) => process.platform === 'linux' ? await linuxLinkApp(realLinuxLinkHost(), scheme, app.getName()) : app.getApplicationNameForProtocol(`${scheme}://`),
    ownName: () => app.getName(),
    test: testSystemLinkApps()
  })
