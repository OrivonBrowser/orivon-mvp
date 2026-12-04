// THORNODE_NET_0_1 answered by the THORNode operators Orivon asks (Nine Realms and Liquify, as shipped) for the browser's own payments: a facilitator that
// swaps through THORChain reaches its service through this node and has no socket of its own. The vaults are read from every operator and
// named only where all of them agree (`thornode-quorum.ts`); a quote and a deposit's status come from the first that answers. A THORNode
// learns the pair and the amount of every quote it is asked, and the destination, the refund address, the memo and the deposit's id once the person has paid. A
// call made for a website on a tunnel of its own is answered only while the nodes may serve that tunnel's sites; an app the person
// routed through a tunnel is not answered, since this node would leave by its own route and not the app's.

import { fail } from '../../broker/errors.js'
import { ThornodeError } from '../../payments/clients/thornode.js'
import type { DepositStatus, SwapQuote, SwapQuoteRequest, ThornodeCall } from '../../payments/clients/thornode.js'
import type { ThornodeOperator } from '../../payments/clients/thornode-operators.js'
import { MIN_OPERATORS, createThornodeQuorum } from '../../payments/clients/thornode-quorum.js'
import type { AgreedVault, ThornodeQuorum } from '../../payments/clients/thornode-quorum.js'
import { THOR_CHAINS } from '../../payments/facilitators/thorchain-assets.js'
import { allowlisted } from '../../protocols/gateways/allowlisted-fetch.js'
import type { WebFetch } from '../../protocols/gateways/allowlisted-fetch.js'
import { failedWith, msLeft, servedBy } from '../standards/builtin-providers/environment.js'
import type { BuiltinEnvironment } from '../standards/builtin-providers/environment.js'
import type { CodeProvider, ProviderContext } from '../standards/standard-router.js'
import type { NodeReport } from './node-conditions.js'
import { checkServed } from './serve-check.js'
import type { ServeCheckDeps } from './serve-check.js'

export const THORNODE_PROVIDER_ID = 'builtin-thornode'
/** The name its route sign-in is made under: `local-node:thornode`. */
export const THORNODE_NODE_NAME = 'thornode'

export interface ThornodeNodeDeps extends BuiltinEnvironment, ServeCheckDeps {
  /** The node's own fetch (`createNodeFetch`): the only way it reaches the network. */
  readonly fetch: WebFetch
  /** The operators it asks, in order: a vault is named only when at least two of them, run by different parties, agree on it. */
  readonly operators: readonly ThornodeOperator[]
  /** Where a report finds which operator did not answer, and what each said of a vault they differ on; the console when absent. */
  readonly log?: (line: string) => void
  /** Told whether each call was answered or could not be, and whether the operators agreed on the vaults, for the row's health. */
  readonly report?: NodeReport
}

type Args = readonly unknown[]

const UNITS = /^\d{1,24}$/

const refused = (failure: ThornodeError['failure']): never => {
  if (failure === 'invalid') throw fail('invalid', 'the request was refused')
  return failedWith(failure)
}

const text = (units: bigint | null): string | null => units === null ? null : units.toString()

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

export function createThornodeProvider (deps: ThornodeNodeDeps): CodeProvider {
  const log = deps.log ?? ((line: string) => { console.warn(line) })
  const client: ThornodeQuorum = createThornodeQuorum({ fetch: allowlisted(deps.operators.map(({ endpoint }) => endpoint), deps.fetch, 'the THORChain node'), operators: deps.operators, now: deps.now, log })

  /** The answer, and what the row is told of it: `agreed` when the operators name the same vault for each chain the build pays (or the call asks no vault), `differed` when they do not. */
  async function answer (fn: string, args: Args, call: ThornodeCall): Promise<{ readonly value: unknown, readonly told: 'answered' | 'agreed' | 'differed' }> {
    switch (fn) {
      case 'quote': return { value: quoteResult(await client.quote(requestOf(args[0]), call)), told: 'answered' }
      case 'inboundAddresses': {
        const vaults = await client.inboundAddresses(call)
        return { value: vaults.map(vaultResult), told: vaults.some((vault) => THOR_CHAINS.some((chain) => chain === vault.chain) && vault.agreedBy.length < MIN_OPERATORS) ? 'differed' : 'agreed' }
      }
      case 'depositStatus': return { value: statusResult(await client.depositStatus(args[0] as string, call)), told: 'answered' }
      default: throw fail('unavailable', 'no provider can answer this call now')
    }
  }

  return {
    id: THORNODE_PROVIDER_ID,
    name: 'THORNode (Nine Realms, Liquify)',
    where: deps.operators.map(({ endpoint }) => new URL(endpoint).host).join(', '),
    codes: ['THORNODE_NET_0_1'],
    servesTunnel: true,
    async call (_code, fn, args, context: ProviderContext) {
      checkServed(deps, servedBy(deps, context))
      const signal = AbortSignal.any([context.signal, AbortSignal.timeout(msLeft(deps, context))])
      try {
        const { value, told } = await answer(fn, args, { signal, deadlineAt: context.deadlineAt })
        if (told === 'differed') deps.report?.differed()
        else if (told === 'agreed') deps.report?.agreed()
        else deps.report?.answered()
        return value
      } catch (error) {
        if (context.signal.aborted) throw error
        const coded = error instanceof Error && 'code' in error && typeof error.code === 'string'
        if (error instanceof ThornodeError ? error.failure === 'unavailable' : !coded) deps.report?.failed()
        if (error instanceof ThornodeError) return refused(error.failure)
        if (coded) throw error
        return refused('unavailable')
      }
    }
  }
}
