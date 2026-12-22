// What a THORChain spec needs to stand in for the network: the THORNode mock's two operators reached through the package's own client with their two
// addresses answered as nodes that behave would, those answers as the code the swap uses, and the network's own part, which is a payout. The pinned
// router address holds a stand-in contract that sends the Ether it is told to and logs `TransferOut` for the caller as the vault, so the chain shows
// what the real router writes; the swap itself (which coins the network pays out for the deposit) is the spec's to decide.
import { hexToBytes } from '@noble/hashes/utils.js'
import { bytesToHex as viemHex, encodeFunctionData, parseAbi } from 'viem'
import { TRANSFER_OUT_TOPIC } from '../../../wallet/eth/thorchain-calls.js'
import { MAINNET_CHAIN_ID } from '../../../wallet/eth/tokens.js'
import { BTC_VAULT as MOCK_BTC_VAULT, ETH_ROUTER as MOCK_ROUTER } from '../../../../test/support/devnets/thorchain-mock.js'
import type { Rpc } from '../../../../test/support/pay-route-support.js'
import { pinnedRouter } from '../integration/router.js'
import { createThornodeQuorum } from '../integration/thornode-quorum.js'
import type { ThornodeQuorum } from '../integration/thornode-quorum.js'
import type { OutTx } from '../integration/thornode.js'

/** The router of THORChain the browser pins for Ethereum. */
export const PINNED_ROUTER = pinnedRouter(MAINNET_CHAIN_ID)?.contract ?? ''

/**
 * THORNode over HTTP through the package's own client, asked of the mock's two operators (`urls`), with the mock's vault and router named as `vault`
 * and the pinned router: the mock's own two are not ones the browser can use. A request names the mock's addresses back, so the mock keeps answering.
 */
export function thornodeOver (urls: readonly string[], swaps: () => Readonly<Record<string, string>>): ThornodeQuorum {
  return createThornodeQuorum({
    fetch: async (url, init) => {
      const response = await fetch(url, init)
      const text = Object.entries(swaps()).reduce((body, [from, to]) => body.replaceAll(from, to), await response.text())
      return new Response(text, { status: response.status, headers: { 'content-type': 'application/json' } })
    },
    operators: urls.map((endpoint, at) => ({ operator: `operator-${String(at + 1)}`, endpoint }))
  })
}

/** The mock's two addresses answered as `vault` and the pinned router. */
export const realNode = (vault: string): Readonly<Record<string, string>> => ({ [MOCK_BTC_VAULT]: vault, [MOCK_ROUTER]: PINNED_ROUTER })

const spelled = (value: bigint | null): string | null => value === null ? null : String(value)

/** `node` as the THORNode code answers a page: amounts as decimal text. */
export function thornodeCode (node: Pick<ThornodeQuorum, 'quote' | 'inboundAddresses' | 'depositStatus'>): Record<string, (...args: any[]) => Promise<unknown>> {
  return {
    quote: async (asked: { fromAsset: string, toAsset: string, amount: string, destination?: string }) => {
      const quote = await node.quote({ from: asked.fromAsset, to: asked.toAsset, amount: BigInt(asked.amount), ...(asked.destination === undefined ? {} : { destination: asked.destination }) }, {})
      return {
        ...quote,
        expectedAmountOut: String(quote.expectedAmountOut),
        fees: { ...quote.fees, affiliate: String(quote.fees.affiliate), outbound: String(quote.fees.outbound), liquidity: String(quote.fees.liquidity), total: String(quote.fees.total) },
        dustThreshold: spelled(quote.dustThreshold),
        recommendedMinAmountIn: spelled(quote.recommendedMinAmountIn),
        recommendedGasRate: spelled(quote.recommendedGasRate)
      }
    },
    inboundAddresses: async () => (await node.inboundAddresses({})).map((vault) => ({ ...vault, gasRate: spelled(vault.gasRate), outboundFee: spelled(vault.outboundFee), dustThreshold: spelled(vault.dustThreshold), agreedBy: [...vault.agreedBy] })),
    depositStatus: async (hash: string) => {
      const status = await node.depositStatus(hash, {})
      return status === null ? null : { ...status, outTxs: status.outTxs.map((out) => ({ ...out, amount: String(out.amount) })) }
    }
  }
}

const op = { push1: 0x60, push32: 0x7f, load: 0x35, size: 0x36, copy: 0x37, store: 0x52, sub: 0x03, add: 0x01, log3: 0xa3, call: 0xf1, gas: 0x5a, pop: 0x50, stop: 0x00, caller: 0x33 }
const push1 = (value: number): number[] => [op.push1, value]
const topicOf = (topic: string): number[] => [op.push32, ...hexToBytes(topic.slice(2))]

/**
 * The code at the router's address: `transferOut(to, asset, amount, memo)` sends `amount` Ether to `to` from the router's own balance
 * and logs `TransferOut` with the caller and `to` as topics and the asset, the amount and the memo as data, as the router does.
 */
export const PAYING_ROUTER = Uint8Array.from([
  ...push1(0), ...push1(0), ...push1(0), ...push1(0), ...push1(0x44), op.load, ...push1(0x04), op.load, op.gas, op.call, op.pop,
  ...push1(0x24), op.load, ...push1(0), op.store,
  ...push1(0x44), op.load, ...push1(0x20), op.store,
  ...push1(0x60), ...push1(0x40), op.store,
  ...push1(0x84), op.size, op.sub, ...push1(0x84), ...push1(0x60), op.copy,
  ...push1(0x04), op.load, op.caller, ...topicOf(TRANSFER_OUT_TOPIC), ...push1(0x60), ...push1(0x84), op.size, op.sub, op.add, ...push1(0), op.log3, op.stop
])

const TRANSFER_OUT = parseAbi(['function transferOut(address to, address asset, uint256 amount, string memo) payable'])
const ETHER = '0x0000000000000000000000000000000000000000'

export interface StandInNetwork {
  /** The outbound transactions THORNode reports for the deposit, as they are paid. */
  readonly outs: OutTx[]
  /** `base` with the status of a deposit answered from `outs`: not known while nothing has been paid. */
  readonly node: (base: ThornodeQuorum) => Pick<ThornodeQuorum, 'quote' | 'inboundAddresses' | 'depositStatus'>
  /** The network pays `amount` wei to `to` for the deposit `depositId`, through the router, and returns the transaction. */
  readonly payOut: (to: string, depositId: string, amount: bigint) => Promise<string>
}

/** The part of THORChain a route waits for, on the chain `rpc` speaks to, with `vault` signing as the vault of the router. */
export function standInNetwork (rpc: Rpc, vault: string): StandInNetwork {
  const outs: OutTx[] = []
  return {
    outs,
    node: (base) => ({
      quote: base.quote,
      inboundAddresses: base.inboundAddresses,
      depositStatus: async () => outs.length === 0 ? null : { inboundObserved: true, inboundFinalised: true, swapPending: false, swapFinalised: true, outboundSigned: true, plannedOutTxs: [], outTxs: outs }
    }),
    async payOut (to, depositId, amount) {
      const data = encodeFunctionData({ abi: TRANSFER_OUT, functionName: 'transferOut', args: [to as `0x${string}`, ETHER, amount, `OUT:${depositId.toUpperCase()}`] })
      const hash = String(await rpc('eth_sendTransaction', [{ from: vault, to: PINNED_ROUTER, data }]))
      outs.push({ id: hash.slice(2), chain: 'ETH', toAddress: to, asset: 'ETH.ETH', amount, kind: 'out' })
      return hash
    }
  }
}

export const routerCode = (): string => viemHex(PAYING_ROUTER)
