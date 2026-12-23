// The mirror built over a model of the two sessions' answers and a list of the reads to come, for the specs that drive it on a fake clock.

import type { SystemProxyConfig } from '../../system-follow.js'
import { createProxyMirror } from '../proxy-mirror.js'
import type { ProxyMirror, ProxyMirrorDeps } from '../proxy-mirror.js'
import type { SystemSettings } from '../settings-source.js'

export const MANUAL: Extract<SystemSettings, { kind: 'manual' }> = { kind: 'manual', proxyRules: 'http=proxy.test:3128;https=proxy.test:3128', exceptions: ['localhost', '*.corp.test'] }
export const MOVED: Extract<SystemSettings, { kind: 'manual' }> = { kind: 'manual', proxyRules: 'http=proxy.test:3129;https=proxy.test:3129', exceptions: ['localhost', '*.corp.test'] }
export const EDITED: Extract<SystemSettings, { kind: 'manual' }> = { ...MANUAL, exceptions: ['localhost', '*.corp.test', '*.lan'] }
/** Past the longest a question to a session may take (5 seconds). */
export const PAST_A_CALL_MS = 6_000

/** Chromium's answer for `url` under rules like `http=h:p;https=h:p` and bypass rules like `*.suffix`: what the two sessions are modelled to say. */
export function answer (rules: string, bypass: readonly string[], url: string): string {
  const { protocol, hostname } = new URL(url)
  const skipped = bypass.some((rule) => rule === hostname || (rule.startsWith('*.') && hostname.endsWith(rule.slice(1))))
  if (skipped) return 'DIRECT'
  const scheme = protocol.slice(0, -1)
  const server = rules.split(';').find((rule) => rule.startsWith(`${scheme}=`))?.slice(scheme.length + 1)
  return server === undefined ? 'DIRECT' : `PROXY ${server}`
}

export interface World {
  settings: SystemSettings
  /** What the settings window currently holds; Chromium's own answer follows it at once, a read follows `settings`. */
  truth: SystemSettings
  /** What the copy answers instead of the right answer, for the addresses it names. */
  corrupt: (url: string) => string | undefined
  /** Settings the next reads return, before `settings` is returned again. */
  nextReads: SystemSettings[]
  reads: number
  /** Which reads were made with longer, by their number. */
  patient: number[]
  sets: SystemProxyConfig[]
  applied: number
  /** What `apply` says: whether every session took the config. */
  applyClean: boolean
  /** What the mirror did to a session other than Chromium's own, in order. */
  order: string[]
  checkConfig: SystemProxyConfig | undefined
  hang: boolean
  /** The check session's answers never come. */
  hangCheck: boolean
  /** A read, or a set of the check session, that waits for this before it ends. */
  gates: { read?: Promise<void>, set?: Promise<void>, answer?: Promise<void> }
  /** What Chromium's own session says for an address instead of what its settings give; undefined leaves it to them. */
  systemSays: (url: string) => string | undefined
  /** Runs when `apply` is called, before it says it is done. */
  onApply: () => void
  /** Every address either session was asked about. */
  asked: string[]
}

export function setup (options: { read?: boolean, held?: boolean, settings?: SystemSettings } = {}): { mirror: ProxyMirror, world: World, lines: string[] } {
  const settings = options.settings ?? MANUAL
  const world: World = { settings, truth: settings, corrupt: () => undefined, nextReads: [], reads: 0, patient: [], sets: [], applied: 0, applyClean: true, order: [], checkConfig: undefined, hang: false, hangCheck: false, gates: {}, systemSays: () => undefined, onApply: () => {}, asked: [] }
  const lines: string[] = []
  const deps: ProxyMirrorDeps = {
    source: 'gnome',
    read: options.read === false ? undefined : async (patient) => {
      world.reads += 1
      if (patient === true) world.patient.push(world.reads)
      if (world.gates.read !== undefined) await world.gates.read
      return world.nextReads.shift() ?? world.settings
    },
    ...(options.held === true ? { held: true } : {}),
    systemAnswer: async (url) => {
      world.asked.push(url)
      if (world.hang) return await new Promise<string>(() => {})
      if (world.gates.answer !== undefined) await world.gates.answer
      const said = world.systemSays(url)
      if (said !== undefined) return said
      return world.truth.kind === 'manual' ? answer(world.truth.proxyRules, world.truth.exceptions, url) : 'DIRECT'
    },
    check: {
      set: async (config) => {
        world.order.push(`set:${config.mode ?? ''}`)
        world.sets.push(config)
        world.checkConfig = config
        if (world.gates.set !== undefined) await world.gates.set
      },
      answer: async (url) => {
        world.asked.push(url)
        if (world.hangCheck) return await new Promise<string>(() => {})
        const config = world.checkConfig
        const wrong = world.corrupt(url)
        if (wrong !== undefined) return wrong
        if (config?.mode !== 'fixed_servers') return 'DIRECT'
        return answer(config.proxyRules ?? '', (config.proxyBypassRules ?? '').split(';'), url)
      }
    },
    apply: async () => {
      world.order.push('apply')
      world.applied += 1
      world.onApply()
      return world.applyClean
    },
    log: (line) => { lines.push(line) }
  }
  return { mirror: createProxyMirror(deps), world, lines }
}
