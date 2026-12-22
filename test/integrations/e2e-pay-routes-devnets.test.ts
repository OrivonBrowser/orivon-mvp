// Whole routes against local chains: the planner composes a route as the payment sheet does, the runner carries it leg by leg through the real
// facilitators and executors, and the chains show what the payee received. Each block is opt-in and skipped, with the reason printed, unless
// ORIVON_DEVNETS=1 is set and Docker answers (test/support/devnets/README.md); the first also needs the JSON-RPC address of a mainnet node to fork.
//
// 1. Ether into USDC into the payee, on a fork of Ethereum mainnet: Uniswap's own contracts swap, then a direct transfer pays.
// 2. Bitcoin into Ether into the payee: a Bitcoin regtest, the THORNode mock and anvil. The network's part is played by the spec (it pays out
//    through a stand-in at the pinned router's address once the deposit is mined), the browser's part is the real code.
// 3. Bitcoin into a Lightning invoice, on a Bitcoin regtest. Boltz's regtest image serves no explorer for the browser's Bitcoin reads, so a
//    model of the service stands in (pay-route-boltz-support.ts); its swaps are checked by the same code that checks Boltz's.
//
//   ORIVON_DEVNETS=1 ORIVON_DEVNET_FORK_RPC=https://ethereum-rpc.publicnode.com npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-pay-routes-devnets.test.ts
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import type { PrivateKeyAccount } from 'viem/accounts'
import { BITCOIN_ASSET, ethereumAsset } from '../../src/payments/assets.js'
import { createBoltzClient } from '../../src/payments/clients/boltz.js'
import { BITCOIN, BOLTZ_FACILITATOR_ID, createBoltzFacilitator, LIGHTNING } from '../../src/payments/facilitators/boltz.js'
import { createDirectTransferFacilitator, DIRECT_TRANSFER_ID } from '../../src/payments/facilitators/direct-transfer.js'
import { createThorchainFacilitator, THORCHAIN_ID } from '../../src/payments/facilitators/thorchain.js'
import { createUniswapFacilitator, UNISWAP_ID } from '../../src/payments/facilitators/uniswap.js'
import { validInvoice } from '../../src/payments/tests/invoice-builder.js'
import type { PaymentAsk } from '../../src/payments/types.js'
import { createBoltzExecutor } from '../../src/main/payments/executors/boltz.js'
import { createDirectTransferExecutor } from '../../src/main/payments/executors/direct-transfer.js'
import type { PaymentPorts } from '../../src/main/payments/executors/direct-transfer.js'
import { advanceBitcoin, signPayment } from '../../src/main/payments/executors/bitcoin-transfer.js'
import { createGraces, LegError } from '../../src/main/payments/executors/executor.js'
import type { LegExecutor, LegState } from '../../src/main/payments/executors/executor.js'
import type { EthTransaction } from '../../src/main/payments/executors/ports.js'
import { createNonceLedger } from '../../src/main/payments/executors/nonce-ledger.js'
import { createThorchainExecutor } from '../../src/main/payments/executors/thorchain.js'
import type { ThorchainPorts } from '../../src/main/payments/executors/thorchain-ports.js'
import { createUniswapExecutor } from '../../src/main/payments/executors/uniswap.js'
import { openSwapStore } from '../../src/main/payments/swap-store.js'
import { readSignedBitcoinTransaction } from '../../src/wallet/btc/btc-signed.js'
import { BIP84, ownAddress } from '../../src/wallet/btc/tests/psbt-fixtures.js'
import { readSpendingTransaction } from '../../src/wallet/btc/swap-spend.js'
import { pinnedTokenBySymbol } from '../../src/wallet/eth/tokens.js'
import { UNISWAP_DEPLOYMENTS } from '../../src/wallet/eth/uniswap-contracts.js'
import { ANVIL_ACCOUNTS, skipReason, startAnvil } from '../support/devnets/anvil.js'
import type { RunningAnvil } from '../support/devnets/anvil.js'
import { startBitcoindEsplora } from '../support/devnets/bitcoind-esplora.js'
import type { BitcoindEsplora } from '../support/devnets/bitcoind-esplora.js'
import { startThorchainMock } from '../support/devnets/thorchain-mock.js'
import type { ThorchainMock } from '../support/devnets/thorchain-mock.js'
import { keepMining, regtestKey, regtestWallet, untilFound } from './pay-route-bitcoin-support.js'
import type { RegtestWallet } from './pay-route-bitcoin-support.js'
import { boltzPorts, REFUND_PUBLIC, startHonestBoltz, SWAP_BLOCKS } from './pay-route-boltz-support.js'
import { seedWallet } from './pay-route-own-coins-support.js'
import type { HonestBoltz, MadeSwap } from './pay-route-boltz-support.js'
import { confirmedRoute, ethereumReads, ethereumSigner, keptPayments, outcomeOf, plannedRoutes, routeRunner, rpcOver } from './pay-route-support.js'
import type { Rpc } from './pay-route-support.js'
import { PINNED_ROUTER, routerCode, standInNetwork, thornodeOver } from './pay-route-thorchain-support.js'

const DEVNETS = skipReason()
const FORK_RPC = process.env['ORIVON_DEVNET_FORK_RPC']
const FORK_SKIP = DEVNETS ?? (FORK_RPC === undefined ? 'a fork spec needs the JSON-RPC address of a mainnet node in ORIVON_DEVNET_FORK_RPC' : undefined)
if (FORK_SKIP !== undefined) console.log(`[devnets] the Ether into USDC route of e2e-pay-routes-devnets is skipped: ${FORK_SKIP}`)
if (DEVNETS !== undefined) console.log(`[devnets] the Bitcoin routes of e2e-pay-routes-devnets are skipped: ${DEVNETS}`)

const ETH = ethereumAsset('mainnet', 'ETH')
const USDC = ethereumAsset('mainnet', 'USDC')
const USDC_CONTRACT = pinnedTokenBySymbol(1, 'USDC')?.contract ?? ''
const [{ router: UNISWAP_ROUTER }] = UNISWAP_DEPLOYMENTS as [typeof UNISWAP_DEPLOYMENTS[number]]
const WEI = 10n ** 18n
const noBitcoin = (): never => { throw new Error('no Bitcoin here') }
const hexQuantity = (value: bigint): string => `0x${value.toString(16)}`
const signal = new AbortController().signal

/** What a failed wait says about the run: what the runner logged and what it keeps on disk. */
function runContext (dir: string, logged: readonly string[], more: () => string = () => ''): () => string {
  return () => {
    let kept = 'nothing kept'
    try { kept = JSON.stringify(keptPayments(dir)) } catch { /* no file yet */ }
    return `The runner logged: ${logged.join(' | ')}. It keeps: ${kept}. ${more()}`
  }
}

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
    const ports: PaymentPorts & { call: typeof reads.call } = { eth: reads.eth, btc: {} as PaymentPorts['btc'], sign: { ethereum: ethereumSigner(account, asked), bitcoin: noBitcoin, leafSpend: async () => { throw new Error('no leaf spend in this rig') } }, call: reads.call }
    const uniswap = createUniswapFacilitator({ now: Date.now, receiptsProvable: () => true, ethereumChain: async () => 1, ethereumFees: async () => await reads.eth.fees(signal), call: async (to, data) => await reads.call(to, data, signal).catch(() => null) })
    const direct = createDirectTransferFacilitator({ now: Date.now, testNetworks: () => false, receiptsProvable: () => true, ethereumChain: async () => 1, ethereumFees: async () => await reads.eth.fees(signal), bitcoinFeeRate: async () => null })
    const nonces = createNonceLedger()
    const executors: Record<string, LegExecutor> = {
      [UNISWAP_ID]: createUniswapExecutor({ now: Date.now, monotonic: () => performance.now(), receiptsProvable: () => true, portsFor: () => ports, nonces }),
      [DIRECT_TRANSFER_ID]: createDirectTransferExecutor({ now: Date.now, monotonic: () => performance.now(), testNetworks: () => false, receiptsProvable: () => true, portsFor: () => ports, nonces })
    }
    return { reads, asked, facilitators: [uniswap, direct], executors }
  }

  const ask: PaymentAsk = { unit: { symbol: 'USDC', decimals: 6 }, accepts: [{ asset: USDC, amount: '1500' }] }
  const supported = [{ asset: ETH, decimals: 18 }, { asset: USDC, decimals: 6 }]

  async function twoLegRoute (facilitators: ReturnType<typeof launch>['facilitators']) {
    const routes = await plannedRoutes(ask, [{ asset: ETH, balance: 10n ** 22n }], facilitators, supported)
    const route = routes.find((candidate) => candidate.legs.length === 2)
    if (route === undefined) throw new Error(`the planner composed no route of two legs: ${JSON.stringify(routes.map((candidate) => candidate.legs.map((leg) => leg.facilitator)))}`)
    expect(route.legs.map((leg) => [leg.facilitator, leg.mechanism, leg.from.asset, leg.to.asset])).toEqual([[UNISWAP_ID, 'swap', 'ETH', 'USDC'], [DIRECT_TRANSFER_ID, 'transfer', 'USDC', 'USDC']])
    return route
  }

  it.skipIf(FORK_SKIP !== undefined)('pays the payee 1,500 USDC in two legs: Uniswap swaps Ether into USDC for the person\'s own address, then a direct transfer sends it on', async () => {
    const account = await fundedAccount()
    const payee = privateKeyToAccount(generatePrivateKey()).address
    const { reads, asked, facilitators, executors } = launch(account)
    const route = await twoLegRoute(facilitators)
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
    const route = await twoLegRoute(first.facilitators)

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

describe('Bitcoin into Ether into the payee: a Bitcoin regtest, a THORNode and an Ethereum chain', () => {
  const account = privateKeyToAccount(generatePrivateKey())
  const [, { address: vault }] = ANVIL_ACCOUNTS
  const vaultBitcoin = regtestKey(90).address
  let anvil: RunningAnvil | undefined
  let bitcoin: BitcoindEsplora | undefined
  let mock: ThorchainMock | undefined
  let wallet: RegtestWallet
  let rpc: Rpc

  beforeAll(async () => {
    if (DEVNETS !== undefined) return
    mock = await startThorchainMock()
    anvil = await startAnvil({ chainId: 1 })
    rpc = rpcOver(anvil.url)
    bitcoin = await startBitcoindEsplora()
    wallet = regtestWallet(bitcoin.api)
    await bitcoin.mine(101)
    await bitcoin.fund(wallet.address, 600_000)
    await bitcoin.mine(1)
    await rpc('anvil_setBalance', [account.address, hexQuantity(10n * WEI)])
    await rpc('anvil_setBalance', [PINNED_ROUTER, hexQuantity(10n * WEI)])
    await rpc('anvil_setCode', [PINNED_ROUTER, routerCode()])
  }, 600_000)
  afterAll(async () => {
    await mock?.close()
    await anvil?.close()
    await bitcoin?.stop()
  })

  it.skipIf(DEVNETS !== undefined)('pays the payee 0.1 Ether in two legs: THORChain swaps Bitcoin into Ether for the person\'s own address once the deposit is mined, then a direct transfer sends it on', async () => {
    const payee = privateKeyToAccount(generatePrivateKey()).address
    const reads = ethereumReads(rpc, account)
    const asked: EthTransaction[] = []
    const network = standInNetwork(rpc, vault)
    const thornode = network.node(thornodeOver((mock as ThorchainMock).urls, vaultBitcoin))
    const code = async (address: string): Promise<Uint8Array> => hexToBytes(String(await rpc('eth_getCode', [address, 'latest'])).slice(2))
    const ports: ThorchainPorts = {
      eth: reads.eth,
      btc: wallet.btc,
      sign: { ethereum: ethereumSigner(account, asked), bitcoin: wallet.signBitcoin, leafSpend: async () => { throw new Error('no leaf spend in this rig') } },
      thornode,
      buildDeposit: wallet.buildDeposit,
      bitcoinTransaction: wallet.bitcoinTransaction,
      code
    }
    const facilitators = [
      createThorchainFacilitator({ now: Date.now, receiptsProvable: () => true, ethereumChain: async () => 1, ethereumFees: async () => await reads.eth.fees(signal), bitcoinFeeRate: async () => await wallet.btc.feeRate(signal), bitcoinNetwork: 'regtest', code, thornode }),
      createDirectTransferFacilitator({ now: Date.now, testNetworks: () => false, receiptsProvable: () => true, ethereumChain: async () => 1, ethereumFees: async () => await reads.eth.fees(signal), bitcoinFeeRate: async () => null })
    ]
    const nonces = createNonceLedger()
    const executors = {
      [THORCHAIN_ID]: createThorchainExecutor({ now: Date.now, monotonic: () => performance.now(), receiptsProvable: () => true, bitcoinNetwork: 'regtest', portsFor: () => ports, nonces }),
      [DIRECT_TRANSFER_ID]: createDirectTransferExecutor({ now: Date.now, monotonic: () => performance.now(), testNetworks: () => false, receiptsProvable: () => true, portsFor: () => ports, nonces })
    }
    const ask: PaymentAsk = { unit: { symbol: 'ETH', decimals: 18 }, accepts: [{ asset: ETH, amount: '0.1' }] }
    // The second leg's gas is paid in Ether the person already holds, so the holding is the Bitcoin and the account's Ether.
    const routes = await plannedRoutes(ask, [{ asset: BITCOIN_ASSET, balance: 600_000n }, { asset: ETH, balance: 10n * WEI }], facilitators, [{ asset: BITCOIN_ASSET, decimals: 8 }, { asset: ETH, decimals: 18 }], async () => (await code(payee)).length > 0)
    const route = routes.find((candidate) => candidate.legs.length === 2)
    if (route === undefined) throw new Error(`the planner composed no route of two legs: ${JSON.stringify(routes.map((candidate) => candidate.legs.map((leg) => leg.facilitator)))}`)
    expect(route.legs.map((leg) => [leg.facilitator, leg.mechanism, leg.from.asset, leg.to.asset])).toEqual([[THORCHAIN_ID, 'swap', 'BTC', 'ETH'], [DIRECT_TRANSFER_ID, 'transfer', 'ETH', 'ETH']])
    const [swap] = route.legs
    const routerHeld = await reads.ethBalance(PINNED_ROUTER)

    const { runner, logged, dir } = routeRunner({ executors, facilitators })
    const begun = runner.begin(await confirmedRoute(route, [account.address, payee], facilitators, ask, '0.1'))
    expect(begun.ok).toBe(true)
    // The deposit reaches the vault, a block mines it, and the network pays the person's own address from the router.
    const deposit = await untilFound(async () => (await wallet.esplora.utxos(vaultBitcoin))[0], 'the deposit at the vault', runContext(dir, logged))
    await (bitcoin as BitcoindEsplora).mine(1)
    const payout = (swap?.output ?? 0n) + 1_000n
    await network.payOut(account.address, deposit.txid, payout)
    expect(await outcomeOf(begun, logged)).toBe('paid')
    await runner.settled()

    const mined = readSignedBitcoinTransaction((await wallet.esplora.txHex(deposit.txid)) as Uint8Array)
    expect(BigInt(deposit.sats)).toBe(swap?.input)
    expect(mined?.outputs.filter((output) => output.script[0] === 0x6a)).toHaveLength(1)
    expect(new TextDecoder().decode(mined?.outputs.find((output) => output.script[0] === 0x6a)?.script.subarray(2))).toMatch(new RegExp(`^=:ETH\\.ETH:${account.address}:\\d+$`, 'i'))
    expect(await reads.ethBalance(payee)).toBe(WEI / 10n)
    expect(routerHeld - await reads.ethBalance(PINNED_ROUTER)).toBe(payout)
    // The only signature for Ethereum is the second leg's: the first leg's deposit was Bitcoin.
    expect(asked.map((transaction) => [transaction.to.toLowerCase(), transaction.nonce])).toEqual([[payee.toLowerCase(), 0]])
    expect(begun.ok && await begun.txid).toMatch(/^0x[0-9a-f]{64}$/)
    expect(keptPayments(dir).payments).toEqual([])
    expect(logged).toEqual([])
  }, 480_000)
})

describe('Bitcoin into a Lightning invoice through a model of Boltz, on a Bitcoin regtest', () => {
  const PREIMAGE = new Uint8Array(32).fill(0x21)
  const SLEEPING_PREIMAGE = new Uint8Array(32).fill(0x22)
  const SATS = 100_000
  /** A fresh address of the person's own, which a refund that falls due is paid to, and the path the wallet derives it at: a real pair, the address derived at that path of the fixtures' seed. */
  const FRESH = { address: ownAddress(BIP84(7, 0, 1), 'p2wpkh', 'regtest'), path: BIP84(7, 0, 1) }
  let bitcoin: BitcoindEsplora | undefined
  let boltz: HonestBoltz
  let wallet: RegtestWallet
  let stopMining: (() => Promise<void>) | undefined

  beforeAll(async () => {
    if (DEVNETS !== undefined) return
    bitcoin = await startBitcoindEsplora()
    wallet = regtestWallet(bitcoin.api)
    await bitcoin.mine(101)
    await bitcoin.fund(wallet.address, 1_000_000)
    await bitcoin.mine(1)
    boltz = await startHonestBoltz({ wallet, preimages: new Map([PREIMAGE, SLEEPING_PREIMAGE].map((preimage) => [bytesToHex(sha256(preimage)), preimage])) })
  }, 600_000)
  afterAll(async () => {
    await stopMining?.()
    await boltz?.close()
    await bitcoin?.stop()
  })

  /** A person with the wallet, the facilitator and the executor over `boltz`, and a payment of the invoice for `preimage`'s hash planned and prepared. */
  async function payment (preimage: Uint8Array, refundTo?: { address: string, path: string }) {
    const store = openSwapStore({ dir: mkdtempSync(join(tmpdir(), 'orivon-boltz-swaps-')), now: Date.now })
    const service = createBoltzClient({ fetch: async (url, init) => await fetch(url, init), endpoint: boltz.api })
    const refunds: { signed: number, paths: Array<string | undefined>, asked: number } = { signed: 0, paths: [], asked: 0 }
    const facilitator = createBoltzFacilitator({ service, network: 'regtest', now: Date.now, tipHeight: async () => await wallet.esplora.tip(), refundKeys: { reserve: async () => ({ index: store.takeIndex(), publicKey: REFUND_PUBLIC }) }, swaps: store })
    const executor = createBoltzExecutor({
      now: Date.now,
      monotonic: () => performance.now(),
      network: 'regtest',
      swaps: store,
      portsFor: () => boltzPorts(wallet, boltz.api, refunds),
      ...(refundTo === undefined ? {} : { refundAddress: async (accept) => { refunds.asked += 1; const refusal = accept(refundTo); return refusal === undefined ? { ok: true as const, ...refundTo } : { ok: false as const, reason: refusal } } })
    })
    const invoice = validInvoice({ hash: sha256(preimage), hrp: 'lnbcrt1m', timestamp: Math.floor(Date.now() / 1000), expirySeconds: 86_400 })
    const ask: PaymentAsk = { unit: { symbol: 'BTC', decimals: 8 }, accepts: [{ asset: LIGHTNING, amount: '0.001' }] }
    const routes = await plannedRoutes(ask, [{ asset: BITCOIN, balance: 1_000_000n }], [facilitator], [{ asset: BITCOIN, decimals: 8 }, { asset: LIGHTNING, decimals: 8 }])
    const route = routes.find((candidate) => candidate.legs.length === 1)
    if (route === undefined) throw new Error(`the planner composed no route of one leg: ${JSON.stringify(routes)}`)
    expect(route.legs.map((leg) => [leg.facilitator, leg.mechanism, leg.from.asset, leg.to.asset])).toEqual([[BOLTZ_FACILITATOR_ID, 'lightning', 'BTC', 'BTC']])
    const confirmed = await confirmedRoute(route, [invoice], [facilitator], ask, '0.001')
    const id = [...boltz.swaps.keys()].at(-1) as string
    return { store, refunds, executors: { [BOLTZ_FACILITATOR_ID]: executor }, facilitators: [facilitator], confirmed, swap: boltz.swaps.get(id) as MadeSwap, service, route }
  }

  const heldAt = async (address: string): Promise<bigint> => (await wallet.esplora.utxos(address)).reduce((sum, coin) => sum + BigInt(coin.sats), 0n)
  const held = async (): Promise<bigint> => await heldAt(wallet.address)

  it.skipIf(DEVNETS !== undefined)('pays a 100,000 satoshi invoice: the coins are locked on chain, the service pays the invoice and claims them with its preimage, and the leg ends on that claim', async () => {
    const before = await held()
    const { store, refunds, executors, facilitators, confirmed, swap, route } = await payment(PREIMAGE, FRESH)
    expect(route.legs[0]?.output).toBe(BigInt(SATS))
    // Neither the swap's making nor its being claimed takes an address of the wallet's for a refund.
    expect(store.find(swap.address)).not.toHaveProperty('refundAddress')
    stopMining = keepMining(bitcoin as BitcoindEsplora)
    const { runner, logged, dir } = routeRunner({ executors, facilitators })
    const begun = runner.begin(confirmed)
    expect(await outcomeOf(begun, logged)).toBe('paid')
    await runner.settled()
    await stopMining()
    stopMining = undefined

    const lockupId = begun.ok ? await begun.txid : undefined
    expect(lockupId).toMatch(/^[0-9a-f]{64}$/)
    expect(boltz.errors).toEqual([])
    expect(swap.claimId).toMatch(/^[0-9a-f]{64}$/)
    // The chain shows the claim: it spends the lockup through the claim leaf and its witness carries the payee's preimage.
    const claim = readSpendingTransaction((await wallet.esplora.txHex(swap.claimId as string)) as Uint8Array)
    expect(claim?.inputs.map((input) => input.txid)).toEqual([lockupId])
    expect(bytesToHex(claim?.inputs[0]?.witness[1] ?? new Uint8Array())).toBe(bytesToHex(PREIMAGE))
    const lockup = readSignedBitcoinTransaction((await wallet.esplora.txHex(lockupId as string)) as Uint8Array)
    expect(lockup?.outputs.some((output) => output.amount === BigInt(swap.expectedAmount))).toBe(true)
    expect(before - await held()).toBeGreaterThanOrEqual(BigInt(swap.expectedAmount))
    expect(store.find(swap.address)?.settledAt).toBeDefined()
    expect(store.find(swap.address)).not.toHaveProperty('refundAddress')
    expect(refunds.asked).toBe(0)
    expect(keptPayments(dir).payments).toEqual([])
    expect(logged).toEqual([])
  }, 480_000)

  it.skipIf(DEVNETS !== undefined)('takes the coins back when the service never pays: the refund is final at the swap\'s height, signed with the refund key, lands on the fresh address taken when it fell due and kept with the swap, and not on the one that funded the lockup, ends the payment as failed, and the coins it brought back are spent by a later direct Bitcoin payment', async () => {
    boltz.mode = 'sleeps'
    const before = await held()
    const { store, refunds, executors, facilitators, confirmed, swap, service } = await payment(SLEEPING_PREIMAGE, FRESH)
    stopMining = keepMining(bitcoin as BitcoindEsplora)
    const { runner, logged, dir } = routeRunner({ executors, facilitators })
    const begun = runner.begin(confirmed)
    expect(begun.ok).toBe(true)
    // The lockup is mined and the service is asked, and it says nothing but that the lockup is there.
    await untilFound(async () => (await service.swapStatus(swap.id))?.status === 'transaction.confirmed' ? true : undefined, 'the lockup at the service', runContext(dir, logged, () => boltz.errors.join(' | ')))
    const behind = swap.timeoutBlockHeight - await wallet.esplora.tip()
    expect(behind).toBeGreaterThan(0)
    expect(behind).toBeLessThanOrEqual(SWAP_BLOCKS)
    await (bitcoin as BitcoindEsplora).mine(behind)
    expect(await outcomeOf(begun, logged)).toBe('failed')
    await runner.settled()
    await stopMining()
    stopMining = undefined

    expect(refunds.signed).toBe(1)
    expect(refunds.asked).toBe(1)
    expect(refunds.paths).toEqual([FRESH.path])
    expect(store.find(swap.address)).toMatchObject({ refundAddress: FRESH.address, refundAddressPath: FRESH.path })
    expect(swap.claimId).toBeUndefined()
    expect(keptPayments(dir).payments[0]?.legs.map((leg) => leg.state)).toEqual(['refunded'])
    expect(store.find(swap.address)?.settledAt).toBeDefined()
    // What came back is the lockup less the fee of the lockup and the fee of the refund, and it came to the fresh address: the address that funded the lockup got none of it.
    const refund = (await wallet.esplora.utxos(FRESH.address)).map((coin) => BigInt(coin.sats))
    expect(refund).toHaveLength(1)
    expect(refund[0]).toBeGreaterThan(BigInt(swap.expectedAmount) - 10_000n)
    expect(refund[0]).toBeLessThan(BigInt(swap.expectedAmount))
    expect(before - await held()).toBeGreaterThanOrEqual(BigInt(swap.expectedAmount))
    const lost = before - await held() - (await heldAt(FRESH.address))
    expect(lost).toBeGreaterThan(0n)
    expect(lost).toBeLessThan(10_000n)
    expect(await wallet.esplora.utxos(swap.address)).toEqual([])
    expect(logged).toEqual([])

    // A later direct Bitcoin payment spends those coins: the wallet's Crypto accepts the coin at the refund's index, names the index to the signer, and the
    // signer derives the key from the seed and signs it, and the chain takes the transaction. The main address and its change hold nothing, so nothing else pays.
    const index = Number(FRESH.path.split('/').at(-1))
    const payee = regtestKey(91).address
    const payer = { origin: 'https://shop.example' }
    const owed = 50_000n
    const graces = createGraces(Date.now, () => performance.now())
    const without = seedWallet(wallet, [])
    expect(await without.ports.btc.coins(without.main, signal)).toEqual([])
    await expect(signPayment({ now: Date.now, graces, ...without.ports }, { payer, destination: payee, amount: owed }, signal)).rejects.toThrow(/does not hold enough/)

    const person = seedWallet(wallet, [index])
    expect((await person.ports.btc.coins(person.main, signal)).map((coin) => [coin.address, BigInt(coin.sats)])).toEqual([[FRESH.address, refund[0]]])
    const deps = { now: Date.now, graces, ...person.ports }
    const paid = await signPayment(deps, { payer, destination: payee, amount: owed }, signal)
    expect(person.requests.map((request) => request.ownIndexes)).toEqual([[index]])
    let leg: LegState = { executor: 'direct-transfer', phase: 'signed', network: 'bitcoin', payer: payer.origin, from: paid.from, signedHex: bytesToHex(paid.raw), txid: paid.txid, expected: { kind: 'bitcoin', to: payee, amount: owed.toString() }, signedAt: Date.now() }
    leg = await advanceBitcoin(deps, leg, signal)
    expect(leg.phase).toBe('confirming')
    await (bitcoin as BitcoindEsplora).mine(1)
    leg = await advanceBitcoin(deps, leg, signal)
    expect(leg.phase).toBe('done')
    expect(await heldAt(payee)).toBe(owed)
    expect(await wallet.esplora.utxos(FRESH.address)).toEqual([])
    // The change goes back to change 0 of the main index, not to the refund's address.
    const change = (await wallet.esplora.utxos(ownAddress(BIP84(0, 1, 1), 'p2wpkh', 'regtest'))).map((coin) => BigInt(coin.sats))
    expect(change).toHaveLength(1)
    expect(refund[0] as bigint - owed - (change[0] as bigint)).toBeGreaterThan(0n)
    expect(refund[0] as bigint - owed - (change[0] as bigint)).toBeLessThan(5_000n)
  }, 600_000)
})
