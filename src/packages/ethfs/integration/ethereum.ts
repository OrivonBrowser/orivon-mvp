// The library's three reads of Ethereum, put over `ETH_NET_0_1_READONLY` as the call being answered was handed it (`context.use`), so each read is filed under the call that needed it
// and runs on that call's grants and deadline. Nothing here names a node: the person's own nodes answer, in the person's order. The handle is asked for with the proof the read wants
// (`UseOptions.proof`), so every answer says whether the node that gave it proved it, and the read remembers whether any did not.
import type { CodeHandle, OrivonUse } from '../../../contracts/index.js'
import type { EthfsReader } from '../../../protocols/ethfs/reader.js'
import { EthfsRefused } from '../../../protocols/ethfs/refused.js'
import { ETHEREUM_CODE } from './declaration.js'

/** What a read of Ethereum may fail on that is no verdict on the file: no node answers, a grant is gone, a deadline passed. The browser reads a throw of it as the integration being unable to answer now. */
export class EthereumUnavailable extends Error {
  override readonly name = 'EthereumUnavailable'
}

/** A node's answer when the handle was asked for with proof. */
interface Answer {
  readonly value: unknown
  readonly proven: boolean
}

const isAnswer = (answer: unknown): answer is Answer => typeof answer === 'object' && answer !== null && 'value' in answer && typeof (answer as { proven?: unknown }).proven === 'boolean'

const isBytes = (value: unknown): value is Uint8Array => value instanceof Uint8Array

export interface EthereumReads {
  /** The reads, every one at `block`. */
  readonly reader: EthfsReader
  /** The newest block the nodes called the head when the reads began, as the hex quantity every read is pinned to. */
  readonly block: string
  /** Whether every answer so far was proven by the node that gave it. */
  readonly proven: () => boolean
  /** The chain the nodes serve. */
  readonly chainId: () => Promise<number>
}

/**
 * Opens `ETH_NET_0_1_READONLY` for one read of one file and pins it to the block the nodes call the head. With `proof: 'only'` an answer a node cannot prove is passed over by the
 * router, so a handle that comes back answers proven or not at all.
 */
export async function ethereumReads (use: OrivonUse, proof: 'with' | 'only'): Promise<EthereumReads> {
  let unproven = false
  let opened: CodeHandle | null
  try {
    opened = await use(ETHEREUM_CODE, { proof })
  } catch (error) {
    throw new EthereumUnavailable('the Ethereum read failed', { cause: error })
  }
  if (opened === null) throw new EthereumUnavailable('no Ethereum node is set to answer')
  const handle = opened

  async function ask (fn: string, args: readonly unknown[]): Promise<unknown> {
    const read = handle[fn]
    if (typeof read !== 'function') throw new EthereumUnavailable(`the Ethereum node does not answer ${fn}`)
    let answer: unknown
    try {
      answer = await (read as (...given: unknown[]) => Promise<unknown>)(...args)
    } catch (error) {
      throw new EthereumUnavailable('the Ethereum read failed', { cause: error })
    }
    if (!isAnswer(answer)) throw new EthfsRefused('bad-answer', `${fn} did not answer in the shape the standard defines`)
    if (!answer.proven) unproven = true
    return answer.value
  }

  const head = await ask('blockNumber', [])
  if (typeof head !== 'number' || !Number.isSafeInteger(head) || head < 0) throw new EthfsRefused('bad-answer', 'the Ethereum node returned no block')
  const bytesOf = (value: unknown, what: string): Uint8Array => {
    if (!isBytes(value)) throw new EthfsRefused('bad-answer', `${what} did not answer with bytes`)
    return value
  }
  const reader: EthfsReader = {
    async call (transaction, block) {
      const answer = await ask('call', [{ to: transaction.to, data: transaction.data }, block, { ccipRead: false }])
      const { data, revert } = (typeof answer === 'object' && answer !== null ? answer : {}) as { data?: unknown, revert?: unknown }
      return isBytes(data) ? { data, revert: null } : { data: null, revert: isBytes(revert) ? revert : null }
    },
    async getCode (address, block) {
      return bytesOf(await ask('getCode', [address, block]), `getCode for ${address}`)
    },
    async getStorageAt (address, slot, block) {
      return bytesOf(await ask('getStorageAt', [address, slot, block]), `getStorageAt for ${address}`)
    }
  }
  const chainId = async (): Promise<number> => {
    const id = await ask('chainId', [])
    if (typeof id !== 'number' || !Number.isSafeInteger(id) || id < 1) throw new EthfsRefused('bad-answer', 'the Ethereum node returned no chain id')
    return id
  }
  return { reader, block: `0x${head.toString(16)}`, proven: () => !unproven, chainId }
}
