// The money functions of the Ethereum Crypto as the browser calls them, over a fake network: one handle for each code, and `proof` answered as the router answers it.
import type { IntegrationCallContext, OrivonUse, UseOptions } from '../../../../../contracts/index.js'
import { createChainReader } from '../../net.js'
import { createEthRules } from '../../provider.js'

export const PAYEE = '0x3535353535353535353535353535353535353535'
export const PAYER = '0x9d8A62f656a8d1615C1294fd71e9CFb3E4855A4F'
export const GWEI = 1_000_000_000n
export const USDC = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'
export const USDC_SEPOLIA = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238'
export const FROM = { path: 'm/44\'/60\'/0\'/0/0', scheme: 'secp256k1-ecdsa', address: PAYER }

export const hex = (value: bigint): string => `0x${value.toString(16)}`
export const word = (value: bigint): Uint8Array => Uint8Array.from(Buffer.from(value.toString(16).padStart(64, '0'), 'hex'))

export type Answer = (args: readonly unknown[]) => unknown

export interface Chain {
  /** The answer of each function by name; an absent one fails as a node that cannot be reached. */
  readonly answers: Record<string, Answer>
  /** Whether the node says it checked what it answered; a read asked `only` of a node that does not fails. */
  proves: boolean
  /** Set for a node that marks an answer of "no such thing" as proven, which nothing can check. */
  provesAbsence?: boolean
  /** The functions the node answers with no proof though it proves the others: history older than it can check. */
  readonly unchecked: Set<string>
  /** Codes `use` answers null for. */
  readonly missing: Set<string>
  /** What a code answers in place of `answers`: the nodes of another network. */
  readonly of: Record<string, Record<string, Answer>>
  readonly calls: Array<{ readonly code: string, readonly fn: string, readonly args: readonly unknown[] }>
}

/** Mainnet with a 30 gwei gas price and a 2 gwei tip, so a payment is signed at a cap of 58 gwei. */
export function chain (answers: Record<string, Answer> = {}): Chain {
  return {
    proves: true,
    unchecked: new Set(),
    missing: new Set(),
    of: {},
    calls: [],
    answers: {
      chainId: () => 1,
      gasPrice: () => hex(30n * GWEI),
      maxPriorityFeePerGas: () => hex(2n * GWEI),
      getTransactionCount: () => 5,
      getBalance: () => hex(10n ** 18n),
      estimateGas: () => 21_000,
      getCode: () => new Uint8Array(),
      ...answers
    }
  }
}

export const CAP = 58n * GWEI

export function moneyOver (world: Chain): (fn: string, ...args: unknown[]) => Promise<unknown> {
  const rules = createEthRules({ reader: createChainReader(() => 0), sepolia: createChainReader(() => 0, 'SEPOLIA_NET_0_1_READONLY') })
  const use = (async (code: string, options?: UseOptions) => {
    if (world.missing.has(code)) return null
    return new Proxy({}, {
      get: (_target, name) => name === 'then' ? undefined : async (...args: unknown[]) => {
        world.calls.push({ code, fn: String(name), args })
        const answer = (world.of[code] ?? world.answers)[String(name)]
        if (answer === undefined) throw new Error(`no answer for ${String(name)}`)
        const value = await answer(args)
        if (options?.proof === undefined) return value
        // As a real node: nothing it could check says that a transaction does not exist.
        const proven = world.proves && (value !== null || world.provesAbsence === true) && !world.unchecked.has(String(name))
        if (options.proof === 'only' && !proven) throw new Error('no provider proves')
        return { value, proven }
      }
    })
  }) as unknown as OrivonUse
  const context = { depth: 1, deadlineAt: Number.POSITIVE_INFINITY, signal: new AbortController().signal, use, progress: () => {}, prove: () => {} } as unknown as IntegrationCallContext
  return async (fn, ...args) => await (rules[fn] as (context: IntegrationCallContext, ...given: unknown[]) => unknown)(context, ...args)
}
