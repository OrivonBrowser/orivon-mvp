// The functions of THORNODE_NET_0_1, over the operators the declaration names. A quote and a deposit's status come from the first operator that answers; the vaults are read from
// every operator and named only where all of them agree (`thornode-quorum.ts`, which is this page's to run: the check that keeps a deposit away from a vault one server made up).
// A THORNode learns the pair and the amount of every quote it is asked, and the destination, the refund address, the memo and the deposit's id once the person has paid. The page asks
// with its own `fetch`, which the browser holds to the servers of the declaration and sends out by the route of the page's origin, so nothing here chooses a route or checks whom a
// call serves: the browser does both for every network node. A request that is not well formed, and one the operators refuse, is a refusal (the asker reads `invalid`); every
// other failure is thrown, which the browser reads as the node being unable to answer. Where the operators differ on the vault of a chain the build pays, the page says so as a
// condition of its own, which stands until a read of the vaults finds them agreeing; the node still answers quotes while it does.
import type { IntegrationImplementation, OrivonIntegrationHost } from '../../../contracts/index.js'
import { ThornodeError } from '../../../payments/clients/thornode.js'
import type { DepositStatus, SwapQuote, SwapQuoteRequest, ThornodeCall, ThornodeFetch } from '../../../payments/clients/thornode.js'
import { THORNODE_OPERATORS } from '../../../payments/clients/thornode-operators.js'
import type { ThornodeOperator } from '../../../payments/clients/thornode-operators.js'
import { MIN_OPERATORS, createThornodeQuorum } from '../../../payments/clients/thornode-quorum.js'
import type { AgreedVault, ThornodeQuorum } from '../../../payments/clients/thornode-quorum.js'
import { THOR_CHAINS } from '../../../payments/facilitators/thorchain-assets.js'

/** The matter the page reports under while the operators name different vaults. */
export const VAULTS_CONDITION = 'vaults'
/** What the person reads of it, attributed to this node by name. */
export const VAULTS_WORDS = 'the operators name different vaults'

export interface ThornodeRowOptions {
  /** How a request leaves, the page's own `fetch` when none is given; the row makes every request one that follows no redirect. */
  readonly fetch?: ThornodeFetch
  /** The operators it asks, in order: a vault is named only when at least two of them, run by different parties, agree on it. */
  readonly operators?: readonly ThornodeOperator[]
  readonly now?: () => number
  /** Where a report finds which operator did not answer, and what each said of a vault they differ on. */
  readonly log?: (line: string) => void
}

/** A request that follows no redirect, whatever sends it: the server that moved is no operator to take a vault from. */
const unredirected = (send: ThornodeFetch): ThornodeFetch => async (url, init) => await send(url, { ...init, redirect: 'manual' })

const UNITS = /^\d{1,24}$/

const text = (units: bigint | null): string | null => units === null ? null : units.toString()

/** What the page is given of the call: when it is over and the signal that fires then. A call that names no deadline has none to give a server. */
const callOf = (context: { readonly signal: AbortSignal, readonly deadlineAt: number }): ThornodeCall =>
  Number.isFinite(context.deadlineAt) ? { signal: context.signal, deadlineAt: context.deadlineAt } : { signal: context.signal }

function requestOf (value: unknown): SwapQuoteRequest {
  const asked = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>
  const { fromAsset, toAsset, amount, destination, refundAddress, toleranceBps } = asked
  if (typeof fromAsset !== 'string' || typeof toAsset !== 'string' || typeof amount !== 'string' || !UNITS.test(amount)) throw new ThornodeError('invalid', 'not a quote request')
  return {
    from: fromAsset,
    to: toAsset,
    amount: BigInt(amount),
    ...(typeof destination === 'string' && { destination }),
    ...(typeof refundAddress === 'string' && { refundAddress }),
    ...(typeof toleranceBps === 'number' && { toleranceBps })
  }
}

const quoteResult = (quote: SwapQuote): unknown => ({
  expectedAmountOut: quote.expectedAmountOut.toString(),
  fees: {
    asset: quote.fees.asset,
    affiliate: quote.fees.affiliate.toString(),
    outbound: quote.fees.outbound.toString(),
    liquidity: quote.fees.liquidity.toString(),
    total: quote.fees.total.toString(),
    slippageBps: quote.fees.slippageBps,
    totalBps: quote.fees.totalBps
  },
  expiresAt: quote.expiresAt,
  inboundAddress: quote.inboundAddress,
  router: quote.router,
  memo: quote.memo,
  dustThreshold: text(quote.dustThreshold),
  recommendedMinAmountIn: text(quote.recommendedMinAmountIn),
  recommendedGasRate: text(quote.recommendedGasRate),
  gasRateUnits: quote.gasRateUnits,
  inboundConfirmationSeconds: quote.inboundConfirmationSeconds,
  outboundDelaySeconds: quote.outboundDelaySeconds,
  totalSwapSeconds: quote.totalSwapSeconds
})

const vaultResult = (vault: AgreedVault): unknown => ({ ...vault, gasRate: text(vault.gasRate), outboundFee: text(vault.outboundFee), dustThreshold: text(vault.dustThreshold) })

const statusResult = (status: DepositStatus | null): unknown => status === null
  ? null
  : {
      ...status,
      plannedOutTxs: status.plannedOutTxs.map((out) => ({ ...out, amount: out.amount.toString() })),
      outTxs: status.outTxs.map((out) => ({ ...out, amount: out.amount.toString() }))
    }

/** Whether the operators name no common vault for a chain the build pays. A chain it never pays is no matter of theirs. */
const differOnAPaidChain = (vaults: readonly AgreedVault[]): boolean =>
  vaults.some((vault) => THOR_CHAINS.some((chain) => chain === vault.chain) && vault.agreedBy.length < MIN_OPERATORS)

export function createThornodeRow (host: Pick<OrivonIntegrationHost, 'refusal' | 'condition'>, options: ThornodeRowOptions = {}): IntegrationImplementation {
  const client: ThornodeQuorum = createThornodeQuorum({
    fetch: unredirected(options.fetch ?? (async (url, init) => await globalThis.fetch(url, init))),
    operators: options.operators ?? THORNODE_OPERATORS,
    ...(options.now === undefined ? {} : { now: options.now }),
    ...(options.log === undefined ? {} : { log: options.log })
  })

  /** A refusal ends the walk; any other failure is the node being unable to answer. */
  const asked = async <T>(read: Promise<T>): Promise<T> => await read.catch((error: unknown) => {
    if (error instanceof ThornodeError && error.failure === 'invalid') throw host.refusal('the operators refused the request')
    throw error instanceof Error ? error : new Error(String(error))
  })

  return {
    quote: async (context, request) => await asked((async () => quoteResult(await client.quote(requestOf(request), callOf(context))))()),
    inboundAddresses: async (context) => await asked((async () => {
      const vaults = await client.inboundAddresses(callOf(context))
      host.condition(VAULTS_CONDITION, differOnAPaidChain(vaults) ? VAULTS_WORDS : undefined)
      return vaults.map(vaultResult)
    })()),
    depositStatus: async (context, hash) => await asked((async () => statusResult(await client.depositStatus(hash as string, callOf(context))))())
  }
}
