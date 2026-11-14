// What a script Orivon composes needs to know about names: which top-level domains go to the name front, which stay `DIRECT`
// because Chromium's launch rules still map them to the verifier, which exact hosts a developer run maps to loopback, and which
// path every other name takes. Pure.

import type { NamePath } from '../../../protocols/name-router.js'

export interface NameRouting {
  /** The port of the name front on 127.0.0.1: what an integration-path host is answered with. */
  readonly port: number
  /** The top-level domains on the integration path, without dots. */
  readonly integration: readonly string[]
  /** The top-level domains a group put on the engine path. */
  readonly engine: readonly string[]
  /** The path of every name no group names. */
  readonly other: NamePath
  /** The suffixes Chromium's launch rules map to the verifier: a name under one that the table does not put on the integration path is answered `DIRECT`, for those rules to carry. One that is on it goes to the name front like every other. */
  readonly launchHeld: readonly string[]
  /** The exact hosts a developer run maps to loopback in the launch rules, lower-case: each is answered `DIRECT` whatever path its suffix takes, for those rules to carry. None in an ordinary run. */
  readonly developerHosts: readonly string[]
}

/** The sets a composed script tests a host against. */
export interface NameLists {
  /** The domains whose hosts the script answers with the name front. */
  readonly front: readonly string[]
  /** The domains whose hosts the script answers `DIRECT` for the launch rules to carry. */
  readonly direct: readonly string[]
  /** The domains whose hosts take the computer's own answer, though the launch maps them. */
  readonly engine: readonly string[]
  /** The exact hosts answered `DIRECT` ahead of every other test: the launch's developer clauses map them to loopback, which Chromium applies only to a request it resolves itself. */
  readonly developer: readonly string[]
  /** Whether a host under none of them goes to the name front. */
  readonly otherOnFront: boolean
}

/** The lists a script is made from. A host under a launch-mapped suffix that is not on the front is `DIRECT`, never the computer's answer, whatever path the table says. */
export function listsOf (routing: NameRouting): NameLists {
  const front = [...routing.integration]
  const onFront = new Set(front)
  return {
    front,
    direct: routing.launchHeld.filter((domain) => !onFront.has(domain)),
    engine: [...routing.engine],
    developer: [...routing.developerHosts],
    otherOnFront: routing.other === 'integration'
  }
}

/** The lists of a script that has no front: every suffix is `DIRECT`, and every other host takes the computer's own answer. */
export function directOnly (suffixes: readonly string[]): NameLists {
  return { front: [], direct: [...suffixes], engine: [], developer: [], otherOnFront: false }
}

/** A host with the ASCII capitals folded and nothing else: the composed script compares characters against the domains' two ASCII spellings, so a letter of another script that folds to one is no match there. */
const asciiLower = (host: string): string => host.replace(/[A-Z]/g, (letter) => letter.toLowerCase())

/** Whether the composed script of `routing` leaves `host` to the computer's own answer: a name it sends to the front, or answers `DIRECT` for the launch rules or as a developer host, is not. A single label and an address are always the computer's. */
export function leftToComputer (routing: NameRouting): (host: string) => boolean {
  const lists = listsOf(routing)
  const answered = new Set([...lists.front, ...lists.direct])
  const engine = new Set(lists.engine)
  const developer = new Set(lists.developer)
  return (host) => {
    if (developer.has(asciiLower(host))) return false
    const labels = host.toLowerCase().replace(/\.+$/, '').split('.')
    const last = labels[labels.length - 1] ?? ''
    if (labels.length === 1 || host.includes(':') || /^(?:\d+|0x[0-9a-f]*)$/.test(last)) return true
    if (answered.has(last) || (labels.includes('') && labels.some((label) => answered.has(label)))) return false
    return engine.has(last) || !lists.otherOnFront
  }
}

const NUMERIC_LAST_LABEL = /^(?:[0-9]+|0x[0-9a-f]*)$/

/** Whether `host` ends in one of the launch-mapped `suffixes` as a script's `routed` reads it: at the end after the root dots, or followed by an empty label. `lowered` is the host with its capitals folded and `end` its length without the root dots. */
function underDirected (lowered: string, end: number, suffixes: readonly string[]): boolean {
  return suffixes.some((domain) => {
    const suffix = `.${domain}`
    for (let at = lowered.indexOf(suffix); at !== -1; at = lowered.indexOf(suffix, at + 1)) {
      const after = at + suffix.length
      if (after === end || (lowered[after] === '.' && lowered[after + 1] === '.')) return true
    }
    return false
  })
}

/**
 * Whether the composed script of `routing` answers the name front for `host`: `kindOf(host) === KIND_FRONT` of `name-test.ts`, written
 * out in TypeScript so that the fence can ask it of the script a session was last set to. The composed script is the one that decides what
 * a session does with a host, so a test holds this equal to it on every spelling it is run with. A developer host is answered `DIRECT`
 * only in the exact spelling the launch's clause maps; in any other it is a host like any other under its suffix.
 */
export function sendsToFront (routing: NameRouting): (host: string) => boolean {
  const lists = listsOf(routing)
  const front = new Set(lists.front)
  const engine = new Set(lists.engine)
  const developer = new Set(lists.developer)
  return (host) => {
    const lowered = asciiLower(host)
    if (developer.has(lowered)) return false
    const text = lowered.replace(/\.+$/, '')
    if (text.includes(':') || lowered.startsWith('[')) return false
    const labels = text.split('.')
    const last = labels[labels.length - 1] ?? ''
    if (labels.length === 1 || NUMERIC_LAST_LABEL.test(last)) return false
    if (front.has(last) || (labels.includes('') && labels.some((label) => front.has(label)))) return true
    if (underDirected(lowered, text.length, lists.direct)) return false
    return !engine.has(last) && lists.otherOnFront
  }
}
