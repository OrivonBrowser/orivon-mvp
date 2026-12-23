// What became of a payment that was signed: in a block, in the pool, taken by another transaction, or shown by no node. A node's word that another transaction spent one of its coins is believed only
// when enough blocks hold that one and it carries the person's signature for the coin (`spender-proof.ts`), so no node can end a payment that may still be mined. A node that cannot be read is an
// error, never an answer. No node's answer is proven. The browser holds what it knows of its own sends beside this.
import { hex } from '@scure/base'
import { readSpendingTransaction } from '../../../../wallet/btc/swap-spend.js'
import { btcMove } from './move.js'
import type { BtcNode } from './node.js'
import { spenderSigns } from './spender-proof.js'

export interface Looked {
  readonly state: 'none' | 'known' | 'mined' | 'replaced'
  readonly proven: false
  readonly have?: number
  readonly need?: number
  readonly block?: number
  readonly delivered?: string
  readonly by?: string
}

/** A payment is done when the node reports it in a block. One block, not six: taking a payment back is the payee's to do. *Provisional*. */
export const BITCOIN_CONFIRMATIONS = 1
/** How deep a transaction that takes a coin of the payment must be for the payment to be given up. */
export const SUPERSEDED_CONFIRMATIONS = 6

const TXID = /^[0-9a-f]{64}$/
const RAW = /^(?:[0-9a-f]{2})+$/

/**
 * The transaction a node says took a coin of `raw`: another one, proven the person's and deep enough, else `id` itself when a node says this very payment spent one, which needs no
 * proof since it only says the payment arrived. A coin that cannot be read proves nothing.
 */
async function spentBy (node: BtcNode, id: string, raw: Uint8Array): Promise<string | undefined> {
  const spends = readSpendingTransaction(raw)
  if (spends === null || spends.txid !== id) return undefined
  let itself: string | undefined
  for (const input of spends.inputs) {
    const found = await node.outspend(input.txid, input.index).catch((): null => null)
    if (found === null || !found.spent) continue
    if (found.txid === id) { itself = id; continue }
    if (found.confirmations < SUPERSEDED_CONFIRMATIONS) continue
    const bytesOf = async (txid: string): Promise<Uint8Array | null> => (await node.transaction(txid))?.raw ?? null
    const spender = await bytesOf(found.txid).catch((): null => null)
    if (spender !== null && await spenderSigns(spender, found.txid, input, bytesOf)) return found.txid
  }
  return itself
}

/** `shownOnly` asks only whether a node shows the payment: what spends its coins is not read, and `none` then says nothing of them. */
export async function btcLook (node: BtcNode, id: string, raw: string, move: unknown, shownOnly = false): Promise<Looked> {
  if (!TXID.test(id) || !RAW.test(raw)) throw new Error('not a Bitcoin payment')
  const found = await node.transaction(id)
  if (found !== null) {
    const mined = found.confirmations >= BITCOIN_CONFIRMATIONS
    const sent = btcMove(move)
    return {
      state: mined ? 'mined' : 'known',
      proven: false,
      have: found.confirmations,
      need: BITCOIN_CONFIRMATIONS,
      ...(mined && found.height !== null ? { block: found.height } : {}),
      // A deposit delivers nothing to the leg's destination: what it carried is the coins paid in.
      ...(mined && sent?.kind === 'transfer' ? { delivered: sent.amount.toString() } : {})
    }
  }
  const by = shownOnly ? undefined : await spentBy(node, id, hex.decode(raw))
  return by === undefined ? { state: 'none', proven: false } : { state: by === id ? 'none' : 'replaced', proven: false, by }
}
