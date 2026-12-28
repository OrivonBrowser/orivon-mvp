// A leg that needs a key of the person's and a step after a wait, in the real shell, over the fixture facilitator: it takes a key at `prepare` and gets the
// public half alone, the person pays the lock it names, it says a step is due, and the person signs that step to take the coins back. With the facilitator
// removed in between, the payment says which site to add back, and added back the coins return. The spec stands for the facilitator's service: it builds the
// lock from the public key and the step from the address the browser asks it to pay.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-facilitator-step.test.ts
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'
import { Script, Transaction } from '@scure/btc-signer'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { encodeAddress, decodeAddress } from '../../src/packages/coin-lib/btc/btc-address.js'
import { buildSwapRefund, refundOutput } from '../../src/packages/coin-lib/btc/swap-refund.js'
import type { RefundTree } from '../../src/packages/coin-lib/btc/swap-refund.js'
import { BIP84, funding, ownScript } from '../../src/packages/coin-lib/btc/tests/psbt-fixtures.js'
import { validInvoice } from '../../src/payments/tests/invoice-builder.js'
import { keyOf } from '../../src/packages/boltz/integration/tests/swap-builder.js'
import { EVERY_LEG } from '../apps/integrations/swap-facilitator/site.mjs'
import { confirmGone, pressConfirm } from '../support/confirm-support.js'
import { entryPath, openIntegrations, pressArmed } from '../support/integrations-page-support.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { startEsploraNames, TIP_HEIGHT } from '../support/esplora-fixture.js'
import type { EsploraNames } from '../support/esplora-fixture.js'
import { startEthRpcFixture } from '../support/eth-rpc-fixture.js'
import { QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { noNativeDialogs, stubNativeDialogs } from '../support/question-support.js'
import { tabIds, waitFor } from '../support/smoke-helpers.mjs'
import { newPaySite } from './pay-sheet-support.js'
import { view as paymentsView } from './payments-support.js'
import { behave, facilitatorSeen, installFrom, launchSwapRig, SWAP_ORIGIN, SWAP_PRINCIPAL } from './swap-facilitator-support.js'
import type { SwapRun } from './swap-facilitator-support.js'
import { addSwapSite, askToPay, holdingTokens, nextSignature, payBy } from './swap-pay-support.js'
import type { AppServer } from './use-support.js'

const MERCHANT = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4'
const PAYING = 'bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu'
const COIN = funding([{ script: ownScript(BIP84(0), 'p2wpkh'), amount: 2_000_000n }], 1)
const LOCK_HEIGHT = TIP_HEIGHT + 100
const servers: AppServer[] = []

afterAll(async () => {
  await Promise.all(servers.map(async (server) => { await server.close() }))
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** The lock of the fixture service: the person's leaf beside a claim of the service's own, under a key that is nobody's. */
const lockOf = (refundKey: string): RefundTree => ({ refundPublicKey: hexToBytes(refundKey), timeoutBlockHeight: LOCK_HEIGHT, internalKey: keyOf(1).subarray(1), claimLeaf: Script.encode([keyOf(2).subarray(1), 'CHECKSIG']) })

interface Locked {
  readonly run: SwapRun
  readonly names: EsploraNames
  readonly tree: RefundTree
  readonly lockScript: Uint8Array
  readonly site: AppServer
  readonly view: Page
  readonly close: () => Promise<void>
}

/** A Lightning invoice paid by the fixture's lock, as far as the deposit on the explorer. */
async function pay (id: string): Promise<Locked> {
  const chain = await startEthRpcFixture({ handle: holdingTokens })
  const names = await startEsploraNames({ coins: [{ address: PAYING, txid: COIN.txid, hex: bytesToHex(COIN.raw), sats: 2_000_000 }], mines: true })
  const run = await launchSwapRig(chain.url, { legs: EVERY_LEG, esplora: names })
  const close = async (): Promise<void> => { await run.close(); await names.close(); await chain.close() }
  try {
    await stubNativeDialogs(run.app)
    await addSwapSite(run.app)
    const { site, view } = await newPaySite(run.app, run.chrome, servers, id)
    const invoice = validInvoice({ hash: sha256(new Uint8Array(32).fill(0x21)), amountSats: 100_000, timestamp: Math.floor(Date.now() / 1000), expirySeconds: 86_400 })
    const sheet = await askToPay(run.app, site, view, { amount: { value: '0.001', unit: 'BTC' }, accepts: [{ code: 'BTC_0_1', to: MERCHANT, lightning: invoice }] })
    await payBy(sheet, 'BTC (Bitcoin) -> BTC (Test Swap) -> lnbc')
    await pressConfirm(sheet)

    let refundKey: string | undefined
    expect(await waitFor(async () => { refundKey = (await facilitatorSeen(run.app, SWAP_PRINCIPAL)).prepares.at(-1)?.details['refundKey'] as string | undefined; return refundKey !== undefined }, 30_000)).toBe(true)
    expect(refundKey).toMatch(/^0[23][0-9a-f]{64}$/)
    const tree = lockOf(refundKey as string)
    const lockScript = Script.encode(['OP_1', refundOutput(tree).outputKey])
    await behave(run.app, SWAP_PRINCIPAL, { lock: encodeAddress(lockScript, 'mainnet') })
    await pressConfirm(await nextSignature(run.app))
    expect(await waitFor(() => names.first.requests.some((each) => each.method === 'POST'), 60_000)).toBe(true)
    return { run, names, tree, lockScript, site, view, close }
  } catch (error) {
    await close()
    throw error
  }
}

/** The service says the step is due and writes it for the address it is asked to pay; the person signs it, and the coins come back. */
async function takeBack (locked: Locked): Promise<void> {
  const { run, names, tree, lockScript } = locked
  const sent = names.first.requests.find((each) => each.method === 'POST')?.body as string
  const deposit = Transaction.fromRaw(hexToBytes(sent), { allowUnknownInputs: true, allowUnknownOutputs: true, disableScriptCheck: true })
  const at = [...Array(deposit.outputsLength).keys()].find((index) => bytesToHex(deposit.getOutput(index).script as Uint8Array) === bytesToHex(lockScript)) as number
  await behave(run.app, SWAP_PRINCIPAL, { status: { state: 'step', words: 'Test Swap could not pay the invoice.' } })

  let asked: { address: string, feeRate: number } | undefined
  expect(await waitFor(async () => { asked = (await facilitatorSeen(run.app, SWAP_PRINCIPAL)).nexts.at(-1); return asked !== undefined }, 60_000)).toBe(true)
  const next = asked as { address: string, feeRate: number }
  // The address is one of the person's own that the paying address is not.
  expect(next.address).not.toBe(MERCHANT)
  expect(next.address).not.toBe(PAYING)
  const built = buildSwapRefund(tree, refundOutput(tree).outputKey, { txid: deposit.id, vout: at, sats: deposit.getOutput(at).amount as bigint }, decodeAddress(next.address)?.script as Uint8Array, next.feeRate)
  if (!built.ok) throw new Error(`the step was not built: ${built.reason}`)
  await behave(run.app, SWAP_PRINCIPAL, { spend: Buffer.from(built.psbt).toString('base64') })

  await pressConfirm(await nextSignature(run.app))
  expect(await waitFor(() => names.first.requests.filter((each) => each.method === 'POST').length === 2, 60_000)).toBe(true)
  expect(await waitFor(async () => (await paymentsView(run.app)).items[0]?.legs[0]?.icon === 'refunded', 60_000)).toBe(true)
  expect(await waitFor(async () => await confirmGone(run.app), 30_000)).toBe(true)
  expect(await noNativeDialogs(run.app)).toEqual([])
}

/** Removes the facilitator on the Integrations page and answers with what closes that page, so the paying tab is the one in front again. */
const remove = async (app: ElectronApplication, chrome: Page): Promise<() => Promise<void>> => {
  const before = await tabIds(chrome)
  const page = await openIntegrations(app, chrome, entryPath(`${SWAP_ORIGIN}#testswap`))
  await pressArmed(page.locator('button', { hasText: /^Remove$/ }).first())
  // Removing takes a second press of the same button, which now says what it will do.
  await pressArmed(page.locator('button', { hasText: /^Press again/ }).first())
  return async () => {
    for (const id of (await tabIds(chrome)).filter((tab: unknown) => !before.includes(tab))) await chrome.evaluate((tab: string) => { (window as unknown as { orivonShell: { closeTab: (id: string) => void } }).orivonShell.closeTab(tab) }, id as string)
  }
}

it('[app:pay-facilitator-later-step] takes a key of the person\'s for a leg, gives the facilitator its public half, and has the later step signed once it is due', async () => {
  const locked = await pay('pays-a-lock')
  try {
    await takeBack(locked)
  } finally {
    await locked.close()
  }
}, QA_TEST_TIMEOUT_MS)

it('[app:pay-facilitator-removed-mid-payment] says which site to add back when the facilitator of a payment under way is removed, and returns the coins once it is added back', async () => {
  const locked = await pay('pays-and-removes')
  const { app, chrome } = locked.run
  try {
    const closeIntegrations = await remove(app, chrome)
    expect(await waitFor(async () => /needs the integration from .*testswap\.eth.*Add it back in Integrations/.test((await paymentsView(app)).items[0]?.now ?? ''), 60_000)).toBe(true)
    expect((await installFrom(app, SWAP_ORIGIN, ['testswap'])).outcome).toBe('installed')
    // Starts the added facilitator's host, which the service's next words go to.
    await facilitatorSeen(app, SWAP_PRINCIPAL)
    await closeIntegrations()
    await takeBack(locked)
  } finally {
    await locked.close()
  }
}, QA_TEST_TIMEOUT_MS)
