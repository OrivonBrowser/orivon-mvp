// Builds a composed script and runs it as Chromium's PAC context does: the helpers that look a host up are there and throw, since the
// composed script must never call one (the computer's own script, which may, runs in the wrapped case only through the helpers a
// test hands it).

import { createNameComposer } from '../name-script.js'
import type { ScriptBase } from '../name-script.js'
import type { NameRouting } from '../name-routing.js'
import type { PacRun } from './pac-vm.test-helpers.js'
import { runPac } from './pac-vm.test-helpers.js'

export const FRONT_PORT = 4321
export const FRONT = `PROXY 127.0.0.1:${String(FRONT_PORT)}`

/** The helpers that resolve a host or read an address of this computer: a composed script made of Orivon's own text calls none. */
export const THROWING_HELPERS: Record<string, unknown> = Object.fromEntries(
  ['dnsResolve', 'dnsResolveEx', 'isInNet', 'isInNetEx', 'isResolvable', 'isResolvableEx', 'myIpAddress', 'myIpAddressEx', 'sortIpAddressList'].map((name) => [
    name,
    () => { throw new Error(`${name} was called`) }
  ])
)

/** A routing with the launch map holding `eth` and `orivon`, `eth` and `orv` on the integration path, and the engine for every other name. */
export function routing (overrides: Partial<NameRouting> = {}): NameRouting {
  return { port: FRONT_PORT, integration: ['eth', 'orivon', 'orv'], engine: [], other: 'engine', launchHeld: ['eth', 'orivon'], launchOnFront: true, ...overrides }
}

/** The text of the script `composer` makes for `base` under `routing`, from its `data:` address; undefined when it makes none. */
export function composedSource (base: ScriptBase, under: NameRouting): string | undefined {
  const config = createNameComposer().compose(base, under)
  if (config === undefined) return undefined
  if (config.mode !== 'pac_script') throw new Error('a composed config is a script')
  const [head, body] = (config.pacScript ?? '').split(',')
  if (head !== 'data:application/x-ns-proxy-autoconfig;base64') throw new Error('a composed script is a data address')
  return Buffer.from(body ?? '', 'base64').toString('latin1')
}

/** The host Chromium hands a script for `url`: lower-case, the root dot kept, an IPv6 literal without its brackets. */
export function pacHost (url: string): string {
  return new URL(url).hostname.replace(/^\[|\]$/g, '')
}

/** Runs the composed script of `base` under `under` with the throwing helpers; throws when the composer makes none. */
export function runComposed (base: ScriptBase, under: NameRouting = routing(), extra: Record<string, unknown> = {}): PacRun {
  const source = composedSource(base, under)
  if (source === undefined) throw new Error('the composer made no script')
  return runPac(source, { ...THROWING_HELPERS, ...extra })
}

/** Normalises the separator between the servers of an answer, which Chromium prints as `;` and a script may write as `; `. */
export function normalised (answer: unknown): string {
  return String(answer).replace(/;\s+/g, ';')
}

export const DIRECT_BASE: ScriptBase = { kind: 'direct' }
export const manual = (proxyRules: string, exceptions: readonly string[] = []): ScriptBase => ({ kind: 'manual', proxyRules, exceptions })
export const script = (text: string): ScriptBase => ({ kind: 'script', text })
