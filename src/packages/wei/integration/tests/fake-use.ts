// The Ethereum read code as a call's `use` gives it, answering one call from a table of replies by their calldata.
import { bytesToHex, hexToBytes } from 'viem'
import type { Hex } from 'viem'
import type { IntegrationCallContext } from '../../../../contracts/index.js'

export interface FakeNode {
  readonly context: IntegrationCallContext
  /** Every read asked, with its proof word. */
  readonly asked: Array<{ readonly fn: string, readonly proof: string, readonly args: readonly unknown[] }>
  readonly proofs: number[]
}

export interface FakeOptions {
  readonly proven?: boolean
  /** No node answers the code at all. */
  readonly none?: boolean
  readonly fail?: 'getBlock' | 'call'
  readonly revert?: boolean
}

export const BLOCK = 26_000_000

export function fakeNode (replies: Readonly<Record<string, Hex>>, options: FakeOptions = {}): FakeNode {
  const asked: FakeNode['asked'] = []
  const proofs: number[] = []
  const proven = options.proven ?? true
  const use = async (_code: string, asking?: { proof?: string }): Promise<unknown> => {
    if (options.none === true) return null
    const answer = (fn: string, value: (args: unknown[]) => unknown) => async (...args: unknown[]): Promise<unknown> => {
      asked.push({ fn, proof: asking?.proof ?? 'none', args })
      if (options.fail === fn) throw Object.assign(new Error(`the node did not answer ${fn}`), { code: 'unavailable' })
      return { proven, value: value(args) }
    }
    return {
      getBlock: answer('getBlock', () => ({ number: BLOCK })),
      call: answer('call', ([tx]) => {
        const data = bytesToHex((tx as { data: Uint8Array }).data)
        const reply = replies[data]
        if (options.revert === true || reply === undefined) return { data: null, revert: new Uint8Array(0), offchainLookup: null }
        return { data: hexToBytes(reply), revert: null, offchainLookup: null }
      })
    }
  }
  const context = { depth: 1, deadlineAt: Infinity, signal: new AbortController().signal, progress: () => {}, prove: (block?: number) => { proofs.push(block ?? 0) }, use } as unknown as IntegrationCallContext
  return { context, asked, proofs }
}
