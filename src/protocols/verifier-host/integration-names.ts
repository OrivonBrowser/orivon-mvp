// The rows of the groups of name resolvers as the host holds them: the list main sent (`HostConfig.nameResolvers`, then `name-resolvers` while the host
// runs), the way to ask them, and what a malformed entry is left out for. What a name does with them is `name-chains.ts`.

import { MAX_CLOSED_WHY } from '../closed-namespace.js'
import { MAX_NODE_NAME, integrationSourceName } from '../resolution/records.js'
import type { NodeAsker } from './node-asker.js'
import { MAX_NAME_RESOLVERS, NAMES_CODES, NAME_HANDLE_PATTERN } from './protocol.js'
import type { NameChainEntry, NameEngineEntry, NameResolverEntry, NamesCode } from './protocol.js'
import type { NameRowState } from '../name-router.js'

export interface IntegrationNames {
  /** The rows of every group, each group in the person's order. */
  readonly entries: () => readonly NameChainEntry[]
  /** The person's order changed. */
  readonly set: (entries: readonly NameChainEntry[]) => void
  /** Calls `listener` after each `set`. Returns how to stop. */
  readonly onChange: (listener: () => void) => () => void
  /** The way to the resolvers, which only main reaches; the asker the host's other calls to main go through. */
  readonly asker: Pick<NodeAsker, 'ask'>
}

const NAMESPACE = /^(?:\.[a-z0-9-]{1,63}|\*)$/
const UNSHOWABLE = /[\p{Cc}\p{Cf}]/u
const ROW_STATES: readonly unknown[] = ['on', 'off', 'stopped', 'revoked']
/** What a closed row says when the reason it was sent with cannot be shown: the namespace stays closed, and the page says only that. */
const CLOSED_WITHOUT_WORDS = 'the reason cannot be shown'

type Given = Partial<Record<string, unknown>>

/** The reason a closed row gives, or undefined when it gives none that can be shown (not a text, empty, longer than a page line, or holding a control or format character). */
function closedWhyOf (value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_CLOSED_WHY && !UNSHOWABLE.test(value) ? value : undefined
}

/**
 * The engine row an entry is, or undefined when it is malformed. An engine row has no handle and no name, and only the states of a row that is not a name resolver's. A row that says
 * it is closed is kept off, whatever state it names, and an unshowable reason is dropped and never the row: dropping it would leave the group empty, and a name under it would
 * fall to the group of every other name.
 */
function engineOf (found: Given): NameEngineEntry | undefined {
  if (typeof found['namespace'] !== 'string' || !NAMESPACE.test(found['namespace'])) return undefined
  if (found['state'] !== undefined && found['state'] !== 'on' && found['state'] !== 'off') return undefined
  // Only the word `true` on a closed row makes a name wait: anything else is a refusal, which is what a name under a closed namespace gets without the word.
  if (found['closed'] !== undefined) return { namespace: found['namespace'], kind: 'engine', state: 'off', closed: closedWhyOf(found['closed']) ?? CLOSED_WITHOUT_WORDS, ...found['waits'] === true ? { waits: true as const } : {} }
  return { namespace: found['namespace'], kind: 'engine', ...(found['state'] === undefined ? {} : { state: found['state'] }) }
}

/** The name resolver an entry is, with the name cleaned and qualified again here (a resolver is never shown as one of Orivon's own sources, whatever the list said), or undefined when it is malformed. */
function resolverOf (found: Given, seen: Set<string>): NameResolverEntry | undefined {
  const { namespace, handle, name, reaches, state, code, own, unaskable, standIn } = found
  if (typeof namespace !== 'string' || !NAMESPACE.test(namespace) || typeof handle !== 'string' || !NAME_HANDLE_PATTERN.test(handle) || seen.has(handle)) return undefined
  if (typeof name !== 'string' || name.length === 0 || name.length > MAX_NODE_NAME || UNSHOWABLE.test(name) || typeof reaches !== 'boolean') return undefined
  if (state !== undefined && !ROW_STATES.includes(state)) return undefined
  if (code !== undefined && !(NAMES_CODES as readonly unknown[]).includes(code)) return undefined
  if (own !== undefined && own !== true) return undefined
  if (unaskable !== undefined && unaskable !== true) return undefined
  if (standIn !== undefined && standIn !== true) return undefined
  seen.add(handle)
  return {
    namespace,
    handle,
    name: integrationSourceName(name),
    reaches,
    ...(state === undefined ? {} : { state: state as NameRowState }),
    ...(code === undefined ? {} : { code: code as NamesCode }),
    ...(own === true ? { own } : {}),
    ...(unaskable === true ? { unaskable } : {}),
    ...(standIn === true ? { standIn } : {})
  }
}

/** The entries of `list` that are what main sends, at most the most there may be: a malformed one is not a row to ask. */
function wellFormed (list: readonly unknown[]): NameChainEntry[] {
  const seen = new Set<string>()
  const kept: NameChainEntry[] = []
  for (const item of list.slice(0, MAX_NAME_RESOLVERS)) {
    if (typeof item !== 'object' || item === null) continue
    const found = item as Given
    const entry = found['kind'] === 'engine' ? engineOf(found) : found['kind'] === undefined ? resolverOf(found, seen) : undefined
    if (entry !== undefined) kept.push(entry)
  }
  return kept
}

export function createIntegrationNames (initial: readonly unknown[] | undefined, asker: Pick<NodeAsker, 'ask'>): IntegrationNames {
  let entries = wellFormed(initial ?? [])
  const listeners = new Set<() => void>()
  return {
    entries: () => entries,
    set: (next) => {
      entries = wellFormed(next)
      for (const listener of [...listeners]) listener()
    },
    onChange: (listener) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    asker
  }
}
