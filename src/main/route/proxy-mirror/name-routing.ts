// What a script Orivon composes needs to know about names: which top-level domains go to the name front, which stay `DIRECT`
// because Chromium's launch rules still map them to the verifier, and which path every other name takes. Pure.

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
  /** The suffixes Chromium's launch rules map to the verifier: a name under one is answered `DIRECT` when it does not go to the front. */
  readonly launchHeld: readonly string[]
  /**
   * Whether a name under a suffix the launch maps goes to the name front like any other integration-path name. Off, it stays
   * `DIRECT` for the resolver rules to carry, as before the name front could answer for it; the one switch between the two.
   */
  readonly launchOnFront: boolean
}

/** The three sets a composed script tests a host's last label against. */
export interface NameLists {
  /** The domains whose hosts the script answers with the name front. */
  readonly front: readonly string[]
  /** The domains whose hosts the script answers `DIRECT` for the launch rules to carry. */
  readonly direct: readonly string[]
  /** The domains whose hosts take the computer's own answer, though the launch maps them. */
  readonly engine: readonly string[]
  /** Whether a host under none of them goes to the name front. */
  readonly otherOnFront: boolean
}

/** The lists a script is made from. A host under a launch-mapped suffix that is not on the front is `DIRECT`, never the computer's answer, whatever path the table says. */
export function listsOf (routing: NameRouting): NameLists {
  const held = new Set(routing.launchHeld)
  const front = routing.launchOnFront ? [...routing.integration] : routing.integration.filter((domain) => !held.has(domain))
  const onFront = new Set(front)
  return {
    front,
    direct: routing.launchHeld.filter((domain) => !onFront.has(domain)),
    engine: [...routing.engine],
    otherOnFront: routing.other === 'integration'
  }
}

/** The lists of a script that has no front: every suffix is `DIRECT`, and every other host takes the computer's own answer. */
export function directOnly (suffixes: readonly string[]): NameLists {
  return { front: [], direct: [...suffixes], engine: [], otherOnFront: false }
}

/** Whether the composed script of `routing` leaves `host` to the computer's own answer: a name it sends to the front, or answers `DIRECT` for the launch rules, is not. A single label and an address are always the computer's. */
export function leftToComputer (routing: NameRouting): (host: string) => boolean {
  const lists = listsOf(routing)
  const answered = new Set([...lists.front, ...lists.direct])
  const engine = new Set(lists.engine)
  return (host) => {
    const labels = host.toLowerCase().replace(/\.+$/, '').split('.')
    const last = labels[labels.length - 1] ?? ''
    if (labels.length === 1 || host.includes(':') || /^(?:\d+|0x[0-9a-f]*)$/.test(last)) return true
    if (answered.has(last) || (labels.includes('') && labels.some((label) => answered.has(label)))) return false
    return engine.has(last) || !lists.otherOnFront
  }
}
