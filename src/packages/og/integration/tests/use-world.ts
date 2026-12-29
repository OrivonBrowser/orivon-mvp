import { bytesToHex, hexToBytes } from 'viem'
import type { Hex } from 'viem'
import type { IntegrationCallContext } from '../../../../contracts/index.js'
import type { Eip1193Provider } from '../../../../protocols/resolution/eth-net-selection.js'
import { ChainError } from '../chain.js'

// The Ethereum read code as a call's `use` gives it, answered by a fake node of a world: a handle asked `'only'` answers every read proven except the logs, which no node
// proves, and a handle asked `'with'` says for each answer whether it was proven.

export interface UseAsk { readonly code: string, readonly proof: string, readonly fn: string }

export interface FakeUse {
  readonly use: IntegrationCallContext['use']
  readonly asked: UseAsk[]
}

const numberOf = (value: unknown): number => Number(BigInt(String(value)))
const bytesOf = (value: unknown): Uint8Array => hexToBytes(String(value) as Hex)

/** An error as a call's `use` rejects: a plain error with the code the browser gave it. */
function rejection (error: unknown): Error {
  if (!(error instanceof ChainError)) return error instanceof Error ? error : new Error(String(error))
  const code = error.reason === 'limit' ? 'limit' : error.reason === 'invalid' ? 'invalid' : 'unavailable'
  return Object.assign(new Error(error.message), { code })
}

function logOf (raw: Record<string, unknown>): Record<string, unknown> {
  return { address: raw['address'], topics: raw['topics'], data: bytesOf(raw['data']), blockNumber: numberOf(raw['blockNumber']), transactionHash: raw['transactionHash'], logIndex: numberOf(raw['logIndex']), removed: raw['removed'] === true }
}

/** @param options.proves false for a run where no node proves any answer, so a read asked `'only'` is never answered */
export function fakeUse (provider: Eip1193Provider, options: { proves?: boolean } = {}): FakeUse {
  const asked: UseAsk[] = []
  const ask = async (method: string, params: unknown[]): Promise<unknown> => {
    try {
      return await provider.request({ method, params })
    } catch (error) {
      throw rejection(error)
    }
  }
  const reads: Record<string, (args: unknown[]) => Promise<unknown>> = {
    getBlock: async ([tag]) => {
      const block = await ask('eth_getBlockByNumber', [tag, false]) as Record<string, unknown>
      return { number: numberOf(block['number']), hash: block['hash'] }
    },
    call: async ([tx, block]) => {
      const { to, data } = tx as { to: string, data: Uint8Array }
      try {
        const out = await ask('eth_call', [{ to, data: bytesToHex(data) }, block])
        return { data: bytesOf(out), revert: null, offchainLookup: null }
      } catch (error) {
        if ((error as { code?: unknown }).code === 3) return { data: null, revert: new Uint8Array(0), offchainLookup: null }
        throw error
      }
    },
    getStorageAt: async (args) => bytesOf(await ask('eth_getStorageAt', args)),
    getCode: async (args) => bytesOf(await ask('eth_getCode', args)),
    getTransaction: async ([hash]) => {
      const raw = await ask('eth_getTransactionByHash', [hash]) as Record<string, unknown> | null
      return raw === null ? null : { hash: raw['hash'], blockNumber: raw['blockNumber'] === null ? null : numberOf(raw['blockNumber']), from: raw['from'], to: raw['to'], input: bytesOf(raw['input']) }
    },
    getTransactionReceipt: async ([hash]) => {
      const raw = await ask('eth_getTransactionReceipt', [hash]) as { blockNumber: string, logs: Record<string, unknown>[] } | null
      return raw === null ? null : { blockNumber: numberOf(raw.blockNumber), logs: raw.logs.map((log) => ({ address: log['address'], topics: log['topics'], data: bytesOf(log['data']), blockNumber: numberOf(log['blockNumber']) })) }
    },
    getLogs: async ([filter]) => ((await ask('eth_getLogs', [filter])) as Record<string, unknown>[]).map(logOf)
  }
  const use = (async (code: string, asking?: { proof?: string }) => {
    const proof = asking?.proof ?? 'none'
    return Object.fromEntries(Object.entries(reads).map(([fn, read]) => [fn, async (...args: unknown[]) => {
      asked.push({ code, proof, fn })
      if (proof === 'only' && (options.proves === false || fn === 'getLogs')) throw Object.assign(new Error(`no node proves ${fn}`), { code: 'unavailable' })
      return { value: await read(args), proven: proof === 'only' || (options.proves !== false && fn !== 'getLogs') }
    }]))
  }) as unknown as IntegrationCallContext['use']
  return { use, asked }
}

/** The context of a call that has no other limit than the budget the resolver sets itself. */
export function contextOf (use: IntegrationCallContext['use'], signal: AbortSignal = new AbortController().signal): IntegrationCallContext {
  return { use, signal, deadlineAt: Number.MAX_SAFE_INTEGER, progress: () => {} } as unknown as IntegrationCallContext
}
