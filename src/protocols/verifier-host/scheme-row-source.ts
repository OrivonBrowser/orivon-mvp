// A row of the load order that an integration brought with its protocol declaration, as main hands it to the host: which row it is, the record type it loads,
// and the handle of the integration that reads it. Main may be mistaken about what is safe, so the host checks every field before it builds a gatherer.

import { INTEGRATION_LIMITS, LOAD_ROW_LIMITS } from '../../contracts/index.js'
import { isRowHandle } from '../scheme-claims.js'
import { BUILTIN_ROW_IDS, isRowId } from '../resolution/load-order.js'
import { RECORD_TYPES } from '../resolution/records.js'

export interface SchemeRowSource {
  /** The row's id in the person's order. */
  readonly row: string
  /** The record type the row loads. */
  readonly record: string
  /** The scheme of the addresses the row asks about. */
  readonly scheme: string
  /** The handle of the integration that reads the row, as `protocol-schemes` names a claim's row: only main maps it back. */
  readonly handle: string
  /**
   * The handles of the claims of the integration that reads the row, one for each scheme it serves (`SchemeClaim.by.row`): how the host knows a row belongs to the integration that claims a scheme, whatever words another integration
   * gives its own rows. A claim's handle names its scheme, and a protocol that serves several schemes reads its rows under the first, so a row names the claim of each scheme and not only of its own.
   */
  readonly claims?: readonly string[]
  /** The integration's name, shown over the words of the loading screen. */
  readonly name: string
  /** The site that offered the integration, as a person reads it; absent for one the browser carries. */
  readonly site?: string
  /** Set when the integration's declaration reaches a node, a program on this computer (`reachesNode`): a website on a tunnel of its own is read through the row only while the nodes run through that tunnel. Absent: it reaches none. */
  readonly reachesNode?: true
  /** Set for a row another integration brought with a server of its own, which the reader reads through that one server only (`ClaimedRow.endpoint`): it is that server's row, never one of the reader's own. Absent: the reader declared the row. */
  readonly endpoint?: true
  /** Set when the protocol that reads the row declares the record type of the row as the identity its addresses name (`ProtocolIntegration.identity`), so it checks the content of such a record against it: a fetch of a record by its address takes the identity it reports as checked. Absent: it does not say so. */
  readonly checksIdentity?: true
  /** The words the declaration gave the row, when it worded it: the source beside the badge, what loading through it proves or costs, the button that loads a site through it once, and the line under such a page. */
  readonly words?: SchemeRowWords
  /** The integration that reads the row is not on: the row answers that no integration is, and no handle of it is one main answers a call for. */
  readonly idle?: true
}

export interface SchemeRowWords {
  readonly source: string
  readonly note: string
  readonly offer?: string
  readonly yes?: string
}

/** The words of a row, when every one is within the bounds a manifest keeps them to; a row with a word past a bound is read under the generic words. */
const wordsOf = (candidate: unknown): SchemeRowWords | undefined => {
  if (typeof candidate !== 'object' || candidate === null) return undefined
  const { source, note, offer, yes } = candidate as Record<string, unknown>
  const text = (value: unknown, limit: number): value is string => typeof value === 'string' && value.length > 0 && value.length <= limit
  if (!text(source, INTEGRATION_LIMITS.nameLength) || !text(note, LOAD_ROW_LIMITS.noteLength) || (offer !== undefined && !text(offer, LOAD_ROW_LIMITS.offerLength)) || (yes !== undefined && !text(yes, LOAD_ROW_LIMITS.noteLength))) return undefined
  return { source, note, ...(offer === undefined ? {} : { offer }), ...(yes === undefined ? {} : { yes }) }
}

const WORD = /^[a-z][a-z0-9-]{0,31}$/
/** The most claims a row names: the schemes one protocol serves. */
const MAX_ROW_CLAIMS = 16

/** The handles of `candidate` that are handles, each once, as many as a row may name; none when it is no list or holds none. */
const claimsOf = (candidate: unknown): string[] | undefined => {
  if (!Array.isArray(candidate)) return undefined
  const handles = [...new Set((candidate as unknown[]).filter(isRowHandle))].slice(0, MAX_ROW_CLAIMS)
  return handles.length === 0 ? undefined : handles
}

/** The rows of `list` that are well formed, each once, in the order given. */
export function acceptedRowSources (list: readonly unknown[] | undefined): SchemeRowSource[] {
  const kept: SchemeRowSource[] = []
  for (const candidate of list ?? []) {
    if (typeof candidate !== 'object' || candidate === null) continue
    const { row, record, scheme, handle, claims, name, site, words, reachesNode, endpoint, checksIdentity, idle } = candidate as Record<string, unknown>
    if (!isRowId(row) || (BUILTIN_ROW_IDS as readonly string[]).includes(row) || typeof record !== 'string' || !(RECORD_TYPES as readonly string[]).includes(record) || typeof scheme !== 'string' || !WORD.test(scheme) || !isRowHandle(handle)) continue
    if (typeof name !== 'string' || name.length === 0 || name.length > 64 || (site !== undefined && (typeof site !== 'string' || site.length > 128))) continue
    if (kept.some((each) => each.row === row)) continue
    const worded = wordsOf(words)
    const claimed = claimsOf(claims)
    kept.push({ row, record, scheme, handle, ...(claimed === undefined ? {} : { claims: claimed }), name, ...(typeof site === 'string' ? { site } : {}), ...(reachesNode === true ? { reachesNode: true as const } : {}), ...(endpoint === true ? { endpoint: true as const } : {}), ...(checksIdentity === true ? { checksIdentity: true as const } : {}), ...(worded === undefined ? {} : { words: worded }), ...(idle === true ? { idle: true as const } : {}) })
  }
  return kept
}

/**
 * The rows `claim`'s integration reads, for the record type its addresses name: the rows whose `claims` hold the claim's own handle, whichever of the integration's schemes the row is filed under. Matched by
 * that handle and never by the words of a row, which any integration may give its own rows, so an integration that writes another's name and site is not asked in its place.
 */
export function rowsOfClaim (sources: readonly SchemeRowSource[], claim: { readonly identity?: string, readonly by: { readonly row: string } } | undefined): SchemeRowSource[] {
  return claim?.identity === undefined ? [] : sources.filter((source) => source.record === claim.identity && source.claims?.includes(claim.by.row) === true)
}
