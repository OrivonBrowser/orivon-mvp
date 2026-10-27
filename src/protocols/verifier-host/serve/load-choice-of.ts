// Which source a request's site is loaded from, and whether two are compared. Pure over the request's headers.

import type { IncomingMessage } from 'node:http'
import { CROSS_CHECK_HEADER, LOAD_FROM_HEADER } from '../../../loader/fetch/content-root.js'
import { BUILTIN_ROW_IDS } from '../../resolution/load-order.js'
import type { HostLoadChoice, LoadChoice } from '../protocol.js'

export const NO_CHOICE: LoadChoice = { crossCheck: false }

const rowOf = (value: unknown): string | undefined => typeof value === 'string' && (BUILTIN_ROW_IDS as readonly string[]).includes(value) ? value : undefined

/**
 * The person's choice for the site this request names, as the shell stamped it. The shell sets or strips both headers on every
 * request of a website session, so a page cannot choose for itself; a value that is not exactly a row of the table, or a
 * cross-check that is not exactly `1`, is no choice.
 */
export function loadChoiceOf (req: IncomingMessage): LoadChoice {
  const from = rowOf(req.headers[LOAD_FROM_HEADER])
  return { ...(from !== undefined && { from }), crossCheck: req.headers[CROSS_CHECK_HEADER] === '1' }
}

/** The choice a request of the shell to the host carries. */
export function choiceOfRequest (request: HostLoadChoice): LoadChoice {
  const from = rowOf(request.loadFrom)
  return { ...(from !== undefined && { from }), crossCheck: request.crossCheck === true }
}

/** What names a mount besides its host and partition: the same site mounted under another choice is another mount. */
export const choiceKey = (choice: LoadChoice): string => `${choice.from ?? 'auto'}${choice.crossCheck ? '+x' : ''}`
