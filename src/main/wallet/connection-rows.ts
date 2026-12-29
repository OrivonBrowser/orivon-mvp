// What the wallet page's Connections view shows: each site that holds a wallet code, the address it has for each, the lists that
// address may come from, and whether it has an address of its own. Whether a site is connected is the broker's grant
// (`holders`); which group, list and account it was given is the triage's choice; `connections.ts` adds only how the connection was
// made. Nothing here is kept, and nothing is allocated: a site with no index yet shows no address rather than being given one.
import { parsePrincipal } from '../../broker/policy/principal.js'
import { choiceFor, MAIN_GROUP_ID } from '../../wallet/address-groups.js'
import type { TriageState } from '../../wallet/address-groups.js'
import { compatibleAccounts, listsFor, siteAddressFor } from '../../wallet/triage.js'
import type { TriageSources } from '../../wallet/triage.js'
import { accountName, addressText, shortAddress } from './address-views.js'
import type { AddressDeps } from './address-views.js'
import { WALLET_CODES, cryptoName } from './address-table.js'
import type { ConnectionHow, Connections } from './connections.js'

/** Most sites one reading draws, so a profile with a great many connections still answers. */
export const MAX_CONNECTION_ROWS = 100

export interface ConnectionsDeps extends AddressDeps {
  readonly connections: Pick<Connections, 'get'>
  /** Who holds a grant of `code` (the broker's ledger). */
  readonly holders: (code: string) => readonly string[]
  /** The icon an open tab of the site shows, as main re-encoded it to a data: URL, or null. */
  readonly favicon: (origin: string) => string | null
  readonly display: (origin: string) => string
}

export interface ConnectionCode {
  readonly code: string
  readonly title: string
  /** Cut for a row; null when no Account gives the key or the site has no index yet. */
  readonly address: string | null
  readonly full: string | null
  readonly account: string
  readonly listId: string | null
  readonly lists: ReadonlyArray<{ readonly id: string, readonly label: string }>
}

export interface ConnectionRow {
  readonly origin: string
  readonly display: string
  /** A data: URL from an open tab, or null: the page draws a letter tile. */
  readonly favicon: string | null
  readonly codes: readonly ConnectionCode[]
  readonly separate: boolean
  readonly how?: ConnectionHow
  readonly connectedAt?: number
}

const IMAGE_URL = /^data:image\/(?:png|jpeg|gif|webp|x-icon|vnd\.microsoft\.icon|svg\+xml);base64,[A-Za-z0-9+/=]+$/
const MAX_FAVICON = 64 * 1024

/** The icon only when it is an image `data:` URL of a size a row can hold: nothing else is ever handed to the page as a source. */
export function faviconOrNull (value: string | null): string | null {
  return value !== null && value.length <= MAX_FAVICON && IMAGE_URL.test(value) ? value : null
}

/** The sites that hold at least one wallet code, with the codes each holds, in the order the codes are listed. */
export function connectedSites (holders: ConnectionsDeps['holders']): ReadonlyMap<string, readonly string[]> {
  const held = new Map<string, string[]>()
  for (const code of WALLET_CODES) {
    for (const principal of holders(code)) {
      if (parsePrincipal(principal)?.kind !== 'site') continue
      held.set(principal, [...held.get(principal) ?? [], code])
    }
  }
  return held
}

async function codeOf (deps: ConnectionsDeps, read: TriageSources, state: TriageState, origin: string, code: string): Promise<ConnectionCode> {
  const found = siteAddressFor(read, state, origin, code)
  const text = found.ok ? await addressText(deps, found.address) : null
  const held = choiceFor(state, origin, code)
  const account = found.ok
    ? compatibleAccounts(read, code).find((candidate) => candidate.offer.entryId === found.address.accountEntryId && candidate.offer.summary.id === found.address.accountId)
    : compatibleAccounts(read, code).find((candidate) => held?.accountId === undefined || (candidate.offer.entryId === held.accountEntryId && candidate.offer.summary.id === held.accountId))
  return {
    code,
    title: cryptoName(code),
    address: text === null ? null : shortAddress(text),
    full: text,
    account: account === undefined ? 'Account' : accountName(account.offer.summary),
    listId: found.ok ? found.address.listId : null,
    lists: account === undefined ? [] : listsFor(read, code, account).map((list) => ({ id: list.id, label: list.label }))
  }
}

/** The connected sites, newest connection first, with what each draws. `more` says whether sites were left out. */
export async function connectionRows (deps: ConnectionsDeps): Promise<{ readonly rows: readonly ConnectionRow[], readonly more: boolean }> {
  const sites = [...connectedSites(deps.holders)]
  const known = (origin: string): number => WALLET_CODES.map((code) => deps.connections.get(origin, code)?.connectedAt ?? 0).reduce((a, b) => Math.max(a, b), 0)
  sites.sort(([a], [b]) => known(b) - known(a) || deps.display(a).localeCompare(deps.display(b)))
  const rows: ConnectionRow[] = []
  const read = await deps.service.sources()
  const state = deps.triage.state()
  for (const [origin, codes] of sites.slice(0, MAX_CONNECTION_ROWS)) {
    const made = codes.map((code) => deps.connections.get(origin, code)).find((record) => record !== undefined)
    rows.push({
      origin,
      display: deps.display(origin),
      favicon: faviconOrNull(deps.favicon(origin)),
      codes: await Promise.all(codes.map(async (code) => await codeOf(deps, read, state, origin, code))),
      separate: codes.some((code) => { const group = choiceFor(state, origin, code)?.groupId; return group !== undefined && group !== MAIN_GROUP_ID }),
      ...(made === undefined ? {} : { how: made.how, connectedAt: made.connectedAt })
    })
  }
  return { rows, more: sites.length > MAX_CONNECTION_ROWS }
}
