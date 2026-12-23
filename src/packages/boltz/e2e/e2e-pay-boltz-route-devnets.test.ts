// A whole route against local chains: Bitcoin into a Lightning invoice, on a Bitcoin regtest. The planner composes the route as the payment sheet
// does and the runner carries it: the swap of the package over the browser's channel, executor and later step, against a model of Boltz
// (pay-route-boltz.test-helpers.ts), since Boltz's regtest image serves no explorer for the browser's Bitcoin reads; its swaps are checked by the same
// code that checks Boltz's. Opt-in and skipped, with the reason printed, unless ORIVON_DEVNETS=1 is set and Docker answers
// (test/support/devnets/README.md).
//
//   ORIVON_DEVNETS=1 npx vitest run --config test/vitest.e2e.config.ts src/packages/boltz/e2e/e2e-pay-boltz-route-devnets.test.ts
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { confirmedLeg } from '../../../main/payments/executors/executor.js'
import type { ConfirmedLeg, LegExecutor } from '../../../main/payments/executors/executor.js'
import { createPlaceLedger } from '../../../main/payments/executors/place-ledger.js'
import { BITCOIN_ASSET, LIGHTNING } from '../../../payments/assets.js'
import { checkQuotedLeg } from '../../../payments/check-quote.js'
import { validInvoice } from '../../../payments/tests/invoice-builder.js'
import type { PaymentAsk } from '../../../payments/types.js'
import { readSignedBitcoinTransaction } from '../../../wallet/btc/btc-signed.js'
import { BIP84, ownAddress } from '../../../wallet/btc/tests/psbt-fixtures.js'
import { readSpendingTransaction } from '../../../wallet/btc/swap-spend.js'
import { skipReason } from '../../../../test/support/devnets/anvil.js'
import { startBitcoindEsplora } from '../../../../test/support/devnets/bitcoind-esplora.js'
import type { BitcoindEsplora } from '../../../../test/support/devnets/bitcoind-esplora.js'
import { keepMining, regtestKey, regtestWallet, untilFound } from '../../../../test/support/pay-route-bitcoin-support.js'
import type { RegtestWallet } from '../../../../test/support/pay-route-bitcoin-support.js'
import { confirmedRoute, keptPayments, outcomeOf, plannedRoutes, routeRunner } from '../../../../test/support/pay-route-support.js'
import type { KeptLeg } from '../../../../test/support/pay-route-support.js'
import { hostSwap } from '../../../../test/support/pay-channel-support.js'
import { directExecutor, transferFacilitator } from '../../wallet/transfer/tests/transfer-facilitator.js'
import { BOLTZ_CODE, BTC_READ_CODE, SWAP_DECLARATION, SWAP_DECLARATION_ID } from '../integration/declaration.js'
import { createSwapRow } from '../integration/swap-row.js'
import { boltzCode, boltzPorts, startHonestBoltz, SWAP_BLOCKS } from './pay-route-boltz.test-helpers.js'
import type { HonestBoltz, MadeSwap, RefundsSeen } from './pay-route-boltz.test-helpers.js'
import { seedWallet } from './pay-route-own-coins-support.js'
import type { SeedWallet } from './pay-route-own-coins-support.js'

const DEVNETS = skipReason()
if (DEVNETS !== undefined) console.log(`[devnets] e2e-pay-boltz-route-devnets is skipped: ${DEVNETS}`)

const ORIGIN = 'https://boltz.orivon.eth'
const signal = new AbortController().signal

/** What a failed wait says about the run: what the runner logged and what it keeps on disk. */
function runContext (dir: string, logged: readonly string[], more: () => string = () => ''): () => string {
  return () => {
    let kept = 'nothing kept'
    try { kept = JSON.stringify(keptPayments(dir)) } catch { /* no file yet */ }
    return `The runner logged: ${logged.join(' | ')}. It keeps: ${kept}. ${more()}`
  }
}

/** A plain payment of `amount` satoshis to `payee`, as the person confirmed it. */
async function directLeg (payee: string, amount: bigint, payer: { readonly origin: string }): Promise<ConfirmedLeg> {
  const facilitator = transferFacilitator({ payee: async () => 'payable', now: Date.now, testNetworks: () => false, receiptsProvable: () => true, ethereumChain: async () => 1, ethereumFees: async () => null, bitcoinFeeRate: async () => 2 })
  const request = { from: BITCOIN_ASSET, to: BITCOIN_ASSET, amount }
  const [quoted] = await facilitator.quote(request)
  const checked = checkQuotedLeg(quoted, request, facilitator, Date.now(), { maxQuoteLifetimeMs: 300_000 })
  if (!('leg' in checked)) throw new Error(`the quote was dropped: ${checked.drop}`)
  return confirmedLeg({ leg: checked.leg, prepared: await facilitator.prepare(checked.leg, { destination: payee }), destination: payee, payer })
}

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

  /** A person with the wallet and the swap of the package over `boltz`, and a payment of the invoice for `preimage`'s hash planned and prepared. */
  async function payment (preimage: Uint8Array) {
    const refunds: RefundsSeen = { signed: 0, asked: 0, paths: [] }
    const swapHost = hostSwap({
      origin: ORIGIN,
      declarationId: SWAP_DECLARATION_ID,
      declaration: SWAP_DECLARATION,
      name: 'Boltz',
      row: createSwapRow({ refusal: (words: string) => Object.assign(new Error(words), { code: 'invalid' }) }, { network: 'regtest' }),
      codes: { [BOLTZ_CODE]: boltzCode(boltz.api), [BTC_READ_CODE]: wallet.reads },
      ports: boltzPorts(wallet, FRESH, refunds),
      bitcoinKey: wallet.publicKey,
      nonces: createPlaceLedger()
    })
    const facilitators = [swapHost.facilitator]
    const invoice = validInvoice({ hash: sha256(preimage), hrp: 'lnbcrt1m', timestamp: Math.floor(Date.now() / 1000), expirySeconds: 86_400 })
    const ask: PaymentAsk = { unit: { symbol: 'BTC', decimals: 8 }, accepts: [{ asset: LIGHTNING, amount: '0.001' }] }
    const routes = await plannedRoutes(ask, [{ asset: BITCOIN_ASSET, balance: 1_000_000n }], facilitators, [{ asset: BITCOIN_ASSET, decimals: 8 }, { asset: LIGHTNING, decimals: 8 }])
    const route = routes.find((candidate) => candidate.legs.length === 1)
    if (route === undefined) throw new Error(`the planner composed no route of one leg: ${JSON.stringify(routes)}`)
    expect(route.legs.map((leg) => [leg.facilitator, leg.mechanism, leg.from.asset, leg.to.asset])).toEqual([[swapHost.id, 'lightning', 'BTC', 'BTC']])
    const confirmed = await confirmedRoute(route, [invoice], facilitators, ask, '0.001')
    const id = [...boltz.swaps.keys()].at(-1) as string
    const runnerOptions = { executors: { [swapHost.id]: swapHost.executor }, facilitators }
    return { refunds, runnerOptions, confirmed, swap: boltz.swaps.get(id) as MadeSwap, route }
  }

  /** The leg the runner keeps, with what it holds. */
  const keptLeg = (dir: string): KeptLeg | undefined => keptPayments(dir).payments[0]?.legs[0]

  const heldAt = async (address: string): Promise<bigint> => (await wallet.esplora.utxos(address)).reduce((sum, coin) => sum + BigInt(coin.sats), 0n)
  const held = async (): Promise<bigint> => await heldAt(wallet.address)

  it.skipIf(DEVNETS !== undefined)('pays a 100,000 satoshi invoice: the coins are locked on chain, the service pays the invoice and claims them with its preimage, and the leg ends on that claim', async () => {
    const before = await held()
    const { refunds, runnerOptions, confirmed, swap, route } = await payment(PREIMAGE)
    expect(route.legs[0]?.output).toBe(BigInt(SATS))
    stopMining = keepMining(bitcoin as BitcoindEsplora)
    const { runner, logged, dir } = routeRunner(runnerOptions)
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
    // Neither the swap's making nor its being claimed takes an address of the wallet's for a refund.
    expect(refunds.asked).toBe(0)
    expect(keptPayments(dir).payments).toEqual([])
    expect(logged).toEqual([])
  }, 480_000)

  it.skipIf(DEVNETS !== undefined)('takes the coins back when the service never pays: the refund is final at the swap\'s height, signed with the refund key, lands on the fresh address taken when it fell due and kept with the leg, and not on the one that funded the lockup, ends the payment as failed, and the coins it brought back are spent by a later direct Bitcoin payment', async () => {
    boltz.mode = 'sleeps'
    const before = await held()
    const { refunds, runnerOptions, confirmed, swap } = await payment(SLEEPING_PREIMAGE)
    const service = boltzCode(boltz.api)
    stopMining = keepMining(bitcoin as BitcoindEsplora)
    const { runner, logged, dir } = routeRunner(runnerOptions)
    const begun = runner.begin(confirmed)
    expect(begun.ok).toBe(true)
    // The lockup is mined and the service is asked, and it says nothing but that the lockup is there.
    await untilFound(async () => ((await service['swapStatus']?.(swap.id)) as { status: string } | null)?.status === 'transaction.confirmed' ? true : undefined, 'the lockup at the service', runContext(dir, logged, () => boltz.errors.join(' | ')))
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
    expect(swap.claimId).toBeUndefined()
    expect(keptLeg(dir)).toMatchObject({ state: 'refunded', held: { payTo: { address: FRESH.address, path: FRESH.path } } })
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
    const paying = (from: SeedWallet): LegExecutor => directExecutor({ now: Date.now, monotonic: () => performance.now(), testNetworks: () => false, receiptsProvable: () => true, portsFor: () => from.ports, source: from.source })
    const direct = await directLeg(payee, owed, payer)
    const without = seedWallet(wallet, [])
    expect(await without.ports.btc.coins(without.main, signal)).toEqual([])
    await expect(paying(without).start(direct, signal)).rejects.toThrow(/does not hold enough/)

    const person = seedWallet(wallet, [index])
    expect((await person.ports.btc.coins(person.main, signal)).map((coin) => [coin.address, BigInt(coin.sats)])).toEqual([[FRESH.address, refund[0]]])
    const executor = paying(person)
    let leg = await executor.start(direct, signal)
    expect(person.requests.map((request) => request.ownIndexes)).toEqual([[index]])
    leg = await executor.advance(leg, signal)
    expect(leg.phase).toBe('confirming')
    await (bitcoin as BitcoindEsplora).mine(1)
    leg = await executor.advance(leg, signal)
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
