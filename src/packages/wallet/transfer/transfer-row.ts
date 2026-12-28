// The functions of FACILITATOR_0_2 for a transfer: the same asset from the person to the payee. A quote says which transfer is offered and nothing about who pays or is
// paid; `prepare` answers the one step `transfer`. The browser states the fee, sends the asset to the destination the person confirmed and follows it on its own, so
// `status` has nothing to add and there is no later step.

import type { CodeHandle, IntegrationCallContext, IntegrationImplementation } from '../../../contracts/index.js'
import { ethAsset } from '../eth/money/assets.js'
import { BTC_ASSET } from '../btc/money/assets.js'
import { TRANSFER_CHAIN_CODE } from './declaration.js'

/** How long a quoted leg is shown as current. */
export const QUOTE_LIFETIME_MS = 60_000

const ETHEREUM_DURATION = { expected: 60, worst: 1800 }
const BITCOIN_DURATION = { expected: 600, worst: 7200 }
const IF_IT_FAILS = 'Nothing leaves your wallet until you confirm each signature. A transaction the network never mines leaves your funds where they were.'

interface WireAsset { readonly standard: string, readonly asset: string }

/** The chain the person's Ethereum node is on, or null when none answers. */
async function chainOf (context: IntegrationCallContext): Promise<unknown> {
  const handle: CodeHandle | null = await context.use(TRANSFER_CHAIN_CODE).catch(() => null)
  // The handle is asked for no proof, so a read answers the bare chain id.
  const read = handle?.['chainId'] as (() => Promise<unknown>) | undefined
  return await read?.().catch(() => undefined) ?? null
}

export function createTransferRow (now: () => number = Date.now): IntegrationImplementation {
  return {
    async quote (context, ...args) {
      const { from, to, amount } = args[0] as { readonly from: WireAsset, readonly to: WireAsset, readonly amount?: string }
      if (amount === undefined || from.standard !== to.standard || from.asset !== to.asset) return { legs: [] }
      const bitcoin = from.standard === 'BTC_0_1' && from.asset === BTC_ASSET
      const ether = from.standard === 'ETH_0_1' ? ethAsset(from.asset) : undefined
      if (!bitcoin && (ether === undefined || await chainOf(context) !== ether.chainId)) return { legs: [] }
      return {
        legs: [{
          from: { ...from },
          to: { ...to },
          mechanism: 'transfer',
          shape: 'transfer',
          input: amount,
          output: amount,
          // The browser states the fee of its own send; this one is replaced. Every asset is a copy: a reply that holds one object twice is refused.
          fee: { asset: { ...from }, amount: '0' },
          expiresAt: now() + QUOTE_LIFETIME_MS,
          duration: bitcoin ? BITCOIN_DURATION : ETHEREUM_DURATION,
          custody: 'none',
          whoCanStop: ['nobody'],
          ifItFails: IF_IT_FAILS,
          contracts: [],
          steps: 1
        }]
      }
    },

    // Where a transfer may go is the browser's own rule, so nothing is refused here.
    async check () { return {} },

    async prepare (_context, ...args) {
      const leg = args[0] as { readonly input: string, readonly output: string, readonly fee: unknown }
      const { destination } = args[1] as { readonly destination: string }
      return { input: leg.input, output: leg.output, fee: leg.fee, target: destination, steps: [{ kind: 'transfer' }] }
    },

    async status () { return { state: 'waiting' } },

    // A transfer has no later step.
    async next () { throw Object.assign(new Error('a transfer has no later step'), { code: 'invalid' }) }
  }
}
