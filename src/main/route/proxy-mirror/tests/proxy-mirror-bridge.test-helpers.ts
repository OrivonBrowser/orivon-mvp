// The mirror started over fakes, for the tests of what it does where the bridge listens: the settings, Chromium's answers and the bridge's port are the test's.
// Not *.test.ts, so vitest does not collect it as a suite.

import type { SystemProxyConfig } from '../../system-follow.js'
import { createProxyMirror } from '../proxy-mirror.js'
import type { ProxyMirror } from '../proxy-mirror.js'
import type { SettingsSourceName, SystemSettings } from '../settings-source.js'
import { normalised, routing } from './name-script.test-helpers.js'
import { runPac } from './pac-vm.test-helpers.js'

export const PROXY = 'PROXY proxy.test:3128'
export const BRIDGE_PORT = 41_000
/** A manual setting a composed script answers as Chromium does for the proxy `PROXY` names: set up with `answer: PROXY`, it is carried by the composed script. */
export const MANUAL: SystemSettings = { kind: 'manual', proxyRules: 'http=proxy.test:3128;https=proxy.test:3128', exceptions: [] }

export interface World {
  settings: SystemSettings
  /** What Chromium's own session answers for every address. */
  answer: string
  /** The check session answers every address with a proxy no setting names, so that no copy agrees with Chromium. */
  checkDiffers: boolean
  bridgePort: number | undefined
  fetched: boolean
  applied: SystemProxyConfig[]
}

function sourceOf (config: SystemProxyConfig): string {
  return Buffer.from((config.pacScript ?? '').split(',')[1] ?? '', 'base64').toString('latin1')
}

export function setup (settings: SystemSettings, options: { source?: SettingsSourceName, environment?: Record<string, string>, bridgePort?: number | undefined, answer?: string, developerHosts?: readonly string[] } = {}): { mirror: ProxyMirror, world: World, lines: string[] } {
  const world: World = { settings, answer: options.answer ?? 'DIRECT', checkDiffers: false, bridgePort: 'bridgePort' in options ? options.bridgePort : BRIDGE_PORT, fetched: true, applied: [] }
  const lines: string[] = []
  let checking: SystemProxyConfig | undefined
  const mirror = createProxyMirror({
    source: options.source ?? 'gnome',
    environment: options.environment ?? {},
    read: async () => world.settings,
    fetchScript: async () => {
      if (!world.fetched) throw new Error('no script')
      return 'function FindProxyForURL() { return "DIRECT" }'
    },
    systemAnswer: async () => world.answer,
    check: {
      set: async (config) => { checking = config },
      answer: async (url) => {
        if (world.checkDiffers) return 'PROXY nobody.test:1'
        return checking?.mode === 'pac_script' ? normalised(runPac(sourceOf(checking)).answer(url)) : world.answer
      }
    },
    apply: async () => { world.applied.push(mirror.config()); return true },
    routing: () => routing(),
    bridgePort: () => world.bridgePort,
    developerHosts: () => options.developerHosts ?? [],
    log: (line) => { lines.push(line) }
  })
  return { mirror, world, lines }
}

export const BRIDGE = { mode: 'fixed_servers' as const, proxyRules: `http://127.0.0.1:${String(BRIDGE_PORT)}`, proxyBypassRules: '<-loopback>' }

