// A Web3Chain and a Web3Names that answer from tables, so the client runs against small contracts written in the tests and against
// answers recorded from Ethereum. A call nothing knows rejects `unavailable`, which a test sees as a failure naming the call.

import { toHex } from '../bytes.js'
import { ChainError, type Web3Chain } from '../chain.js'
import type { NameRecords, Web3Names } from '../names.js'

export type Answer = { readonly data: Uint8Array } | { readonly revert: Uint8Array }
export interface CallInfo {
  readonly block: number
  readonly signal: AbortSignal | undefined
}
export type Contract = (data: Uint8Array, call: CallInfo) => Answer | Uint8Array | Promise<Answer | Uint8Array>

export interface LogEntry {
  readonly method: 'call' | 'getCode' | 'block'
  readonly block?: number
  readonly to?: string
  readonly data?: string
}

export type FakeChain = Web3Chain & {
  readonly log: LogEntry[]
  calls: () => LogEntry[]
  setBlock: (block: number) => void
}

export interface FakeChainOptions {
  readonly block?: number
  /** Contracts by address; each has code and answers a call by its calldata. */
  readonly contracts?: Record<string, Contract>
  /** Addresses that have code and no contract to call. */
  readonly code?: readonly string[]
}

export function fakeChain (options: FakeChainOptions = {}): FakeChain {
  let block = options.block ?? 1_000_000
  const log: LogEntry[] = []
  const contracts = new Map(Object.entries(options.contracts ?? {}).map(([address, contract]) => [address.toLowerCase(), contract]))
  const code = new Set((options.code ?? []).map((address) => address.toLowerCase()))
  return {
    log,
    calls: () => log.filter((entry) => entry.method === 'call'),
    setBlock: (next) => { block = next },
    block: () => {
      log.push({ method: 'block' })
      return Promise.resolve(block)
    },
    getCode: ({ address, block: at }) => {
      log.push({ method: 'getCode', block: at, to: address })
      const key = address.toLowerCase()
      return Promise.resolve(contracts.has(key) || code.has(key) ? Uint8Array.of(0x60, 0x80) : new Uint8Array(0))
    },
    call: async ({ to, data, block: at, signal }) => {
      log.push({ method: 'call', block: at, to: to.toLowerCase(), data: toHex(data) })
      const contract = contracts.get(to.toLowerCase())
      if (contract === undefined) throw new ChainError('unavailable', `no contract at ${to}`)
      const answer = await contract(data, { block: at, signal })
      return answer instanceof Uint8Array ? { data: answer } : answer
    }
  }
}

/** What a name stands for: its records, null for a name with no resolver, or `offchain` for a resolver that asks for an offchain lookup. */
export type NameTable = Record<string, NameRecords | null | 'offchain'>

export type FakeNames = Web3Names & { readonly asked: { readonly name: string, readonly block: number }[] }

export function fakeNames (table: NameTable): FakeNames {
  const asked: { name: string, block: number }[] = []
  return {
    asked,
    resolve: (name, query) => {
      asked.push({ name, block: query.block })
      const found = table[name]
      if (found === 'offchain') return Promise.reject(new ChainError('offchain', `${name} asked for an offchain lookup`))
      return Promise.resolve(found ?? null)
    }
  }
}
