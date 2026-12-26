// Following signed bytes the browser sent. `raw` is the signed transaction as lower-case hex with no prefix, `id` its hash. What became of them: `mined` (a receipt of
// status 1, and for a token the Transfer of the move's amount to its payee), `failed` (mined and did not go through), `replaced` (the chain's count passed its
// nonce and a node answered that it has no receipt), `known` (a node has it) or `none`. The light client answers a receipt it does not have with an error, never with
// null, so a receipt that cannot be read says nothing and the transaction itself is asked for; only when that fails too is there no answer. `proven` says the node
// checked the answer; the browser decides what it accepts unproven, and no node proves that a transaction does not exist. A receipt too old for any node to check comes with `have`, the blocks that lie on it, and `need`, only when
// the count of the address was checked and has passed the nonce.
import { recoverTransactionAddress } from 'viem'
import type { OrivonUse, StandardCode } from '../../../../contracts/index.js'
import { isTransferTo } from '../../../coin-lib/eth/eth-token-calls.js'
import type { TransferLog } from '../../../coin-lib/eth/eth-token-calls.js'
import { readSignedTransaction } from '../../../coin-lib/eth/eth-signed.js'
import type { ChainPicker } from '../chains.js'
import { chainOf, Refusal } from '../crypto.js'
import { moveOf } from './moves.js'
import type { EthMove } from './moves.js'
import { callOf, count, handleOf, hexOf, record, unavailable } from './reads.js'

/** How many blocks must lie on a transaction whose receipt no node checked for it to be leaned on: two epochs of the chain, after which a block is final. *Provisional*. */
export const UNCHECKED_DEPTH = 64

/** How far back the block that took a place is looked for: servers keep the state of older blocks too unevenly to count on. */
const TAKEN_SEARCH_BLOCKS = 128

const RAW = /^(?:[0-9a-f]{2})+$/

export interface LookAnswer {
  readonly state: 'none' | 'known' | 'mined' | 'failed' | 'replaced'
  readonly proven: boolean
  readonly block?: number
  readonly have?: number
  readonly need?: number
  readonly delivered?: string
  readonly words?: string
}

const bytesOf = (raw: unknown): Uint8Array | undefined => typeof raw === 'string' && RAW.test(raw) ? Uint8Array.from({ length: raw.length / 2 }, (_, at) => Number.parseInt(raw.slice(2 * at, 2 * at + 2), 16)) : undefined

interface Proved {
  readonly value: unknown
  readonly proven: boolean
}

/** A read that a node which proves its answers gives first; with none, the answer of a node that does not, said as unproven. */
async function provedRead (use: OrivonUse, code: StandardCode, fn: string, args: readonly unknown[]): Promise<Proved> {
  for (const proof of ['only', 'with'] as const) {
    try {
      const answer = record(await callOf(await handleOf(use, code, { proof }), fn, args))
      if (answer !== undefined) return { value: answer['value'], proven: answer['proven'] === true }
    } catch {
      // The next way of asking may still be answered.
    }
  }
  return unavailable()
}

function logOf (value: unknown): (TransferLog & { readonly removed: boolean }) | undefined {
  const log = record(value)
  const { address, topics, data } = log ?? {}
  if (typeof address !== 'string' || !Array.isArray(topics) || !topics.every((topic) => typeof topic === 'string') || !(data instanceof Uint8Array)) return undefined
  return { address, topics: topics as string[], data, removed: log?.['removed'] === true }
}

/**
 * Whether proven reads show that another transaction holds this one's place: the block in which the sender's count passed its nonce does not list it. False when that
 * block is further back than the search, or when anything of it cannot be proved.
 */
async function takenElsewhere (use: OrivonUse, code: StandardCode, sender: string, nonce: number, txid: string): Promise<boolean> {
  try {
    const proven = async (fn: string, args: readonly unknown[]): Promise<unknown> => record(await callOf(await handleOf(use, code, { proof: 'only' }), fn, args))?.['value']
    const countAt = async (block: number): Promise<number> => count(await proven('getTransactionCount', [sender, hexOf(BigInt(block))]))
    let high = count(await proven('blockNumber', []))
    let low = Math.max(0, high - TAKEN_SEARCH_BLOCKS)
    if (await countAt(low) > nonce || await countAt(high) <= nonce) return false
    while (high - low > 1) {
      const middle = Math.floor((low + high) / 2)
      if (await countAt(middle) > nonce) high = middle
      else low = middle
    }
    const listed = record(await proven('getBlock', [hexOf(BigInt(high))]))?.['transactions']
    return Array.isArray(listed) && !listed.some((hash) => typeof hash !== 'string' || hash.toLowerCase() === txid)
  } catch {
    return false
  }
}

/** What a receipt says of the transaction `txid`. */
function judge (txid: string, receipt: Proved, move: EthMove | undefined): LookAnswer {
  const found = record(receipt.value) ?? unavailable()
  const hash = found['transactionHash']
  if (typeof hash !== 'string' || hash.toLowerCase() !== txid || found['status'] === null) return { state: 'known', proven: false }
  const block = count(found['blockNumber'])
  const at = { proven: receipt.proven, block }
  if (found['status'] !== 1) return { state: 'failed', ...at, words: 'the transaction was mined and did not go through' }
  if (move?.kind !== 'transfer') return { state: 'mined', ...at }
  const amount = move.amount ?? unavailable()
  const token = move.asset.token?.contract
  if (token !== undefined) {
    const to = move.to ?? unavailable()
    const logs = Array.isArray(found['logs']) ? found['logs'] as unknown[] : []
    const moved = logs.map(logOf).some((log) => log !== undefined && !log.removed && isTransferTo(log, token, to, amount))
    if (!moved) return { state: 'failed', ...at, words: 'the token did not move to the payee' }
  }
  return { state: 'mined', ...at, delivered: amount.toString() }
}

/** `shownOnly` asks only whether a node shows the transaction: the count of its address is not read to say `replaced`, and `none` then says nothing of its place. */
export async function lookUp (use: OrivonUse, nodes: ChainPicker, id: unknown, raw: unknown, moveValue: unknown, shownOnly = false): Promise<LookAnswer> {
  const bytes = bytesOf(raw)
  const read = bytes === undefined ? null : readSignedTransaction(bytes)
  if (read === null || typeof id !== 'string' || id.toLowerCase() !== read.txid) throw new Refusal('bad-arguments')
  const move = moveValue === null || moveValue === undefined ? undefined : moveOf(moveValue)
  // Another chain's node knows nothing of these bytes, which must not read as "never sent".
  const { net, read: code } = await nodes(use, read.chainId)
  if (Number(await chainOf(net)) !== read.chainId) unavailable()
  const receiptOf = async (): Promise<Proved | undefined> => await provedRead(use, code, 'getTransactionReceipt', [read.txid]).catch((): undefined => undefined)
  const senderOf = async (): Promise<string | undefined> => await recoverTransactionAddress({ serializedTransaction: `0x${raw as string}` as `0x02${string}` }).catch((): undefined => undefined)
  /** Whether the chain's count passed the nonce, and whether that was checked; undefined when it cannot be read. */
  const passed = async (): Promise<{ readonly yes: boolean, readonly proven: boolean } | undefined> => {
    const sender = await senderOf()
    const spent = sender === undefined ? undefined : await provedRead(use, code, 'getTransactionCount', [sender, 'latest']).catch((): undefined => undefined)
    return spent === undefined ? undefined : { yes: count(spent.value) > read.nonce, proven: spent.proven }
  }

  const judged = async (found: Proved): Promise<LookAnswer> => {
    const answer = judge(read.txid, found, move)
    if (answer.state !== 'mined' || answer.proven || answer.block === undefined) return answer
    const over = await passed()
    const head = over?.yes === true && over.proven ? await provedRead(use, code, 'blockNumber', []).catch((): undefined => undefined) : undefined
    return head?.proven === true ? { ...answer, have: Math.max(0, count(head.value) - answer.block), need: UNCHECKED_DEPTH } : answer
  }

  const receipt = await receiptOf()
  if (receipt !== undefined && receipt.value !== null) return await judged(receipt)
  if (receipt !== undefined && !shownOnly) {
    const over = await passed()
    if (over?.yes === true) {
      // The transaction may have been mined between the two reads.
      const again = await receiptOf() ?? unavailable()
      return again.value === null ? { state: 'replaced', proven: over.proven } : await judged(again)
    }
  }
  const known = await provedRead(use, code, 'getTransaction', [read.txid])
  if (known.value !== null) return { state: 'known', proven: known.proven }
  // Nothing can prove an absence, whatever the node says of its answer. A node may also keep no old transactions: while the nonce may be taken, its word is
  // not that this one is gone, unless the block that took it proves it.
  if (receipt === undefined) {
    const over = await passed()
    if (over?.yes !== false) {
      const sender = shownOnly || over?.proven !== true ? undefined : await senderOf()
      if (sender !== undefined && await takenElsewhere(use, code, sender, read.nonce, read.txid)) return { state: 'replaced', proven: true }
      unavailable()
    }
  }
  return { state: 'none', proven: false }
}
