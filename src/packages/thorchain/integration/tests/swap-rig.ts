// The codes the swap uses, answered from memory: the THORNode stand-in of core's tests spelled as the standard spells it, and two chains that show only what a test puts there.
import { createNode, LIMITS, NOW, ROUTER } from '../../../../payments/facilitators/tests/thorchain-support.js'
import type { Node } from '../../../../payments/facilitators/tests/thorchain-support.js'
import type { IntegrationCallContext, IntegrationImplementation } from '../../../../contracts/index.js'
import { BTC_READ_CODE, ETH_READ_CODE, THORNODE_CODE } from '../declaration.js'
import { createSwapRow } from '../swap-row.js'
import type { DepositStatus, OutTx, SwapQuoteRequest } from '../thornode.js'

export { LIMITS, NOW, ROUTER }

export interface Chains {
  chainId: number
  /** Code at an address, lower case; the router has code unless a test takes it away. */
  readonly code: Map<string, Uint8Array>
  codeFails: boolean
  /** Whether the Ethereum node says it checked what it answered. */
  proven: boolean
  readonly receipts: Map<string, unknown>
  readonly senders: Map<string, string>
  readonly bitcoin: Map<string, { readonly raw: Uint8Array, readonly confirmations: number }>
  status: DepositStatus | null
  /** Every call a code was asked, as `CODE.fn`. */
  readonly asked: string[]
}

const spelledVault = (vault: Node['vaults'][number]): unknown => ({ ...vault, gasRate: vault.gasRate?.toString() ?? null, outboundFee: vault.outboundFee?.toString() ?? null, dustThreshold: vault.dustThreshold?.toString() ?? null, agreedBy: [...vault.agreedBy] })

export const outTx = (chain: string, id: string, kind: OutTx['kind'] = 'out'): OutTx => ({ id: id.toUpperCase(), chain, toAddress: 'x', asset: 'x', amount: 1n, kind })

export function swapRig () {
  const node = createNode()
  const chains: Chains = { chainId: 1, code: new Map([[ROUTER.toLowerCase(), Uint8Array.of(1)]]), codeFails: false, proven: true, receipts: new Map(), senders: new Map(), bitcoin: new Map(), status: null, asked: [] }
  const clock = { now: NOW }
  const answers: Record<string, Record<string, (...args: any[]) => Promise<unknown>>> = {
    [THORNODE_CODE]: {
      quote: async (asked: { fromAsset: string, toAsset: string, amount: string, destination?: string }) => {
        const request: SwapQuoteRequest = { from: asked.fromAsset, to: asked.toAsset, amount: BigInt(asked.amount), ...(asked.destination === undefined ? {} : { destination: asked.destination }) }
        const quote = await node.reads.quote(request)
        const text = (value: bigint | null): string | null => value === null ? null : String(value)
        return {
          ...quote,
          expectedAmountOut: String(quote.expectedAmountOut),
          fees: { ...quote.fees, affiliate: String(quote.fees.affiliate), outbound: String(quote.fees.outbound), liquidity: String(quote.fees.liquidity), total: String(quote.fees.total) },
          dustThreshold: text(quote.dustThreshold), recommendedMinAmountIn: text(quote.recommendedMinAmountIn), recommendedGasRate: text(quote.recommendedGasRate)
        }
      },
      inboundAddresses: async () => (await node.reads.inboundAddresses()).map(spelledVault),
      depositStatus: async () => chains.status === null ? null : { ...chains.status, outTxs: chains.status.outTxs.map((out) => ({ ...out, amount: String(out.amount) })) }
    },
    [ETH_READ_CODE]: {
      chainId: async () => chains.chainId,
      getCode: async (address: string) => { if (chains.codeFails) throw new Error('down'); return chains.code.get(address.toLowerCase()) ?? new Uint8Array() },
      getTransactionReceipt: async (txid: string) => chains.receipts.get(txid) ?? null,
      getTransaction: async (txid: string) => chains.senders.has(txid) ? { from: chains.senders.get(txid) } : null
    },
    [BTC_READ_CODE]: { getTransaction: async (txid: string) => chains.bitcoin.get(txid) ?? null }
  }
  const context = {
    depth: 1, deadlineAt: NOW + 30_000, signal: new AbortController().signal, progress: () => {}, prove: () => {},
    use: (async (code: string, options?: { proof?: string }) => Object.fromEntries(Object.entries(answers[code] ?? {}).map(([fn, run]) => [fn, async (...args: unknown[]) => {
      chains.asked.push(`${code}.${fn}`)
      const value = await run(...args)
      return options?.proof === undefined ? value : { value, proven: chains.proven }
    }]))) as unknown as IntegrationCallContext['use']
  }
  const refusal = (reason: string): Error => Object.assign(new Error(reason), { code: 'invalid' })
  const row: IntegrationImplementation = createSwapRow({ refusal }, { now: () => clock.now })
  const call = async <T = any>(fn: string, ...args: unknown[]): Promise<T> => await (row[fn] as (...given: unknown[]) => Promise<T>)(context, ...args)
  return { node, chains, clock, call }
}
