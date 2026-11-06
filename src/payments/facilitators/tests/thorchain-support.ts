// A THORNode in memory for the tests of the THORChain facilitator and its executor: it prices a swap by a rate with some slippage that
// grows with the size, records every request, and can be made to lie about the memo, the router, the vault or the pauses.
import type { SwapQuote, SwapQuoteRequest } from '../../clients/thornode.js'
import { ThornodeError } from '../../clients/thornode.js'
import type { AgreedVault } from '../../clients/thornode-quorum.js'
import type { ThorchainDeps, ThornodeReads } from '../thorchain.js'
import { swapMemo } from '../thorchain-memo.js'
import { thorAssetOf } from '../thorchain-assets.js'

export const NOW = 1_800_000_000_000
export const LIMITS = { maxQuoteLifetimeMs: 600_000 }
export const BTC_VAULT = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4'
export const ETH_VAULT = '0x4444444444444444444444444444444444444444'
export const ROUTER = '0xD37BbE5744D730a1d98d8DC97c42F0Ca46aD7146'
export const BTC_DESTINATION = 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq'
export const ETH_DESTINATION = '0x2222222222222222222222222222222222222222'
export const OWN_BTC = 'bc1qrp33g0q5c5txsp9arysrx4k6zdkfs4nce4xj0gdcccefvpysxf3qccfmv3'
export const USDC = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'

/** THORChain units out for each unit in, by the notation of what comes out; the pools' depth, in the units of the input. */
const RATES: Readonly<Record<string, bigint>> = { 'ETH.ETH': 25n, 'ETH.USDC': 100_000n, 'BTC.BTC': 1n }
const POOL = 1_000_000_000_000n

export interface Node {
  /** Every quote request, in order. */
  readonly quotes: SwapQuoteRequest[]
  inbound: number
  vaults: AgreedVault[]
  /** Changes the quote the node gives. */
  shape: (quote: SwapQuote, request: SwapQuoteRequest) => SwapQuote
  down: boolean
  reads: ThornodeReads
}

/** A vault two operators named, unless `over` says otherwise. */
export const vault = (chain: 'BTC' | 'ETH', over: Partial<AgreedVault> = {}): AgreedVault => ({
  chain,
  address: chain === 'BTC' ? BTC_VAULT : ETH_VAULT,
  router: chain === 'ETH' ? ROUTER : null,
  halted: false,
  globalTradingPaused: false,
  chainTradingPaused: false,
  chainLpActionsPaused: false,
  gasRate: chain === 'BTC' ? 3n : 15n,
  gasRateUnits: chain === 'BTC' ? 'satsperbyte' : 'gwei',
  outboundFee: 1000n,
  dustThreshold: chain === 'BTC' ? 1000n : 1000n,
  agreedBy: ['First', 'Second'],
  ...over
})

/** The rate is a ratio of THORChain units whatever the pair: the tests care about the shape of an answer, not the price. */
function rateOf (request: SwapQuoteRequest): bigint {
  const key = request.to.startsWith('ETH.USDC') ? 'ETH.USDC' : request.to
  const base = RATES[key] ?? 1n
  return request.from.startsWith('ETH.USDC') ? 1n : request.from === 'ETH.ETH' && request.to === 'BTC.BTC' ? 1n : base
}

export function createNode (): Node {
  const node: Node = {
    quotes: [],
    inbound: 0,
    vaults: [vault('BTC'), vault('ETH')],
    shape: (quote) => quote,
    down: false,
    reads: {
      async quote (request) {
        node.quotes.push(request)
        if (node.down) throw new ThornodeError('unavailable', 'the node is down')
        const gross = request.amount * rateOf(request)
        const out = gross - gross * request.amount / POOL - gross / 200n
        const from = request.from.startsWith('BTC') ? 'BTC' : 'ETH'
        const vaultOf = node.vaults.find((entry) => entry.chain === from)
        const destination = request.destination
        const to = thorAssetOf(request.to === 'BTC.BTC' ? { code: 'BTC_0_1', asset: 'BTC' } : { code: 'ETH_0_1', asset: request.to === 'ETH.ETH' ? 'ETH' : 'USDC' })
        const quote: SwapQuote = {
          expectedAmountOut: out,
          fees: { asset: request.to, affiliate: 0n, outbound: gross / 400n, liquidity: gross / 400n, total: gross / 200n, slippageBps: 2, totalBps: 50 },
          expiresAt: NOW + 900_000,
          inboundAddress: vaultOf?.address ?? null,
          router: from === 'ETH' ? ROUTER : null,
          memo: destination === undefined || to === undefined ? null : swapMemo(to, destination, out * 99n / 100n),
          dustThreshold: 10_000n,
          recommendedMinAmountIn: 26_000n,
          recommendedGasRate: 3n,
          gasRateUnits: 'satsperbyte',
          inboundConfirmationSeconds: 600,
          outboundDelaySeconds: 24,
          totalSwapSeconds: 630
        }
        return node.shape(quote, request)
      },
      async inboundAddresses () {
        node.inbound += 1
        if (node.down) throw new ThornodeError('unavailable', 'the node is down')
        return node.vaults
      }
    }
  }
  return node
}

export function deps (node: Node, over: Partial<ThorchainDeps> = {}): ThorchainDeps {
  return {
    now: () => NOW,
    receiptsProvable: () => true,
    ethereumChain: async () => 1,
    ethereumFees: async () => ({ maxFeePerGas: 30_000_000_000n, maxPriorityFeePerGas: 1_000_000_000n }),
    bitcoinFeeRate: async () => 10,
    bitcoinNetwork: 'mainnet',
    thornode: node.reads,
    code: async () => new Uint8Array(),
    ...over
  }
}
