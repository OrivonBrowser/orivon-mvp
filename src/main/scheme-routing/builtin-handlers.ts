// A link of a scheme can be taken by the browser itself: the active row of the scheme is a built-in that has a handler here,
// and the link goes to that handler instead of to an app or to the question. A feature that ships such a row appends its
// handler to `BuiltinHandlerSources` and one line to `builtinHandlers`; nothing else in scheme routing knows what a handler does.
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { entriesOf } from '../../integrations/registry-model.js'
import { PAYMENT_SHEET_ID } from '../integrations/builtins/link-schemes.js'
import type { BuiltInLinkSource } from '../sessions/external-links.js'

/** What opens a link for the built-in row it belongs to. It answers nothing: the person is asked, or told, from the tab the link came from. */
export interface BuiltinLinkHandler {
  readonly open: (url: string, from: BuiltInLinkSource) => void
}

/** The handlers by the id of the registry row they belong to. */
export type BuiltinLinkHandlers = ReadonlyMap<string, BuiltinLinkHandler>

/** What each feature gives the table; one that is absent leaves its row without a handler, so the row does not take links. */
export interface BuiltinHandlerSources {
  /** `bitcoin:` links: the payment sheet (`../wallet/bitcoin-link.ts`). */
  readonly paymentSheet?: BuiltinLinkHandler | undefined
}

export function builtinHandlers (sources: BuiltinHandlerSources): BuiltinLinkHandlers {
  const table = new Map<string, BuiltinLinkHandler>()
  if (sources.paymentSheet !== undefined) table.set(PAYMENT_SHEET_ID, sources.paymentSheet)
  return table
}

/** The handler of the built-in row that is the active one of `scheme`, when the scheme's active row is a built-in with a handler. */
export function activeBuiltinHandler (entries: readonly IntegrationEntry[], scheme: string, handlers: BuiltinLinkHandlers): BuiltinLinkHandler | undefined {
  const active = entriesOf(entries, 'link-scheme', scheme).find((row) => row.state === 'on')
  return active?.builtIn === true ? handlers.get(active.id) : undefined
}
