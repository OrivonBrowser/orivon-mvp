// What this profile holds, as the words Settings uses for the services it runs: the names of its rows by type, the coins its wallet answers for,
// the domains its name resolvers resolve, and the record types of its load order. A row of Settings that names a service reads these in place of
// a name written into the page, so a profile that holds other rows reads other words, and a service that is not installed is not named.
import { WALLET_CONNECT_CODES } from '../../../wallet/policy/connect-policy.js'
import { internalBridge } from '../shared/bridge.js'
import type { OrivonInternal } from '../shared/bridge.js'
import { badgeOf, isLoader, loadOrderRowsOf } from '../shared/load-order-model.js'
import { loadSources } from '../integrations/model.js'
import { readList } from '../integrations/state.js'
import type { IntegrationRow, Snapshot } from '../integrations/types.js'

export interface ProfileWords {
  /** The names of the profile's rows of each type, in the registry's order, each once. Rows that are no integration of their own (an engine row, a stand-in, a record a proxy found) are not here. */
  readonly names: Readonly<Record<string, readonly string[]>>
  /** The names of the Crypto rows that are on and answer a code a site is connected to without asking (`WALLET_CONNECT_CODES`), when an Address list that is on derives its addresses: the ones such a site is given addresses from. */
  readonly coins: readonly string[]
  /** The domains the profile's name resolvers resolve, each once, as written (`.eth`); a resolver Orivon turned off resolves none. */
  readonly domains: readonly string[]
  /** The codes the profile's standards define. */
  readonly codes: readonly string[]
  /** The schemes whose links the profile's link handlers open. */
  readonly schemes: readonly string[]
  /** The sources of the load order that load sites, in the person's order: their names, and the record type of each that is On or asks first, each type once. */
  readonly loading: { readonly names: readonly string[], readonly records: readonly string[] }
}

export const NO_WORDS: ProfileWords = { names: {}, coins: [], domains: [], codes: [], schemes: [], loading: { names: [], records: [] } }

const once = <T>(items: readonly T[]): T[] => [...new Set(items)]

/** A row that is an integration the person can name: not the engine row of a group, not a place the load order keeps, not a record a proxy found. */
const isNamed = (row: IntegrationRow): boolean => row.engine === undefined && row.found === undefined && row.pending === undefined

/** A row that does its work: on, and not turned off by Orivon. */
const works = (row: IntegrationRow): boolean => row.state === 'on' && row.turnedOff === undefined

/** The words of a profile, from the registry as the Integrations page reads it. */
export function profileWordsOf (snapshot: Snapshot): ProfileWords {
  const rows = snapshot.rows.filter(isNamed)
  const names: Record<string, string[]> = {}
  for (const row of rows) (names[row.type] ??= []).push(row.name)
  const listed = new Set(rows.filter((row) => row.type === 'address-list' && works(row)).map((row) => row.key))
  const sources = loadOrderRowsOf(loadSources(snapshot)).filter(isLoader)
  return {
    names: Object.fromEntries(Object.entries(names).map(([type, each]) => [type, once(each)])),
    coins: once(rows.filter((row) => row.type === 'crypto' && works(row) && WALLET_CONNECT_CODES.has(row.key) && listed.has(row.key)).map((row) => row.name)),
    domains: once(rows.filter((row) => row.type === 'name-resolution' && row.key.startsWith('.') && row.turnedOff === undefined).map((row) => row.key)),
    codes: once(rows.filter((row) => row.type === 'standard' && row.code !== undefined).map((row) => row.code as string)),
    schemes: once(snapshot.groups.filter((group) => group.type === 'link-scheme').map((group) => group.key)),
    loading: { names: once(sources.map((source) => source.name)), records: once(sources.filter((source) => source.mode !== 'off').map((source) => badgeOf(source)).filter((badge): badge is string => badge !== null)) }
  }
}

/** `items` as one phrase: "a", "a and b", "a, b and c". */
export function listWords (items: readonly string[]): string {
  if (items.length < 2) return items.join('')
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1] as string}`
}

/** `items` as a choice: "a", "a or b", "a, b or c". */
export function eitherWords (items: readonly string[]): string {
  if (items.length < 2) return items.join('')
  return `${items.slice(0, -1).join(', ')} or ${items[items.length - 1] as string}`
}

/** The profile's words as the page holds them: read when the page opens and again when the page's state is told the registry changed, and the page redrawn only when a word changed. A read that fails leaves what the page had. */
export class ProfileState {
  words: ProfileWords = NO_WORDS
  private reading = false
  private again = false

  constructor (private readonly bridge: OrivonInternal = internalBridge(), private readonly changed: () => void = () => {}) {}

  /** Reads the registry, which the page does not wait for: its rows fill in when the read ends. A read asked while one is running is folded into one more after it. */
  async read (): Promise<void> {
    if (this.reading) { this.again = true; return }
    this.reading = true
    do {
      this.again = false
      try {
        const list = await readList(this.bridge)
        if (list !== undefined) {
          const next = profileWordsOf(list)
          // A change of the registry that leaves every word as it was (a health tick) redraws nothing.
          if (JSON.stringify(next) !== JSON.stringify(this.words)) {
            this.words = next
            this.changed()
          }
        }
      } catch {
        // The page keeps the words it had, and a change announced meanwhile is still read.
      }
    } while (this.again)
    this.reading = false
  }
}
