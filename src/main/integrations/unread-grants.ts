// What `grants.json` holds that this build does not understand, kept as the file has it by the rules `unread-rows.ts` keeps `installed.json` by:
// the records it cannot read, the keys of a record it can read that it does not know, and the keys of the file it does not know. A kept record
// only holds: it is never a record of `GrantStore`, so nothing in this build is granted by it, and its principal, its site and the bundle it
// names count as held, so nothing that belongs to it is forgotten or removed.
import { integrationPrincipal, parsePrincipal } from '../../broker/policy/principal.js'
import type { Principal } from '../../broker/policy/principal.js'
import type { IntegrationGrant } from '../../integrations/grant-record.js'
import type { UnreadItem } from './entry-codec.js'
import { isRecord } from './stored-file.js'
import { asWritten, carriedAfter, extraOf, itemTexts, placeKept, spellingsOf, unknownMembers } from './unread-rows.js'
import type { CarriedExtras, RowExtras } from './unread-rows.js'

const LIST_KEY = 'grants'
const INTEGRATION_PREFIX = 'integration:'
const MAX_NAMED_LENGTH = 4096
/** The keys of a record this build reads and writes; any other key of a record it can read is kept as the file has it. */
export const GRANT_KEYS: ReadonlySet<string> = new Set(['principal', 'origin', 'declarationId', 'type', 'scope', 'grants', 'uses', 'providerOverrides', 'declarationHash', 'bundleHash', 'version', 'conformance', 'listPins', 'publisher', 'stopped', 'grantedAt'])
const FILE_KEYS: ReadonlySet<string> = new Set(['version', LIST_KEY])

/** A record kept as the file had it. `position` is how many readable records stood before it. */
export interface UnreadGrant {
  readonly text: string
  /** The sites it names, by its origin and by the origin its principal gives, as the registry spells a site and, when it differs, as written. A name that parses to no origin names no site. */
  readonly origins: readonly string[]
  /** The integration principals it names: its `principal` as written, and the one its origin and declaration id make. */
  readonly principals: readonly Principal[]
  /** The bundle it says it runs from, as written. */
  readonly bundleHash: string | undefined
  /** Whether it says it runs from a bundle in a form this build cannot read as text: then the bundle it names cannot be told, and the files the site is pinned to now are the ones taken to be it. */
  readonly bundleUnreadable: boolean
  /** Whether it names a site but no integration principal, so which principals of the site it holds cannot be told. */
  readonly unnamed: boolean
  readonly position: number
  /** Whether it is a record this build can read that stands past the cap, and not one it cannot read. */
  readonly past?: true
}

/** Where the kept records stand among the readable ones, and what else of the file is kept: `order` is the principals of the readable records in file order. */
export interface GrantLayout extends CarriedExtras<Principal> {
  readonly unread: readonly UnreadGrant[]
  readonly order: readonly Principal[]
  /** The members of the file this build does not know, as written, or empty. */
  readonly top: string
}

export const NO_GRANT_LAYOUT: GrantLayout = { unread: [], order: [], extras: new Map(), carried: new Map(), top: '' }

const textOf = (value: unknown): string | undefined => typeof value === 'string' && value.length <= MAX_NAMED_LENGTH ? value : undefined

/** The site an integration principal `integration:<origin>#<declarationId>` names. */
const siteOf = (principal: string): string => principal.slice(INTEGRATION_PREFIX.length, principal.includes('#') ? principal.indexOf('#') : undefined)

/** What a record that did not hold names, from the text of its own fields. A principal that is not exactly the one of an integration names nothing, as in a row. */
function namedBy (item: unknown): Pick<UnreadGrant, 'origins' | 'principals' | 'bundleHash' | 'bundleUnreadable' | 'unnamed'> {
  if (!isRecord(item)) return { origins: [], principals: [], bundleHash: undefined, bundleUnreadable: false, unnamed: false }
  const { principal, origin, declarationId, bundleHash } = item
  const written = textOf(principal)
  const sites = textOf(origin)
  const id = textOf(declarationId)
  const principals = new Set<Principal>()
  if (written !== undefined && parsePrincipal(written)?.kind === 'integration') principals.add(written)
  const made = sites === undefined || id === undefined ? null : integrationPrincipal(sites, id)
  if (made !== null) principals.add(made)
  const origins = spellingsOf([origin, ...[...principals].map(siteOf)])
  const hash = textOf(bundleHash)
  return { origins, principals: [...principals], bundleHash: hash, bundleUnreadable: hash === undefined && bundleHash !== undefined, unnamed: origins.length > 0 && principals.size === 0 }
}

/** The records `found` names, as the file wrote them. When the file's text cannot be matched to its parsed list, a record is written from what was parsed. */
export function keepUnreadGrants (list: readonly unknown[], text: string, found: readonly UnreadItem[]): UnreadGrant[] {
  const texts = itemTexts(list, text, LIST_KEY)
  return found.map(({ index, position, past }) => ({ text: asWritten(texts?.[index], list[index]), ...namedBy(list[index]), position, ...(past === true ? { past } : {}) }))
}

/** What tells a written record from the one it replaced: the declaration it carries and when it was accepted. */
const fingerprintOf = (grant: IntegrationGrant): string => `${grant.declarationHash}\n${String(grant.grantedAt)}`

/** The keys of each readable record that this build does not know, and of the file, for the store to write back. `indexes` is where each record stood in the list. */
export function keepGrantExtras (list: readonly unknown[], text: string, grants: readonly IntegrationGrant[], indexes: readonly number[]): Pick<GrantLayout, 'extras' | 'carried' | 'top'> {
  const texts = itemTexts(list, text, LIST_KEY)
  const extras = new Map<Principal, RowExtras>()
  grants.forEach((grant, at) => {
    const index = indexes[at] ?? -1
    const members = unknownMembers(list[index], texts?.[index], GRANT_KEYS)
    if (members !== '') extras.set(grant.principal, { fingerprint: fingerprintOf(grant), members })
  })
  return { extras, carried: new Map(), top: unknownMembers(undefined, text, FILE_KEYS) }
}

/**
 * The text of `grants.json` for `grants`, and the layout that text has. A kept record stands after the nearest record before it in the file that
 * is still there, or first when none is; a record added since stands after the records the file held. The keys a record has that this build does
 * not know go with it for as long as it is the record they came with: a record written anew for the same declaration has none of them.
 */
export function composeGrants (grants: readonly IntegrationGrant[], layout: GrantLayout): { readonly text: string, readonly layout: GrantLayout } {
  const at = new Map(grants.map((grant, index) => [grant.principal, index]))
  const following = placeKept(layout.unread, layout.order, at, grants.length)
  const parts: string[] = []
  const unread: UnreadGrant[] = []
  const order: Principal[] = []
  const extras = new Map<Principal, RowExtras>()
  const place = (slot: number): void => {
    for (const kept of following[slot] ?? []) {
      parts.push(kept.text)
      unread.push({ ...kept, position: order.length })
    }
  }
  place(0)
  grants.forEach((grant, index) => {
    const extra = extraOf(layout, grant.principal, fingerprintOf(grant))
    const written = JSON.stringify(grant)
    parts.push(extra === undefined ? written : `${written.slice(0, -1)},${extra.members}}`)
    if (extra !== undefined) extras.set(grant.principal, extra)
    order.push(grant.principal)
    place(index + 1)
  })
  // The keys of a record that is gone, or that a record of another declaration replaced, are not written, but are kept for the record they came with: a
  // change that is taken back (a failed update puts the old record back) writes the record with its keys.
  const carried = carriedAfter(layout, extras)
  const top = layout.top === '' ? '' : `,${layout.top}`
  return { text: `{"version":1,"grants":[${parts.join(',')}]${top}}`, layout: { unread, order, extras, carried, top: layout.top } }
}
