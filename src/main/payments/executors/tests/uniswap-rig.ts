// A world for the Uniswap executor: the fakes of the direct transfer's rig for the chain and the wallet, a QuoterV2 behind Multicall3, the allowances
// of a token and of Permit2, and a chain that mines whatever is sent to it at once.
import { bytesToHex, decodeFunctionData, encodeAbiParameters, parseAbi } from 'viem'
import { hexToBytes } from '@noble/hashes/utils.js'
import { checkQuotedLeg } from '../../../../payments/check-quote.js'
import { createUniswapFacilitator } from '../../../../payments/facilitators/uniswap.js'
import { node, single } from '../../../../payments/facilitators/tests/uniswap-node.js'
import type { Pools } from '../../../../payments/facilitators/tests/uniswap-node.js'
import type { LegRequest } from '../../../../payments/types.js'
import { readSignedTransaction } from '../../../../wallet/eth/eth-signed.js'
import { MULTICALL3 } from '../../../../wallet/eth/eth-token-calls.js'
import { PERMIT2 } from '../../../../wallet/eth/eth-known.js'
import { PINNED_TOKENS } from '../../../../wallet/eth/tokens.js'
import { UNISWAP_DEPLOYMENTS } from '../../../../wallet/eth/uniswap-contracts.js'
import { confirmedLeg } from '../executor.js'
import type { ConfirmedLeg, LegExecutor, Payer } from '../executor.js'
import { PortError } from '../ports.js'
import { createUniswapExecutor } from '../uniswap.js'
import type { UniswapExecutorDeps, UniswapPorts } from '../uniswap.js'
import { ETH_ADDRESS, ethWorld, NOW, PAYEE, PAYER, receiptOf } from './rig.js'

export const ROUTER = UNISWAP_DEPLOYMENTS[0]?.router ?? ''
const token = (symbol: string): string => PINNED_TOKENS.find((entry) => entry.chainId === 1 && entry.symbol === symbol)?.contract ?? ''
export const [WETH, USDC, DAI] = [token('WETH'), token('USDC'), token('DAI')]

const erc20 = parseAbi(['function allowance(address owner, address spender) view returns (uint256)'])
const permit2 = parseAbi(['function allowance(address owner, address token, address spender) view returns (uint160 amount, uint48 expiration, uint48 nonce)'])

export const ETH_PRICE = 5n * 10n ** 17n
export const DAI_PRICE = 1_501n * 10n ** 18n
const poolsOf: Pools = (key) => ({
  [single(WETH, USDC, 500)]: ETH_PRICE,
  [single(DAI, USDC, 500)]: DAI_PRICE
})[key]

export interface SwapWorld {
  pools: Pools
  tokenAllowance: bigint
  permit2: { amount: bigint, expiration: bigint }
  /** The clock; `sleep` moves it. */
  now: number
  callFails: boolean
  /** Whether a send is mined at once with a receipt of status 1; a receipt a test set is kept. */
  mine: boolean
  /** Transaction ids whose receipt says the transaction failed. */
  failing: Set<string>
}

export function swapRig (settings = { receiptsProvable: true }) {
  const eth = ethWorld()
  const world: SwapWorld = { pools: poolsOf, tokenAllowance: 0n, permit2: { amount: 0n, expiration: 0n }, now: NOW, callFails: false, mine: true, failing: new Set() }
  const quoter = node((key) => world.pools(key))
  const call: UniswapPorts['call'] = async (to, data) => {
    if (world.callFails) throw new PortError('unavailable')
    if (to === MULTICALL3) {
      const answered = await quoter(to, data)
      if (answered === null) throw new PortError('unavailable')
      return answered
    }
    const asked = to.toLowerCase() === PERMIT2.toLowerCase()
      ? decodeFunctionData({ abi: permit2, data: bytesToHex(data) })
      : decodeFunctionData({ abi: erc20, data: bytesToHex(data) })
    if (asked.functionName === 'allowance' && asked.args.length === 3) {
      return hexToBytes(encodeAbiParameters([{ type: 'uint160' }, { type: 'uint48' }, { type: 'uint48' }], [world.permit2.amount, Number(world.permit2.expiration), 0]).slice(2))
    }
    return hexToBytes(encodeAbiParameters([{ type: 'uint256' }], [world.tokenAllowance]).slice(2))
  }
  const send = eth.port.send
  eth.port.send = async (raw, signal) => {
    const id = await send(raw, signal)
    const read = readSignedTransaction(raw)
    if (read !== null && world.mine) {
      eth.world.count = Math.max(eth.world.count, read.nonce + 1)
      if (!eth.world.receipts.has(read.txid)) eth.world.receipts.set(read.txid, { receipt: receiptOf(read.txid, world.failing.has(read.txid) ? 0 : 1), verified: true })
    }
    return id
  }
  const ports: UniswapPorts = { eth: eth.port, sign: { ethereum: eth.sign.ethereum, bitcoin: async () => { throw new Error('no Bitcoin here') } }, call }
  const origins: string[] = []
  const facilitator = createUniswapFacilitator({
    now: () => world.now,
    receiptsProvable: () => settings.receiptsProvable,
    ethereumChain: async () => eth.world.chain,
    ethereumFees: async () => eth.world.fees,
    call: async (to, data) => await call(to, data, new AbortController().signal).catch(() => null),
    estimateGas: async (swap) => await eth.port.estimateGas({ from: ETH_ADDRESS, ...swap }, new AbortController().signal).catch((): null => null)
  })
  const deps = (over: Partial<UniswapExecutorDeps> = {}): UniswapExecutorDeps => ({
    now: () => world.now,
    monotonic: () => world.now,
    receiptsProvable: () => settings.receiptsProvable,
    portsFor: (origin) => { origins.push(origin); return ports },
    sleep: async (ms) => { world.now += ms },
    ...over
  })
  return {
    eth, world, ports, origins, facilitator, settings, signal: new AbortController().signal,
    executor: (over: Partial<UniswapExecutorDeps> = {}): LegExecutor => createUniswapExecutor(deps(over)),
    async confirm (request: LegRequest, destination = PAYEE, payer: Payer = PAYER): Promise<ConfirmedLeg> {
      const [quoted] = await facilitator.quote(request)
      const checked = checkQuotedLeg(quoted, request, facilitator, world.now, { maxQuoteLifetimeMs: 300_000 })
      if (!('leg' in checked)) throw new Error(`the quote was dropped: ${checked.drop}`)
      const prepared = await facilitator.prepare(checked.leg, { destination })
      return confirmedLeg({ leg: checked.leg, prepared, destination, payer })
    }
  }
}

export type SwapRig = ReturnType<typeof swapRig>
