import { bytesToHex, hexToBytes } from 'viem'
import type { Address, Hex } from 'viem'
import { ChainError, MAX_LOG_SPAN } from './chain.js'
import type { Block, Chain, Log, LogFilter, Transaction } from './chain.js'
import { OLD_WINDOW } from './tail.js'

// The reads of the resolver as one call of the standard Ethereum read code makes them, through the nodes the person ordered: the handles a call's `use` gives, each
// asked for the proof it needs, and the proof held to what each read can show.
//
// - State (`latest`, `call`, `getStorageAt`) and a transaction of the newest blocks are asked `'only'`: a node whose answer is not proven is passed over by the
//   browser, and when no node proves, the read fails and so does the lookup.
// - A log query is never marked proven (a server names which blocks hold a log), so the logs of the newest blocks are listed with `'with'` and each log is held proven
//   only when the receipt of its transaction, asked `'only'`, holds it at the block the log names. A log that no proven receipt holds fails the read: it is never dropped
//   and never counted. That a block holds no log at all is the node's word, as it always was.
// - History older than the newest blocks reaches no proof. `servers` asks for it with `'with'`, and what it returns is the answering node's word.
//   A range refused `limit` is narrowed by the caller (`tail.ts`), so this file reads no bound of the node.

/** One function of a handle `use` gave. */
type Read = (...args: unknown[]) => Promise<unknown>

/** What `use` hands back for a code: its functions, which resolve `{ value, proven, block? }` for a call that asked for proof. */
export type Handle = Readonly<Record<string, Read | undefined>>

/** The Ethereum read code asked twice, once for each kind of proof this resolver needs. */
export interface ProofReads {
  /** Asked with `proof: 'only'`: every answer it gives is proven. */
  readonly proven: Handle
  /** Asked with `proof: 'with'`: an answer comes with whether it was proven, and a log query may be answered by a server for history nothing proves. */
  readonly reported: Handle
}

interface Answer { readonly value: unknown, readonly proven: boolean, readonly block?: number }

/** A server's rate limit, in the words it uses, as `chain.ts` reads one. */
const RATE_LIMITED = /rate.?limit|too many requests|\b429\b|\b1015\b/i

const quantity = (value: number): string => `0x${value.toString(16)}`
const lower = (value: string): string => value.toLowerCase()

/** How a failed read is told to the resolver: by the code `use` rejected with, and by whether the call it served has ended. */
function failureOf (error: unknown, signal: AbortSignal | undefined): ChainError {
  if (error instanceof ChainError) return error
  const code = typeof error === 'object' && error !== null && 'code' in error ? (error as { code: unknown }).code : undefined
  const message = error instanceof Error ? error.message : String((error as { message?: unknown } | null)?.message ?? 'the node refused')
  if (signal?.aborted === true || code === 'closed') return new ChainError('abandoned', message, { cause: error })
  if (code === 'limit') return new ChainError('limit', message, { cause: error })
  if (code === 'invalid') return new ChainError('invalid', message, { cause: error })
  if (RATE_LIMITED.test(message)) return new ChainError('rateLimited', message, { cause: error })
  return new ChainError('unavailable', message, { cause: error })
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

function answerOf (reply: unknown): Answer {
  if (!isObject(reply) || typeof reply['proven'] !== 'boolean' || !('value' in reply)) throw new ChainError('badAnswer', 'a read that came back with no word on its proof')
  return reply as unknown as Answer
}

function bytesOfValue (value: unknown): Hex {
  if (!(value instanceof Uint8Array)) throw new ChainError('badAnswer', 'bytes that are not bytes')
  return bytesToHex(value)
}

function numberOf (value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw new ChainError('badAnswer', 'a number that is not a natural number')
  return value
}

function logOf (raw: unknown): Log {
  if (!isObject(raw) || !Array.isArray(raw['topics']) || typeof raw['address'] !== 'string') throw new ChainError('badAnswer', 'a log that is not a log')
  return {
    address: raw['address'],
    topics: (raw['topics'] as unknown[]).map(String),
    data: bytesOfValue(raw['data']),
    blockNumber: numberOf(raw['blockNumber']),
    transactionHash: String(raw['transactionHash']),
    logIndex: numberOf(raw['logIndex']),
    removed: raw['removed'] === true
  }
}

function transactionOf (raw: unknown): Transaction | null {
  if (raw === null || raw === undefined) return null
  if (!isObject(raw)) throw new ChainError('badAnswer', 'a transaction that is not a transaction')
  return {
    hash: String(raw['hash']),
    blockNumber: raw['blockNumber'] === null || raw['blockNumber'] === undefined ? null : numberOf(raw['blockNumber']),
    from: String(raw['from']),
    to: raw['to'] === null || raw['to'] === undefined ? null : String(raw['to']),
    input: bytesOfValue(raw['input'])
  }
}

/** Whether the proven receipt's log `held` is the log `log` the node listed: the same contract, topics and data, at the same block. */
function holds (held: unknown, log: Log): boolean {
  if (!isObject(held) || !Array.isArray(held['topics'])) return false
  const topics = (held['topics'] as unknown[]).map((topic) => lower(String(topic)))
  return lower(String(held['address'])) === lower(log.address) && held['blockNumber'] === log.blockNumber && topics.length === log.topics.length && topics.every((topic, index) => topic === lower(log.topics[index] ?? ''))
    && held['data'] instanceof Uint8Array && bytesToHex(held['data']) === lower(log.data)
}

/**
 * The `Chain` of one lookup over the two handles of its call. Make one for each call: a read made through a handle is a read of the call that made the handle, and it
 * ends with that call.
 * @param options.signal fires when the call ends; a read that fails after it failed because the call went, and says so (`abandoned`)
 */
export function useChain (reads: ProofReads, options: { readonly signal?: AbortSignal | undefined } = {}): Chain {
  const { signal } = options
  const ask = async (handle: Handle, fn: string, args: readonly unknown[]): Promise<Answer> => {
    const read = handle[fn]
    if (read === undefined) throw new ChainError('unavailable', `the Ethereum node code does not answer ${fn}`)
    try {
      return answerOf(await read(...args))
    } catch (error) {
      throw failureOf(error, signal)
    }
  }
  /** A read whose answer is proven (it was asked `'only'`): anything else is no answer. */
  const provenValue = async (fn: string, args: readonly unknown[]): Promise<unknown> => {
    const answer = await ask(reads.proven, fn, args)
    if (!answer.proven) throw new ChainError('badAnswer', `a read of ${fn} that was not proven was taken for one that was`)
    return answer.value
  }

  /** Each receipt asked of a node that proves it, by lower-case transaction hash, as the read that asks for it. */
  const receipts = new Map<string, Promise<unknown>>()
  const receiptOf = async (hash: string): Promise<unknown> => {
    const key = lower(hash)
    let read = receipts.get(key)
    if (read === undefined) {
      read = provenValue('getTransactionReceipt', [hash])
      receipts.set(key, read)
    }
    return await read
  }

  const logFilter = (filter: LogFilter): Record<string, unknown> => ({
    fromBlock: quantity(filter.fromBlock),
    toBlock: quantity(filter.toBlock),
    ...(filter.address === undefined ? {} : { address: Array.isArray(filter.address) ? filter.address : [filter.address] }),
    ...(filter.topics === undefined ? {} : { topics: filter.topics })
  })

  const listed = async (filter: LogFilter, maxSpan: number): Promise<Log[]> => {
    if (filter.toBlock - filter.fromBlock + 1 > maxSpan) throw new ChainError('limit', `a log range of more than ${String(maxSpan)} blocks`)
    const answer = await ask(reads.reported, 'getLogs', [logFilter(filter)])
    if (!Array.isArray(answer.value)) throw new ChainError('badAnswer', 'logs are not a list')
    return answer.value.map(logOf)
  }

  /** The logs of the newest blocks: listed by any node, and held only when the receipt of each one's transaction, from a node that proves it, holds it. */
  const checkedLogs = async (filter: LogFilter): Promise<Log[]> => {
    const found = await listed(filter, MAX_LOG_SPAN)
    const hashes = [...new Set(found.map((log) => lower(log.transactionHash)))]
    const proven = new Map(await Promise.all(hashes.map(async (hash) => [hash, await receiptOf(hash)] as const)))
    for (const log of found) {
      const receipt = proven.get(lower(log.transactionHash))
      const held = isObject(receipt) && receipt['blockNumber'] === log.blockNumber && Array.isArray(receipt['logs']) && receipt['logs'].some((each) => holds(each, log))
      if (!held) throw new ChainError('badAnswer', 'a log that no proven receipt holds')
    }
    return found
  }

  const main: Chain = {
    latest: async (): Promise<Block> => {
      const block = await provenValue('getBlock', ['latest'])
      if (!isObject(block)) throw new ChainError('badAnswer', 'the node returned no verified block')
      return { number: numberOf(block['number']), hash: String(block['hash']) }
    },
    call: async (to: Address, data: Hex, block: number) => {
      const result = await provenValue('call', [{ to, data: hexToBytes(data) }, quantity(block), { ccipRead: false }])
      if (!isObject(result)) throw new ChainError('badAnswer', 'a call that answered nothing')
      if (result['offchainLookup'] !== null && result['offchainLookup'] !== undefined) throw new ChainError('badAnswer', 'a call that asked for an offchain lookup')
      return {
        data: result['data'] === null || result['data'] === undefined ? null : bytesOfValue(result['data']),
        revert: result['revert'] === null || result['revert'] === undefined ? null : bytesOfValue(result['revert'])
      }
    },
    getLogs: checkedLogs,
    getCode: async (address: Address, block: number): Promise<Hex> => bytesOfValue(await provenValue('getCode', [address, quantity(block)])),
    getStorageAt: async (address: Address, slot: Hex, block: number): Promise<Hex> => bytesOfValue(await provenValue('getStorageAt', [address, slot, quantity(block)])),
    getTransaction: async (hash) => {
      const found = transactionOf(await provenValue('getTransaction', [hash]))
      // A node that answers another transaction than the one asked is not read.
      if (found !== null && lower(found.hash) !== lower(hash)) throw new ChainError('badAnswer', 'the node answered another transaction than the one asked')
      return found
    }
  }
  const servers: Chain = {
    ...main,
    getLogs: async (filter) => await listed(filter, OLD_WINDOW),
    getTransaction: async (hash) => {
      const found = transactionOf((await ask(reads.reported, 'getTransaction', [hash])).value)
      if (found !== null && lower(found.hash) !== lower(hash)) throw new ChainError('badAnswer', 'the node answered another transaction than the one asked')
      return found
    }
  }
  return { ...main, servers }
}
