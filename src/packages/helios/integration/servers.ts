// The servers Ethereum's and Gnosis Chain's light clients ask, as the person set them on the package's own page and as the hidden page reads them. The person's replace Orivon's for the field they fill, are never
// added to them, and Orivon's are not asked when theirs fail; a field the person filled that an earlier setting could not carry is waiting for them (`pending`), and nothing asks Orivon's servers
// in its place. Pure: the storage is handed in, and nothing here names a Node module, so the page's two scripts bundle it.
import type { NetworkServers } from './checkpoints.js'

/** The chains whose servers the person chooses: each has a choice of its own, and a choice for one never reaches the other. */
export type ServerChain = 'ethereum' | 'gnosis'
export const SERVER_CHAINS: readonly ServerChain[] = ['ethereum', 'gnosis']

/** Where the page keeps the person's choice for Ethereum: one JSON text in the host's own storage, which the hidden page and the package's page both read. */
export const SETTINGS_KEY = 'helios.settings'
/** Where it keeps the choice for Gnosis Chain. */
export const GNOSIS_SETTINGS_KEY = 'helios.gnosis-settings'
export const settingsKeyOf = (chain: ServerChain): string => chain === 'gnosis' ? GNOSIS_SETTINGS_KEY : SETTINGS_KEY
/** Where the page keeps what the carry of the earlier settings said, for the package's page to show. */
export const CARRY_KEY = 'helios.carry'

/** The fields of the settings an earlier carry could not fill. */
export type PendingField = 'execution' | 'beacon'

export interface ServerSettings {
  readonly choice: 'orivon' | 'custom'
  /** Execution servers, one address a line. */
  readonly rpcs: string
  /** The beacon server, or empty. */
  readonly beacon: string
  readonly pending: readonly PendingField[]
}

/** What the carry of the earlier settings did, for the package's page to say. `skipped` holds only masked addresses. */
export interface CarryNote {
  readonly state: 'carried'
  readonly skipped: readonly string[]
}

export const ORIVON_SERVERS: ServerSettings = { choice: 'orivon', rpcs: '', beacon: '', pending: [] }

const isPending = (value: unknown): value is PendingField => value === 'execution' || value === 'beacon'

/** The settings a stored text holds; Orivon's for any text that is not one. */
export function parseSettings (text: string | null): ServerSettings {
  if (text === null) return ORIVON_SERVERS
  try {
    const { choice, rpcs, beacon, pending } = JSON.parse(text) as { choice?: unknown, rpcs?: unknown, beacon?: unknown, pending?: unknown }
    if ((choice !== 'orivon' && choice !== 'custom') || typeof rpcs !== 'string' || typeof beacon !== 'string' || !Array.isArray(pending) || !pending.every(isPending)) return ORIVON_SERVERS
    return { choice, rpcs, beacon, pending: [...new Set(pending)] }
  } catch {
    return ORIVON_SERVERS
  }
}

/** The settings the page's storage holds for `chain`. */
export const readSettings = (storage: Pick<Storage, 'getItem'>, chain: ServerChain = 'ethereum'): ServerSettings => parseSettings(storage.getItem(settingsKeyOf(chain)))

/** Whether the storage holds a choice for `chain` at all, which an offer of earlier settings never writes over. */
export const holdsSettings = (storage: Pick<Storage, 'getItem'>, chain: ServerChain = 'ethereum'): boolean => storage.getItem(settingsKeyOf(chain)) !== null

/** Keeps `settings` for `chain`, whole and in one write. */
export function saveSettings (storage: Pick<Storage, 'setItem'>, settings: ServerSettings, chain: ServerChain = 'ethereum'): void {
  storage.setItem(settingsKeyOf(chain), JSON.stringify(settings))
}

/** Whether `settings` is what nothing chosen reads as: Orivon's servers and nothing waiting. */
export const isOrivonsChoice = (settings: ServerSettings): boolean => settings.choice === 'orivon' && settings.rpcs === '' && settings.beacon === '' && settings.pending.length === 0

/** The carry's note the storage holds, or undefined. */
export function readCarryNote (storage: Pick<Storage, 'getItem'>): CarryNote | undefined {
  try {
    const text = storage.getItem(CARRY_KEY)
    if (text === null) return undefined
    const { state, skipped } = JSON.parse(text) as { state?: unknown, skipped?: unknown }
    return state === 'carried' && Array.isArray(skipped) && skipped.every((line) => typeof line === 'string') ? { state, skipped } : undefined
  } catch {
    return undefined
  }
}

export interface ServersInUse extends NetworkServers {
  /** Which fields are the person's. A field they left empty stays Orivon's. */
  readonly own: { readonly execution: boolean, readonly consensus: boolean }
}

/** Thrown when the person's choice cannot be asked yet: the words say what to do, and hold no part of an address. */
export class ServersWaiting extends Error {
  override readonly name = 'ServersWaiting'
}

const lines = (text: string): string[] => text.split('\n').map((line) => line.trim()).filter((line) => line !== '')

/**
 * The servers a client started now asks. Throws `ServersWaiting` while a field the person filled has no address to ask: Orivon's are never asked in its place. A beacon server of the
 * person's is also the only server that vouches for a checkpoint.
 */
export function effectiveServers (settings: ServerSettings, defaults: NetworkServers): ServersInUse {
  if (settings.pending.length > 0) throw new ServersWaiting('your own servers were not all carried over: choose servers on the Helios page')
  const rpcs = settings.choice === 'custom' ? lines(settings.rpcs) : []
  // The light client and the checkpoint check append their paths to this address, so a trailing slash would double.
  const beacon = settings.choice === 'custom' ? settings.beacon.trim().replace(/\/+$/, '') : ''
  const consensusRpc = beacon !== '' ? beacon : defaults.consensusRpc
  return {
    executionRpcs: rpcs.length > 0 ? rpcs : defaults.executionRpcs,
    // Orivon's servers for logs stand beside its own execution servers only, never beside ones the person named.
    ...(rpcs.length === 0 && defaults.logRpcs !== undefined ? { logRpcs: defaults.logRpcs } : {}),
    consensusRpc,
    checkpointBeaconApis: beacon !== '' ? [beacon] : defaults.checkpointBeaconApis,
    // A beacon server of the person's stands alone: none of Orivon's is asked beside it.
    ...(beacon === '' && defaults.consensusFallbackRpcs !== undefined ? { consensusFallbackRpcs: defaults.consensusFallbackRpcs } : {}),
    ...(beacon === '' && defaults.checkpointRootApis !== undefined ? { checkpointRootApis: defaults.checkpointRootApis } : {}),
    own: { execution: rpcs.length > 0, consensus: beacon !== '' }
  }
}

/** Whether a request would go to the same servers, in the same order: what decides that a running client must start again. */
export function sameServers (a: ServersInUse, b: ServersInUse): boolean {
  return a.consensusRpc === b.consensusRpc && a.logRpcs?.length === b.logRpcs?.length && a.executionRpcs.length === b.executionRpcs.length && a.executionRpcs.every((url, index) => url === b.executionRpcs[index])
}
