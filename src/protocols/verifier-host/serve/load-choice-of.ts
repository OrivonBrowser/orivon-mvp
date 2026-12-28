// Which source a request's site is loaded from, and whether two are compared. Pure over the request's headers.

import type { IncomingMessage } from 'node:http'
import { CROSS_CHECK_HEADER, LOAD_FROM_HEADER } from '../../../loader/fetch/content-root.js'
import { isRowId } from '../../resolution/load-order.js'
import { RECORD_TYPES } from '../../resolution/records.js'
import type { RecordType } from '../../resolution/records.js'
import { HELD_TRANSPORTS } from '../../resolution/walk.js'
import type { HeldTransport } from '../../resolution/walk.js'
import { HOLD_UNCHECKED_HEADER, PROTOCOL_SCOPE_HEADER, PROTOCOL_SCOPE_TOKEN, SITE_DATA_HEADER } from '../protocol.js'
import type { HostLoadChoice, LoadChoice } from '../protocol.js'

export const NO_CHOICE: LoadChoice = { crossCheck: false }

const rowOf = (value: unknown): string | undefined => isRowId(value) ? value : undefined

const scopeOf = (value: unknown): string | undefined => typeof value === 'string' && PROTOCOL_SCOPE_TOKEN.test(value) ? value : undefined

/** The transports among `values`, each once in the order the shell stamps them; undefined when there is none. */
function transportsAmong (values: readonly unknown[]): readonly HeldTransport[] | undefined {
  const held = HELD_TRANSPORTS.filter((transport) => values.includes(transport))
  return held.length > 0 ? held : undefined
}

/** The transports a hold header lists, when it is written exactly as the shell writes it: each once, https first, joined by a comma. */
function heldOfHeader (value: unknown): readonly HeldTransport[] | undefined {
  const held = typeof value === 'string' ? transportsAmong(value.split(',')) : undefined
  return held?.join(',') === value ? held : undefined
}

/**
 * The person's choice for the site this request names, as the shell stamped it. The shell sets or strips all its headers on every
 * request of a website session, so a page cannot choose for itself; a value that is not exactly a row of the table, a
 * cross-check that is not exactly `1`, a hold that is not exactly a list of transports as the shell writes it, or a scope that is not a token of its shape, is no choice.
 */
export function loadChoiceOf (req: IncomingMessage): LoadChoice {
  const from = rowOf(req.headers[LOAD_FROM_HEADER])
  const held = heldOfHeader(req.headers[HOLD_UNCHECKED_HEADER])
  const scope = scopeOf(req.headers[PROTOCOL_SCOPE_HEADER])
  return { ...(from !== undefined && { from }), crossCheck: req.headers[CROSS_CHECK_HEADER] === '1', ...(held !== undefined && { holdUnchecked: held }), ...(req.headers[SITE_DATA_HEADER] === '1' && { holdsSiteData: true as const }), ...(scope !== undefined && { scope }) }
}

/** What a request that is not the site's own page keeps of its choice: the scope alone, which the shell stamps on a tab's every request to a host of its scheme, and no other choice, which holds in the site's own partition only. */
export const scopeOnly = (choice: LoadChoice): LoadChoice => choice.scope === undefined ? NO_CHOICE : { ...NO_CHOICE, scope: choice.scope }

const onlyOf = (value: unknown): RecordType | undefined => RECORD_TYPES.find((type) => type === value)

/** The choice a request of the shell to the host carries, and the record a mount is held to. */
export function choiceOfRequest (request: HostLoadChoice & { readonly only?: unknown }): LoadChoice {
  const from = rowOf(request.loadFrom)
  const only = onlyOf(request.only)
  const held = Array.isArray(request.holdUnchecked) ? transportsAmong(request.holdUnchecked) : undefined
  const scope = scopeOf(request.scope)
  return { ...(from !== undefined && { from }), crossCheck: request.crossCheck === true, ...(only !== undefined && { only }), ...(held !== undefined && { holdUnchecked: held }), ...(request.holdsSiteData === true && { holdsSiteData: true as const }), ...(scope !== undefined && { scope }) }
}

/** What names a mount besides its host and partition: the same site mounted under another choice, held to a record, held back from unchecked sources, or in another scope, is another mount. */
export const choiceKey = (choice: LoadChoice): string => `${choice.from ?? 'auto'}${choice.crossCheck ? '+x' : ''}${choice.holdUnchecked === undefined ? '' : `+hold:${choice.holdUnchecked.join(',')}`}${choice.holdsSiteData === true ? '+data' : ''}${choice.scope === undefined ? '' : `+scope:${choice.scope}`}${choice.only === undefined ? '' : `@${choice.only}`}`
