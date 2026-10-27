// Which source a request's site is loaded from, and whether two are compared. Pure over the request's headers.

import type { IncomingMessage } from 'node:http'
import { CROSS_CHECK_HEADER, LOAD_FROM_HEADER } from '../../../loader/fetch/content-root.js'
import { BUILTIN_ROW_IDS } from '../../resolution/load-order.js'
import { RECORD_TYPES } from '../../resolution/records.js'
import type { RecordType } from '../../resolution/records.js'
import { HOLD_UNCHECKED_HEADER } from '../protocol.js'
import type { HostLoadChoice, LoadChoice } from '../protocol.js'

export const NO_CHOICE: LoadChoice = { crossCheck: false }

const rowOf = (value: unknown): string | undefined => typeof value === 'string' && (BUILTIN_ROW_IDS as readonly string[]).includes(value) ? value : undefined

/**
 * The person's choice for the site this request names, as the shell stamped it. The shell sets or strips both headers on every
 * request of a website session, so a page cannot choose for itself; a value that is not exactly a row of the table, or a
 * cross-check or a hold that is not exactly `1`, is no choice.
 */
export function loadChoiceOf (req: IncomingMessage): LoadChoice {
  const from = rowOf(req.headers[LOAD_FROM_HEADER])
  return { ...(from !== undefined && { from }), crossCheck: req.headers[CROSS_CHECK_HEADER] === '1', ...(req.headers[HOLD_UNCHECKED_HEADER] === '1' && { holdUnchecked: true as const }) }
}

const onlyOf = (value: unknown): RecordType | undefined => RECORD_TYPES.find((type) => type === value)

/** The choice a request of the shell to the host carries, and the record a mount is held to. */
export function choiceOfRequest (request: HostLoadChoice & { readonly only?: unknown }): LoadChoice {
  const from = rowOf(request.loadFrom)
  const only = onlyOf(request.only)
  return { ...(from !== undefined && { from }), crossCheck: request.crossCheck === true, ...(only !== undefined && { only }), ...(request.holdUnchecked === true && { holdUnchecked: true as const }) }
}

/** What names a mount besides its host and partition: the same site mounted under another choice, held to a record, or held back from unchecked sources, is another mount. */
export const choiceKey = (choice: LoadChoice): string => `${choice.from ?? 'auto'}${choice.crossCheck ? '+x' : ''}${choice.holdUnchecked === true ? '+hold' : ''}${choice.only === undefined ? '' : `@${choice.only}`}`
