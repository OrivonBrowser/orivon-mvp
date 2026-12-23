// Sending signed bytes and following them. `raw` is the signed transaction as lower-case hex with no prefix, `id` its hash. A send is made once; only the
// network's refusal of the bytes says `refused`, and every other failure is `unknown`, since they may be in a pool. What became of them: `mined` (a receipt of
// status 1, and for a token the Transfer of the move's amount to its payee), `failed` (mined and did not go through), `replaced` (the chain's count passed its
// nonce and no receipt shows it), `known` (a node has it) or `none`. A read that fails is an error, never `none`. `proven` says the node checked the answer; the
// browser decides what it accepts unproven.
import { recoverTransactionAddress } from 'viem'
import type { OrivonUse, StandardCode } from '../../../../contracts/index.js'
import { isTransferTo } from '../../../../wallet/eth/eth-token-calls.js'
import type { TransferLog } from '../../../../wallet/eth/eth-token-calls.js'
import { readSignedTransaction } from '../../../../wallet/eth/eth-signed.js'
import type { ChainPicker } from '../chains.js'
import { chainOf, Refusal } from '../crypto.js'
import { moveOf } from './moves.js'
import type { EthMove } from './moves.js'
import { callOf, count, handleOf, record, unavailable } from './reads.js'

const RAW = /^(?:[0-9a-f]{2})+$/

export type SendAnswer = 'sent' | 'refused' | 'unknown'

export interface LookAnswer {
  readonly state: 'none' | 'known' | 'mined' | 'failed' | 'replaced'
  readonly proven: boolean
  readonly block?: number
  readonly delivered?: string
  readonly words?: string
}

const bytesOf = (raw: unknown): Uint8Array | undefined => typeof raw === 'string' && RAW.test(raw) ? Uint8Array.from({ length: raw.length / 2 }, (_, at) => Number.parseInt(raw.slice(2 * at, 2 * at + 2), 16)) : undefined

export async function sendRaw (use: OrivonUse, nodes: ChainPicker, raw: unknown): Promise<SendAnswer> {
  const bytes = bytesOf(raw)
  // Bytes that are no signed transaction are never handed to a node: nothing was sent.
  const read = bytes === undefined ? null : readSignedTransaction(bytes)
  if (read === null) return 'refused'
  try {
    const { send } = await nodes(use, read.chainId)
    const hash = await callOf(await handleOf(use, send), 'sendRawTransaction', [bytes])
    return typeof hash === 'string' ? 'sent' : 'unknown'
  } catch (error) {
    return (error as { readonly code?: unknown } | null)?.code === 'invalid' ? 'refused' : 'unknown'
  }
}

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

/** `shownOnly` asks only whether a node shows the transaction: the count of its address is not read, and `none` then says nothing of its place. */
export async function lookUp (use: OrivonUse, nodes: ChainPicker, id: unknown, raw: unknown, moveValue: unknown, shownOnly = false): Promise<LookAnswer> {
  const bytes = bytesOf(raw)
  const read = bytes === undefined ? null : readSignedTransaction(bytes)
  if (read === null || typeof id !== 'string' || id.toLowerCase() !== read.txid) throw new Refusal('bad-arguments')
  const move = moveValue === null || moveValue === undefined ? undefined : moveOf(moveValue)
  // Another chain's node knows nothing of these bytes, which must not read as "never sent".
  const { net, read: code } = await nodes(use, read.chainId)
  if (Number(await chainOf(net)) !== read.chainId) unavailable()
  const receipt = await provedRead(use, code, 'getTransactionReceipt', [read.txid])
  if (receipt.value !== null) return judge(read.txid, receipt, move)

  const sender = shownOnly ? undefined : await recoverTransactionAddress({ serializedTransaction: `0x${raw as string}` as `0x02${string}` }).catch((): undefined => undefined)
  if (sender !== undefined) {
    const spent = await provedRead(use, code, 'getTransactionCount', [sender, 'latest']).catch((): undefined => undefined)
    if (spent !== undefined && count(spent.value) > read.nonce) {
      // The transaction may have been mined between the two reads.
      const again = await provedRead(use, code, 'getTransactionReceipt', [read.txid])
      return again.value === null ? { state: 'replaced', proven: spent.proven } : judge(read.txid, again, move)
    }
  }
  const known = await provedRead(use, code, 'getTransaction', [read.txid])
  return { state: known.value === null ? 'none' : 'known', proven: known.proven }
}
