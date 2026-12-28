// Test builds only: ORIVON_TEST_DEFAULT_BROWSER=can-set|default|declined stands a recording host in for the
// operating system, so an e2e can prove what the browser asked of it without ever changing the machine's default.
// Gated on the compiled-in flag the developer grant uses (../dev/dev-grant.ts), so an ordinary build carries none
// of it: scripts/guards/dev-grant-absent.mjs looks for the globals below in the output.
import type { DefaultBrowserHost } from './default-browser.js'

declare const __ORIVON_DEV_GRANT_ENABLED__: boolean | undefined
const SEAM_ENABLED = typeof __ORIVON_DEV_GRANT_ENABLED__ !== 'undefined' && __ORIVON_DEV_GRANT_ENABLED__ === true

/** `can-set`: not the default, and registering works. `default`: already is. `declined`: registering is asked for and not taken. */
export type SeamMode = 'can-set' | 'default' | 'declined'

export interface Recording {
  readonly isDefault: string[]
  readonly setDefault: string[]
  opened: number
  registered: boolean
}

declare global {
  // `var`: TypeScript requires it for a `declare global` augmentation.
  var __orivonDevDefaultBrowser: Recording | undefined
  var __orivonDevDefaultBrowserAskNow: (() => Promise<unknown>) | undefined
}

export function parseSeamMode (raw: string | undefined): SeamMode | undefined {
  return raw === 'can-set' || raw === 'default' || raw === 'declined' ? raw : undefined
}

/** A host of an installed package that records every call and keeps its own answer. It reports the platform it runs
 * on, so the code that branches on the system (Windows only opens its settings, macOS leaves the choice to the person)
 * takes the path a real run takes. The two web protocols share one answer; any other scheme keeps its own, so a press
 * for one scheme never reads as taken for another. */
export function recordingHost (mode: SeamMode, platform: NodeJS.Platform = process.platform): DefaultBrowserHost & { readonly recording: Recording } {
  const recording: Recording = { isDefault: [], setDefault: [], opened: 0, registered: mode === 'default' }
  const taken = new Set<string>()
  const isWeb = (protocol: string): boolean => protocol === 'http' || protocol === 'https'
  return {
    platform,
    launcher: 'installed',
    recording,
    isDefault: async (protocol) => {
      recording.isDefault.push(protocol)
      return isWeb(protocol) ? recording.registered : mode === 'default' || taken.has(protocol)
    },
    setDefault: (protocol) => {
      recording.setDefault.push(protocol)
      if (mode !== 'declined') {
        if (isWeb(protocol)) recording.registered = true
        else taken.add(protocol)
      }
      return mode !== 'declined'
    },
    openSettings: async () => { recording.opened += 1 }
  }
}

/** True in a test build only: there a run from source never names its desktop entry, or an end-to-end run from a
 * checkout whose entry is installed could change the machine's default browser. */
export const isTestBuild = (): boolean => SEAM_ENABLED

/** Undefined outside a test build, where SEAM_ENABLED is a literal `false` and this whole branch is dead code. */
export function testDefaultBrowserHost (env: NodeJS.ProcessEnv = process.env): DefaultBrowserHost | undefined {
  if (!SEAM_ENABLED) return undefined
  const mode = parseSeamMode(env['ORIVON_TEST_DEFAULT_BROWSER'])
  if (mode === undefined) return undefined
  const host = recordingHost(mode, process.platform)
  globalThis.__orivonDevDefaultBrowser = host.recording
  return host
}

/** Lets a test run the weekly check now, instead of waiting for its timer. */
export function exposeAskNow (check: () => Promise<unknown>): void {
  if (SEAM_ENABLED) globalThis.__orivonDevDefaultBrowserAskNow = check
}
