// The one list of models a site is offered, made of what every connection that answers `LLM_0_1` lists. A model the catalogue knows has the catalogue's
// id and name whoever offers it; one it does not know has an id only this site can read, made from a key the browser keeps. README.md's Design notes say why.
// Plain TypeScript: the key, the catalogue and the lists are handed in.
import { createHmac } from 'node:crypto'
import type { ModelEntry } from '../model-providers/model-types.js'
import { canonicalIdOf, familyLatest } from './canonical-models.js'
import type { CanonicalIndex } from './canonical-models.js'

/** The most entries `models()` can hold. */
export const MAX_LISTED = 64
/**
 * Whether the name a connection gives a model the catalogue does not know is shown to a site. Not shown: a local model's own name says that it runs on
 * this computer, and a provider's own name for a model tells a site which provider the person uses. A site sees such a model by an opaque id; this is the
 * one place that changes.
 */
export const SHOW_OWN_NAME_OF_UNKNOWN_MODELS = false

/** What a site is offered `models()` for: who it is, the key its ids are made from, and the catalogue. */
export interface SiteScope {
  readonly caller: string
  readonly key: Uint8Array
  readonly index: CanonicalIndex
}

/** One provider's list. `aliases` says it names its models by a family's alias (`sonnet`) rather than by an id. */
export interface Source {
  readonly id: string
  readonly entries: readonly unknown[]
  readonly aliases: boolean
}

/** An entry of the site's list, and the id each provider answers it by. */
export interface Listed {
  readonly entry: ModelEntry
  readonly raw: ReadonlyMap<string, string>
}

const MAX_FIELD = 128

const whole = (value: unknown, max: number): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= max
const word = (value: unknown): value is string => typeof value === 'string' && value !== '' && value.length <= MAX_FIELD

/** The entry as a provider lists it, or undefined when it is not one. */
function entryOf (value: unknown): ModelEntry | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const { id, name, contextTokens, outputTokens, tools, images } = value as Record<string, unknown>
  if (!word(id) || !word(name) || !whole(contextTokens, 100_000_000) || !whole(outputTokens, 10_000_000) || typeof tools !== 'boolean' || typeof images !== 'boolean') return undefined
  return { id, name, contextTokens, outputTokens, tools, images }
}

/** What an unknown model is called to a site: what it can do, or its own name where the constant allows it. */
export function unknownName (entry: ModelEntry, showOwn: boolean = SHOW_OWN_NAME_OF_UNKNOWN_MODELS): string {
  if (showOwn) return entry.name
  const abilities = [...entry.tools ? ['tools'] : [], ...entry.images ? ['images'] : []]
  return abilities.length === 0 ? 'Chat model' : `Chat model with ${abilities.join(' and ')}`
}

/** The id of a model the catalogue does not know, for one site: the same every time, and no other site can match it or read what is behind it. */
function opaqueId (scope: SiteScope, providerId: string, rawId: string): string {
  return `m-${createHmac('sha256', scope.key).update(`${scope.caller}\n${providerId}\n${rawId}`).digest('hex').slice(0, 24)}`
}

interface Built {
  id: string
  name: string
  contextTokens: number
  outputTokens: number
  tools: boolean
  images: boolean
  readonly raw: Map<string, string>
}

/**
 * The list `scope`'s site is offered, in the order the sources are given. A model several offer is one entry whose limits are the least any of them
 * allows, so the order of the sources never changes them.
 */
export function listFor (scope: SiteScope, sources: readonly Source[]): readonly Listed[] {
  const built = new Map<string, Built>()
  for (const source of sources) {
    for (const value of source.entries) {
      const entry = entryOf(value)
      if (entry === undefined) continue
      const catalogued = (source.aliases ? familyLatest(scope.index, entry.id) : undefined) ?? canonicalIdOf(scope.index, entry.id)
      const id = catalogued ?? opaqueId(scope, source.id, entry.id)
      const name = catalogued === undefined ? unknownName(entry) : scope.index.catalogue.get(catalogued)?.name ?? catalogued
      const held = built.get(id)
      if (held === undefined) {
        if (built.size >= MAX_LISTED) continue
        built.set(id, { id, name, contextTokens: entry.contextTokens, outputTokens: entry.outputTokens, tools: entry.tools, images: entry.images, raw: new Map([[source.id, entry.id]]) })
        continue
      }
      held.contextTokens = Math.min(held.contextTokens, entry.contextTokens)
      held.outputTokens = Math.min(held.outputTokens, entry.outputTokens)
      held.tools &&= entry.tools
      held.images &&= entry.images
      if (!held.raw.has(source.id) || entry.id === id) held.raw.set(source.id, entry.id)
    }
  }
  return [...built.values()].map(({ raw, ...entry }) => ({ entry, raw }))
}

/** The id the provider `providerId` answers `listed` by, or undefined when it does not offer it. */
export const rawIdOf = (listed: Listed | undefined, providerId: string): string | undefined => listed?.raw.get(providerId)
