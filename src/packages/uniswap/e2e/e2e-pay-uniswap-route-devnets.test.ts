// A whole route against local chains: Ether into USDC into the payee, on a fork of Ethereum mainnet. The planner composes the route as the payment
// sheet does and the runner carries it leg by leg: Uniswap's own contracts swap, through the swap of the package over the browser's channel and
// executor, then a direct transfer pays. Opt-in: it needs ORIVON_DEVNETS=1, Docker and the JSON-RPC address of a mainnet node to fork, and it is
// skipped, with the reason printed, without them (test/support/devnets/README.md).
//
//   ORIVON_DEVNETS=1 ORIVON_DEVNET_FORK_RPC=https://ethereum-rpc.publicnode.com npx vitest run --config test/vitest.e2e.config.ts src/packages/uniswap/e2e/e2e-pay-uniswap-route-devnets.test.ts
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import type { PrivateKeyAccount } from 'viem/accounts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createDirectTransferExecutor } from '../../../main/payments/executors/direct-transfer.js'
import { LegError } from '../../../main/payments/executors/executor.js'
import type { LegExecutor } from '../../../main/payments/executors/executor.js'
import { createPlaceLedger } from '../../../main/payments/executors/place-ledger.js'
import type { EthTransaction, PaymentPorts } from '../../../main/payments/executors/ports.js'
import { ethereumAsset } from '../../../payments/assets.js'
import { createDirectTransferFacilitator, DIRECT_TRANSFER_ID } from '../../../payments/facilitators/direct-transfer.js'
import type { PaymentAsk } from '../../../payments/types.js'
import { pinnedTokenBySymbol } from '../../../wallet/eth/tokens.js'
import { skipReason, startAnvil } from '../../../../test/support/devnets/anvil.js'
import type { RunningAnvil } from '../../../../test/support/devnets/anvil.js'
import { confirmedRoute, ethereumReads, ethereumSigner, keptPayments, outcomeOf, plannedRoutes, routeRunner, rpcOver } from '../../../../test/support/pay-route-support.js'
import type { Rpc } from '../../../../test/support/pay-route-support.js'
import { MAINNET } from '../integration/contracts.js'
import { hostUniswap } from './pay-uniswap-support.js'

const DEVNETS = skipReason()
const FORK_RPC = process.env['ORIVON_DEVNET_FORK_RPC']
const FORK_SKIP = DEVNETS ?? (FORK_RPC === undefined ? 'a fork spec needs the JSON-RPC address of a mainnet node in ORIVON_DEVNET_FORK_RPC' : undefined)
if (FORK_SKIP !== undefined) console.log(`[devnets] e2e-pay-uniswap-route-devnets is skipped: ${FORK_SKIP}`)

const ETH = ethereumAsset('mainnet', 'ETH')
const USDC = ethereumAsset('mainnet', 'USDC')
const USDC_CONTRACT = pinnedTokenBySymbol(1, 'USDC')?.contract ?? ''
const UNISWAP_ROUTER = MAINNET.router
const WEI = 10n ** 18n
const noBitcoin = (): never => { throw new Error('no Bitcoin here') }
const hexQuantity = (value: bigint): string => `0x${value.toString(16)}`
const signal = new AbortController().signal

describe('Ether into USDC into the payee, on a fork of Ethereum mainnet', () => {
  let anvil: RunningAnvil | undefined
  let rpc: Rpc

  beforeAll(async () => {
    if (FORK_SKIP !== undefined) return
    // The chain id of mainnet, so that an asset of mainnet is the asset of this chain.
    anvil = await startAnvil({ chainId: 1, forkUrl: FORK_RPC as string })
    rpc = rpcOver(anvil.url)
  }, 600_000)
  afterAll(async () => { await anvil?.close() })

  /** A fresh key with 10,000 Ether: the well-known keys of anvil hold code on mainnet that forwards what it receives, and a payee must be seen to receive. */
  async function fundedAccount (): Promise<PrivateKeyAccount> {
    const account = privateKeyToAccount(generatePrivateKey())
    await rpc('anvil_setBalance', [account.address, hexQuantity(10_000n * WEI)])
    return account
  }

  /** The facilitators, executors and ports of one launch of the app, over the fork, paying from `account`. */
  function launch (account: PrivateKeyAccount) {
    const reads = ethereumReads(rpc, account)
    const asked: EthTransaction[] = []
    const ports: PaymentPorts = { eth: reads.eth, btc: {} as PaymentPorts['btc'], sign: { ethereum: ethereumSigner(account, asked), bitcoin: noBitcoin, leafSpend: async () => { throw new Error('no leaf spend in this rig') } } }
    const nonces = createPlaceLedger()
    const swap = hostUniswap(rpc, ports, nonces)
    const direct = createDirectTransferFacilitator({ now: Date.now, testNetworks: () => false, receiptsProvable: () => true, ethereumChain: async () => 1, ethereumFees: async () => await reads.eth.fees(signal), bitcoinFeeRate: async () => null })
    const executors: Record<string, LegExecutor> = {
      [swap.id]: swap.executor,
      [DIRECT_TRANSFER_ID]: createDirectTransferExecutor({ now: Date.now, monotonic: () => performance.now(), testNetworks: () => false, receiptsProvable: () => true, portsFor: () => ports, nonces })
    }
    return { reads, asked, swapId: swap.id, facilitators: [swap.facilitator, direct], executors }
  }

  const ask: PaymentAsk = { unit: { symbol: 'USDC', decimals: 6 }, accepts: [{ asset: USDC, amount: '1500' }] }
  const supported = [{ asset: ETH, decimals: 18 }, { asset: USDC, decimals: 6 }]

  async function twoLegRoute ({ facilitators, swapId }: ReturnType<typeof launch>) {
    const routes = await plannedRoutes(ask, [{ asset: ETH, balance: 10n ** 22n }], facilitators, supported)
    const route = routes.find((candidate) => candidate.legs.length === 2)
    if (route === undefined) throw new Error(`the planner composed no route of two legs: ${JSON.stringify(routes.map((candidate) => candidate.legs.map((leg) => leg.facilitator)))}`)
    expect(route.legs.map((leg) => [leg.facilitator, leg.mechanism, leg.from.asset, leg.to.asset])).toEqual([[swapId, 'swap', 'ETH', 'USDC'], [DIRECT_TRANSFER_ID, 'transfer', 'USDC', 'USDC']])
    return route
  }

  it.skipIf(FORK_SKIP !== undefined)('pays the payee 1,500 USDC in two legs: Uniswap swaps Ether into USDC for the person\'s own address, then a direct transfer sends it on', async () => {
    const account = await fundedAccount()
    const payee = privateKeyToAccount(generatePrivateKey()).address
    const launched = launch(account)
    const { reads, asked, facilitators, executors } = launched
    const route = await twoLegRoute(launched)
    const routerHeld = [await reads.ethBalance(UNISWAP_ROUTER), await reads.tokenBalance(USDC_CONTRACT, UNISWAP_ROUTER)]

    const { runner, logged, dir } = routeRunner({ executors, facilitators })
    const begun = runner.begin(await confirmedRoute(route, [account.address, payee], facilitators, ask, '1500'))
    expect(await outcomeOf(begun, logged)).toBe('paid')
    await runner.settled()

    expect(await reads.tokenBalance(USDC_CONTRACT, payee)).toBe(1_500_000_000n)
    expect(await reads.tokenBalance(USDC_CONTRACT, account.address)).toBe(0n)
    expect([await reads.ethBalance(UNISWAP_ROUTER), await reads.tokenBalance(USDC_CONTRACT, UNISWAP_ROUTER)]).toEqual(routerHeld)
    // One signature per leg, on consecutive nonces: the swap to the router and the transfer to the token.
    expect(asked.map((transaction) => [transaction.to.toLowerCase(), transaction.nonce])).toEqual([[UNISWAP_ROUTER.toLowerCase(), 0], [USDC_CONTRACT.toLowerCase(), 1]])
    expect(begun.ok && await begun.txid).toMatch(/^0x[0-9a-f]{64}$/)
    expect(keptPayments(dir).payments).toEqual([])
    expect(logged).toEqual([])
  }, 300_000)

  it.skipIf(FORK_SKIP !== undefined)('goes on with the second leg after a restart between the legs, from what the first leg is kept as having delivered', async () => {
    const account = await fundedAccount()
    const payee = privateKeyToAccount(generatePrivateKey()).address
    const first = launch(account)
    const route = await twoLegRoute(first)

    // The launch ends when the second leg is about to be signed: the first leg is done and kept, the second has nothing signed.
    let ended: () => void = () => {}
    const died = new Promise<void>((resolve) => { ended = resolve })
    const direct = first.executors[DIRECT_TRANSFER_ID] as LegExecutor
    const dying: LegExecutor = { ...direct, start: async () => { launched.runner.stop(); ended(); throw new LegError('unavailable', 'the launch ended') } }
    const launched = routeRunner({ executors: { ...first.executors, [DIRECT_TRANSFER_ID]: dying }, facilitators: first.facilitators })
    const begun = launched.runner.begin(await confirmedRoute(route, [account.address, payee], first.facilitators, ask, '1500'))
    expect(begun.ok).toBe(true)
    await died
    const kept = keptPayments(launched.dir).payments[0]
    expect(kept?.legs.map((leg) => leg.state)).toEqual(['done', 'awaiting-signature'])
    expect(kept?.legs[0]?.held?.delivered).toBe('1500000000')
    expect(await first.reads.tokenBalance(USDC_CONTRACT, payee)).toBe(0n)
    expect(await first.reads.tokenBalance(USDC_CONTRACT, account.address)).toBe(1_500_000_000n)

    // The next launch reads the file and pays on.
    const second = launch(account)
    const resumed = routeRunner({ executors: second.executors, facilitators: second.facilitators, dir: launched.dir })
    resumed.runner.resume()
    await resumed.runner.settled()
    expect(await second.reads.tokenBalance(USDC_CONTRACT, payee)).toBe(1_500_000_000n)
    expect(await second.reads.tokenBalance(USDC_CONTRACT, account.address)).toBe(0n)
    expect(keptPayments(launched.dir).payments).toEqual([])
    expect(resumed.logged).toEqual([])
  }, 300_000)
})

