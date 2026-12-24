import type { ChromeAction } from '../chrome-actions.js'
import { MAX_PASTED_LENGTH } from '../paste-and-go.js'
import type { AddressDraft } from '../tab-types.js'

function draftOf (value: unknown): AddressDraft | undefined {
  const { text, at } = (value ?? {}) as { text?: unknown, at?: unknown }
  if (typeof text !== 'string' || text === '' || text.length > MAX_PASTED_LENGTH || typeof at !== 'string') return undefined
  return { text, at }
}

/** `{ id, draft }`: what is typed in the address field on that tab and not sent, or no draft once it is sent, taken back or
 * its page moved on. It is kept on the tab, so a window the tab is moved to shows it. Nothing is pushed for it: the window
 * that sent it has it on screen. The id is the chrome's, so it must name a tab this window holds. */
export const addressDraft: ChromeAction = (payload, { window }) => {
  const { id, draft } = (payload ?? {}) as { id?: unknown, draft?: unknown }
  const record = typeof id === 'string' ? window.tabs.record(id) : undefined
  if (record === undefined) return
  const kept = draftOf(draft)
  if (kept === undefined) delete record.addressDraft
  else record.addressDraft = kept
}
