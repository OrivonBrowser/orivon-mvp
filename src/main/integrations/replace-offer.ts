// What an install or an update asks once its rows are in the registry: whether the Crypto, protocol and AI agent rows it added should
// take the place of the ones in use. The question is asked after the write, so a question that cannot be shown leaves the rows idle and
// never undoes the add.
import type { DialogCaller } from '../consent/request-grant.js'
import type { EntryRef } from '../../integrations/registry-model.js'
import type { PlanItem } from './install-plan.js'

/** Asks about `rows` where the person is looking, and takes what they answer to the registry. */
export type ReplaceOffer = (rows: readonly EntryRef[], caller: DialogCaller | undefined, signal: AbortSignal | undefined) => Promise<void>

/**
 * The rows of an item the person is asked about once they are in the registry: each coin of a Crypto, each scheme of a protocol and the AI agent, one of which is in use at a time.
 * A row of the load order that a protocol brings under an id of its own (`row`) is no scheme of it, and its key may be the scheme's own: asking about it would ask the same question twice.
 */
export function replaceable (item: PlanItem): readonly EntryRef[] {
  if (item.declaration.type === 'crypto') return item.declaration.codes.map((key): EntryRef => ({ id: item.id, key }))
  return item.declaration.type === 'ai-agent' || item.declaration.type === 'protocol' ? item.entries.filter((entry) => entry.row === undefined).map((entry): EntryRef => ({ id: item.id, key: entry.key })) : []
}

/** The Crypto, protocol and AI agent rows the items added, which the person is asked about once they are in the registry. A question that cannot be shown leaves them idle. */
export async function offerReplace (offer: ReplaceOffer | undefined, caller: DialogCaller | undefined, signal: AbortSignal | undefined, items: readonly PlanItem[]): Promise<void> {
  const rows = items.flatMap(replaceable)
  if (offer === undefined || rows.length === 0) return
  try {
    await offer(rows, caller, signal)
  } catch (error) {
    console.warn(`[integrations] the offer to replace what is in use could not be shown: ${String(error)}`)
  }
}
