// The page's half of the one-time carry of the earlier server settings into this package's own storage. The browser lends the hidden page what an earlier version kept as settings, under the paths
// of `host-offer-wire.ts`; the page writes it where `servers.ts` reads it and says what it holds, and only then does the browser forget its copy. Until the door has answered "none" or the carry has
// ended the gate stays shut, so no client starts on Orivon's servers for a person who chose their own. Nothing here knows what a server is: the offered text is checked by `servers.ts`'s own rules.
import { OFFER_DONE, OFFER_INDEX, OFFER_NOT_READY_STATUS, notReadyOf } from '../../../integrations/host-offer-wire.js'
import type { Imported } from '../../../integrations/host-offer-wire.js'
import { OFFER_WAITING, askUntilAnswered } from '../../../integrations/offer-wait.js'
import { CARRY_KEY, holdsSettings, isOrivonsChoice, saveSettings, settingsKeyOf } from './servers.js'
import type { PendingField, ServerChain, ServerSettings } from './servers.js'

/** The names of the offered texts that hold the settings: Ethereum's, and Gnosis Chain's when the person chose servers for it. */
export const SETTINGS_VALUE = 'helios-settings'
export const GNOSIS_VALUE = 'helios-gnosis-settings'

/** What the person reads on the package's row while the page waits for the browser to lend the earlier servers, and when the carry could not end. Each is one report under its id. */
export const WAITING_CONDITION = 'earlier-servers'
export const WAITING_WORDS = 'Waiting to carry your earlier servers'
export const HELD_CONDITION = 'carry'
export const HELD_WORDS = 'Your earlier servers were not carried: restart Orivon to try again'

/** What the door offered: the settings as the browser held them, and the addresses it could not carry (masked, never whole) for both chains together. */
export interface OfferedSettings {
  readonly settings: ServerSettings
  /** Gnosis Chain's, when the offer holds a choice for it. */
  readonly gnosis?: ServerSettings
  readonly skipped: readonly string[]
}

/** The door's answer to the list: nothing offered, an offer that is coming, an offer, or one that cannot be read. */
export type OfferAnswer =
  | { readonly kind: 'none' }
  | { readonly kind: 'not-ready' }
  | { readonly kind: 'offered', readonly offered: OfferedSettings }
  | { readonly kind: 'unreadable' }

export type OfferFetch = (input: string, init?: { readonly method?: string, readonly body?: string }) => Promise<Pick<Response, 'ok' | 'status' | 'json'>>

const MAX_SKIPPED = 16
const MAX_TEXT = 16_384

const isPending = (value: unknown): value is PendingField => value === 'execution' || value === 'beacon'

/** The settings a text of the offer holds, and the addresses it names as not carried; undefined for text that is not exactly that. */
function settingsOfText (text: unknown): { readonly settings: ServerSettings, readonly skipped: readonly string[] } | undefined {
  if (typeof text !== 'string' || text.length > MAX_TEXT) return undefined
  try {
    const { choice, rpcs, beacon, pending, skipped } = JSON.parse(text) as { choice?: unknown, rpcs?: unknown, beacon?: unknown, pending?: unknown, skipped?: unknown }
    if ((choice !== 'orivon' && choice !== 'custom') || typeof rpcs !== 'string' || typeof beacon !== 'string') return undefined
    if (!Array.isArray(pending) || !pending.every(isPending)) return undefined
    const named = skipped === undefined ? [] : skipped
    if (!Array.isArray(named) || named.length > MAX_SKIPPED || !named.every((line) => typeof line === 'string')) return undefined
    return { settings: { choice, rpcs, beacon, pending: [...new Set(pending)] }, skipped: named as string[] }
  } catch {
    return undefined
  }
}

/** The settings an offer holds, or undefined when the offer is not one this page reads: files, or a text that is not exactly the settings. */
function offeredOf (body: unknown): OfferedSettings | undefined {
  const { files, values } = (body ?? {}) as { files?: unknown, values?: unknown }
  if (!Array.isArray(files) || files.length > 0 || typeof values !== 'object' || values === null || Array.isArray(values)) return undefined
  const held = values as Record<string, unknown>
  const ethereum = settingsOfText(held[SETTINGS_VALUE])
  if (ethereum === undefined) return undefined
  if (held[GNOSIS_VALUE] === undefined) return { settings: ethereum.settings, skipped: ethereum.skipped }
  const gnosis = settingsOfText(held[GNOSIS_VALUE])
  return gnosis === undefined ? undefined : { settings: ethereum.settings, gnosis: gnosis.settings, skipped: ethereum.skipped }
}

/** Asks the door for the list: the one function that knows its three answers. A door that is not there, or that fails, offers nothing. */
export async function askOffer (fetch: OfferFetch): Promise<OfferAnswer> {
  let response: Awaited<ReturnType<OfferFetch>>
  try {
    response = await fetch(OFFER_INDEX)
  } catch {
    return { kind: 'none' }
  }
  if (response.status === 404) return { kind: 'none' }
  let body: unknown
  try {
    body = await response.json()
  } catch {
    return { kind: 'unreadable' }
  }
  if (response.status === OFFER_NOT_READY_STATUS) return notReadyOf(body) ? { kind: 'not-ready' } : { kind: 'unreadable' }
  if (!response.ok) return { kind: 'unreadable' }
  const offered = offeredOf(body)
  return offered === undefined ? { kind: 'unreadable' } : { kind: 'offered', offered }
}

export interface ImportDeps {
  readonly fetch: OfferFetch
  readonly storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
  /** Waits `ms`. */
  readonly sleep: (ms: number) => Promise<void>
  /** What the person reads of how the carry stands: `words` to report under `id`, none to clear it. */
  readonly condition: (id: string, words?: string) => void
}

/** `none`: nothing was offered. `imported`: the offered settings are here and the browser was told. `kept`: the page held a choice already, which stands. `held`: the carry could not end, and no client may start until the next start of the page. */
export type CarryOutcome = 'none' | 'imported' | 'kept' | 'held'

async function say (deps: ImportDeps, said: Imported): Promise<boolean> {
  try {
    return (await deps.fetch(OFFER_DONE, { method: 'POST', body: JSON.stringify(said) })).ok
  } catch {
    return false
  }
}

/**
 * One look at the door and, for an offer, the keep of it. `OFFER_WAITING` while the door says "not ready": that is never read as "none". A choice the page already holds is never written over: the
 * person's choice here stands, and the browser is told the page holds settings. The note and then the settings are each written in one step, the settings last, so a write that fails leaves the
 * storage as it was found.
 */
async function importOnce (deps: ImportDeps): Promise<CarryOutcome | typeof OFFER_WAITING> {
  const answer = await askOffer(deps.fetch)
  if (answer.kind === 'not-ready') return OFFER_WAITING
  if (answer.kind === 'none') return 'none'
  if (answer.kind === 'unreadable') {
    await say(deps, { ok: false })
    return 'held'
  }
  // Each chain's choice is its own: one the page holds already stands, and one the person never made (Orivon's servers) is not written.
  const offeredChoices: readonly (readonly [ServerChain, ServerSettings | undefined])[] = [['ethereum', answer.offered.settings], ['gnosis', answer.offered.gnosis]]
  const wanted = offeredChoices.filter((choice): choice is readonly [ServerChain, ServerSettings] => choice[1] !== undefined && !isOrivonsChoice(choice[1]))
  let toWrite: readonly (readonly [ServerChain, ServerSettings])[]
  try {
    toWrite = wanted.filter(([chain]) => !holdsSettings(deps.storage, chain))
  } catch {
    await say(deps, { ok: false })
    return 'held'
  }
  if (toWrite.length === 0) {
    await say(deps, { ok: true, files: [] })
    return 'kept'
  }
  // No choice was held, so a key removed below is one this attempt wrote.
  try {
    deps.storage.setItem(CARRY_KEY, JSON.stringify({ state: 'carried', skipped: answer.offered.skipped }))
    for (const [chain, settings] of toWrite) saveSettings(deps.storage, settings, chain)
  } catch {
    try {
      deps.storage.removeItem(CARRY_KEY)
      for (const [chain] of toWrite) deps.storage.removeItem(settingsKeyOf(chain))
    } catch {
      // Nothing more can be done for a storage that refuses even a removal: the carry is held.
    }
    await say(deps, { ok: false })
    return 'held'
  }
  await say(deps, { ok: true, files: [] })
  return 'imported'
}

/**
 * Reads what the browser offers, if it offers anything, and keeps it. While the door says "not ready" the page asks again, slowly and for as long as it runs (`askUntilAnswered`, as the other
 * packages' pages do), and says on its row that it waits; a later answer starts the client with no restart. A carry that cannot end (an offer the page cannot read, a storage that refuses) is `held`,
 * and the row says so: the browser was told, so the next start is offered the settings again.
 */
export async function importOffered (deps: ImportDeps): Promise<CarryOutcome> {
  const outcome = await askUntilAnswered({
    ask: async () => await importOnce(deps),
    sleep: deps.sleep,
    waiting: (on) => { deps.condition(WAITING_CONDITION, on ? WAITING_WORDS : undefined) }
  })
  if (outcome === 'held') deps.condition(HELD_CONDITION, HELD_WORDS)
  return outcome
}

/** What a client waits for before it starts on the person's choice. */
export interface CarryGate {
  /** `ready` once the door has answered "none" or the carry has ended; `held` when it did not end. */
  readonly settled: () => Promise<'ready' | 'held'>
}

export function carryGate (outcome: Promise<CarryOutcome>): CarryGate {
  const settled = outcome.then((done): 'ready' | 'held' => done === 'held' ? 'held' : 'ready', (): 'held' => 'held')
  return { settled: async () => await settled }
}

/** A gate that is open, for a page that carries nothing. */
export const OPEN_GATE: CarryGate = { settled: async () => 'ready' }

