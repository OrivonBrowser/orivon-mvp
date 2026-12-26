// A payment facilitator a site offers, from install to a signature, in the real shell. The install names the routes it offers and the node it
// reaches its own service through, and refuses a route the browser cannot carry out and a facilitator that asks for the person's keys; the
// quote it is asked for carries a pair of assets and an amount and nothing else; its route is ranked after the browser's own, shown as not rated;
// the destination goes to it only once the person has paid; and the signature it asks for is asked of the Account like any other, on a sheet
// whose facts are the browser's own decoding of the bytes and none of the facilitator's words. The Payments view lists it after the browser's own,
// with its site and a switch that takes it out of the person's payments and back.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-third-party-facilitator.test.ts
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { confirmGone, pressConfirm, pressReject, readConfirm, waitConfirm } from '../support/confirm-support.js'
import { startEthRpcFixture } from '../support/eth-rpc-fixture.js'
import type { RunningEthRpcFixture } from '../support/eth-rpc-fixture.js'
import { readInstalledEntries } from '../../src/main/integrations/registry-store.js'
import { assertNoElectronSurvivors, mainOutput } from '../support/launch-electron.mjs'
import { namesUnder, openIntegrations } from '../support/integrations-page-support.js'
import { profileOf } from '../web3/app-update-support.js'
import { answerQuestion, noNativeDialogs, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { DENIED_MESSAGE, ETH_TO, settled, statusOf } from './pay-support.js'
import { askPay, newPaySite, rowsOf } from './pay-sheet-support.js'
import { readRows } from './use-support.js'
import type { AppServer } from './use-support.js'
import { seam } from './channel-support.js'
import { BADLEG_ORIGIN, KEYS_ORIGIN, SWAP_NODE_PRINCIPAL, SWAP_ORIGIN, SWAP_PRINCIPAL, facilitatorSeen, installFrom, launchSwapRig, startHost } from './swap-facilitator-support.js'
import { addSwapSite, askToPay, holdingTokens, nextSignature, payBy } from './swap-pay-support.js'
import { EVERY_LEG } from '../apps/integrations/swap-facilitator/site.mjs'
import { startEsploraNames } from '../support/esplora-fixture.js'
import { BIP84, funding, ownScript } from '../../src/packages/coin-lib/btc/tests/psbt-fixtures.js'
import type { SwapRun } from './swap-facilitator-support.js'
import { WALLET_ACCOUNT_LABEL } from './wallet-package-support.js'

const servers: AppServer[] = []
let rpc: RunningEthRpcFixture
let run: SwapRun
let app: ElectronApplication
let chrome: Page

beforeAll(async () => {
  rpc = await startEthRpcFixture()
  run = await launchSwapRig(rpc.url)
  app = run.app
  chrome = run.chrome
  await stubNativeDialogs(app)
}, 240_000)

afterAll(async () => {
  await Promise.all(servers.map(async (server) => { await server.close() }))
  await run?.close().catch(() => {})
  await rpc?.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

async function outcomes (target: ElectronApplication): Promise<Array<{ readonly outcome: string }>> {
  return await target.evaluate(() => [...((globalThis as unknown as { __orivonDevIntegrationInstall: { outcomes: Array<{ outcome: string }> } }).__orivonDevIntegrationInstall.outcomes)])
}

/** What the payment came to when no signature sheet appeared: the sheets on screen, what each host was asked, the page's status, the saved payment and the shell's own lines about payments. */
async function stalled (site: AppServer, view: Page): Promise<string> {
  const sheets = await Promise.all(app.windows().filter((page) => page.url().includes('overlay=confirm-sheet') && !page.isClosed()).map(async (page) => (await page.evaluate(() => document.body.innerText).catch(String)).replace(/\s+/g, ' ').slice(0, 1200)))
  const dir = join(profileOf(app), 'payments')
  const saved = existsSync(dir) ? readdirSync(dir).map((name) => `${name}: ${readFileSync(join(dir, name), 'utf8').slice(0, 1500)}`) : []
  const lines = mainOutput(app).split('\n').filter((line) => /payment|strike|facilitator|integration:|executor/i.test(line) && !/Security Warning/.test(line)).slice(-30)
  return JSON.stringify({
    sheets,
    status: await statusOf(site, view).catch(String),
    facilitator: await facilitatorSeen(app, SWAP_PRINCIPAL).catch(String),
    node: await seam(app, 'call', SWAP_NODE_PRINCIPAL, 'nodeState').catch(String),
    saved,
    lines
  })
}

/** The sheet of the signature the payment asks for: the pay sheet draws it in the same window once the facilitator has answered, so wait until the routes are gone. */
async function signatureSheet (site: AppServer, view: Page): Promise<Page> {
  let found: Page | undefined
  const shown = await waitFor(async () => {
    try {
      const page = await waitConfirm(app, true, 3_000)
      if ((await page.locator('.cs-route').count()) !== 0) return false
      found = page
      return true
    } catch {
      return false
    }
  }, 60_000)
  if (!shown) throw new Error(`no sheet asked for the signature: ${await stalled(site, view)}`)
  return found as Page
}

/** The amount the page asks for, 25.00 USD, in the units of the USDC the facilitator was asked about. */
const ASKED = '25000000'

it('refuses a facilitator that declares a route the browser cannot carry out or uses a code that reaches the person\'s keys, and installs the sound one beside its node', async () => {
  const badLeg = await installFrom(app, BADLEG_ORIGIN, ['testswap'])
  expect(badLeg.outcome).not.toBe('installed')
  expect(JSON.stringify(badLeg)).toContain('cannot offer atomic-swap:BTC>XMR')

  const keyUse = await installFrom(app, KEYS_ORIGIN, ['testswap'])
  expect(keyUse.outcome).not.toBe('installed')
  expect(JSON.stringify(keyUse)).toContain('cannot use your keys or payments (ETH_0_1)')

  // The sound site is installed as a person does: the question lists what it offers and what it reaches, and Add to browser answers it.
  await app.evaluate((_, url) => { (globalThis as unknown as { __orivonDevIntegrationInstall: { install: (url: string) => void } }).__orivonDevIntegrationInstall.install(url as string) }, `${SWAP_ORIGIN}/`)
  const question = await waitQuestion(app, 90_000)
  await question.waitForSelector('.q:not(.arming)')
  const asked = await readQuestion(question)
  const rows = asked.choices.map((choice, index) => `${choice} [${asked.risks[index] ?? ''}]`)
  expect(rows.join('\n')).toMatch(/Payment: offers payment routes: swap ETH to USDC \[Medium\]/)
  // The code the node of the same site defines is read as defined: each group the facilitator would use is a row of its own, and the line under it names the node beside it as the one answering.
  expect(rows.join('\n')).toMatch(/TESTSWAP_NET_0_1@testswap\.eth/)
  const nodeRows = (await readRows(question)).filter((row) => row.words.includes('TESTSWAP_NET_0_1@testswap.eth'))
  expect(nodeRows.length).toBeGreaterThan(0)
  for (const row of nodeRows) expect(row.detail, row.words).toMatch(/Answered by Test Swap node \(beside it\)/)
  expect(rows.join('\n')).not.toContain('a standard this browser does not describe')
  await answerQuestion(app, 'Add to browser')
  expect(await waitFor(async () => (await outcomes(app)).some((each) => each.outcome === 'installed'), 90_000)).toBe(true)
  // Both hosts are running before the first site asks, as they are in a browser that has been open a while.
  await startHost(app, SWAP_NODE_PRINCIPAL)
  await facilitatorSeen(app, SWAP_PRINCIPAL)
  expect(await facilitatorSeen(app, SWAP_PRINCIPAL)).toMatchObject({ quotes: [], prepares: [], statuses: [] })
  expect(SWAP_NODE_PRINCIPAL).not.toBe(SWAP_PRINCIPAL)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:pay-third-party-facilitator-quotes-without-addresses] asks the facilitator for a pair and an amount only, lists its route as not rated after the browser\'s own in the person\'s order, tells it the destination only once the person has paid, and signs what it asked on a sheet of the browser\'s own words', async () => {
  const { site, view } = await newPaySite(app, chrome, servers, 'pay-third-party-facilitator')
  const sheet = await askPay(app, site, view, true)

  const rows = await rowsOf(sheet)
  const asked = await facilitatorSeen(app, SWAP_PRINCIPAL)
  expect(rows.some((entry) => entry.text.includes('(Test Swap)')), `no row of Test Swap among ${JSON.stringify(rows.map((entry) => entry.text))}; it was asked ${String(asked.quotes.length)} quotes`).toBe(true)
  const thirdParty = rows.findIndex((row) => row.text.includes('(Test Swap)'))
  // The browser's own routes come first on the sheet: a route that is not rated is ranked after them.
  expect(thirdParty).toBeGreaterThan(0)
  const row = rows[thirdParty]
  expect(row?.text).toMatch(new RegExp(`${WALLET_ACCOUNT_LABEL} from wallet\\.orivon\\.eth [0-9.]+ ETH`))
  expect(row?.text).toContain('ETH (Ethereum) -> USDC (Test Swap)')
  expect(row?.text).toContain('not rated')
  // The 0.9 USDC the facilitator states and the network's fee in ETH, together in dollars at the price the fixture's feed gives.
  expect(row?.text).toMatch(/fee \d+\.\d\d USD /)
  expect(row?.text).toMatch(/about 2 min/)
  expect(row?.broken).toBe('')
  // It lands after the browser's own three facilitators in the person's order, which is what ranks a route that is not rated.
  const placed = readInstalledEntries(profileOf(app)).find((entry) => entry.id === `${SWAP_ORIGIN}#testswap`)
  expect(placed?.order).toBeGreaterThanOrEqual(3)

  // What the facilitator was sent before Pay is the pair and the amount, and nothing that says who asks or who is paid.
  const before = await facilitatorSeen(app, SWAP_PRINCIPAL)
  expect(before.quotes.length).toBeGreaterThan(0)
  for (const quote of before.quotes) {
    expect(quote).toEqual({ from: { standard: 'ETH_0_1', asset: 'ETH' }, to: { standard: 'ETH_0_1', asset: 'USDC' }, amount: ASKED })
  }
  expect(JSON.stringify(before.quotes)).not.toContain(site.origin)
  expect(JSON.stringify(before.quotes)).not.toContain('order-1042')
  expect(before.prepares).toEqual([])

  // Pay with the facilitator's row: it learns the destination now, and the Account is asked to sign what it asked for.
  await sheet.locator('.cs-route').nth(thirdParty).locator('.cs-route-line').click()
  await sheet.waitForSelector(`.cs-route:nth-child(${String(thirdParty + 1)})[data-selected]`)
  await sheet.waitForSelector('.cs[data-phase]:not(.arming)')
  await pressConfirm(sheet)
  const signing = await signatureSheet(site, view)
  const said = await readConfirm(signing)
  expect(said.asker).toContain(site.origin.replace('http://', ''))
  // The facts are the browser's decoding of the bytes: the facilitator's own words (its refund promise, its name) are nowhere on the sheet.
  const everything = JSON.stringify(said)
  expect(everything).not.toContain('sends your Ether back')
  expect(everything).not.toContain('Test Swap')
  expect(everything).toContain('Contract call')
  expect(everything).toContain('0x5555555555555555555555555555555555555555')

  const after = await facilitatorSeen(app, SWAP_PRINCIPAL)
  expect(after.prepares).toHaveLength(1)
  expect(after.prepares[0]?.details).toMatchObject({ destination: ETH_TO })
  expect(Object.keys(after.prepares[0]?.details ?? {}).every((key) => key === 'destination' || key === 'refundAddress')).toBe(true)
  expect(Object.keys(after.prepares[0]?.leg ?? {}).sort()).toEqual(['contracts', 'custody', 'duration', 'expiresAt', 'fee', 'from', 'ifItFails', 'input', 'mechanism', 'output', 'steps', 'target', 'to', 'whoCanStop'])

  // The person says no: nothing was signed or sent, and the page is told it was denied.
  await pressReject(signing)
  const ended = await settled(site, view, 0)
  expect(ended.ended?.error).toBeDefined()
  expect(await statusOf(site, view)).not.toBe('paid')
  expect(await waitFor(async () => await confirmGone(app), 30_000)).toBe(true)
  expect(DENIED_MESSAGE.length).toBeGreaterThan(0)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('lists the facilitator in the Payments view after the browser\'s own, and its switch takes it out of the person\'s payments and back', async () => {
  const page = await openIntegrations(app, chrome, '/type/payment')
  await page.waitForSelector('.irow .row-name')
  const names = await namesUnder(page, 'Facilitators')
  expect(names).toContain('Test Swap')
  expect(names.indexOf('Test Swap')).toBeGreaterThan(0)
  const row = page.locator('.irow', { hasText: 'Test Swap' })
  expect(await row.locator('.row-origin').textContent()).toContain('testswap.eth')
  expect(await row.locator('.switch input').getAttribute('aria-label')).toBe('Test Swap is on')
  const stateOf = (): string | undefined => readInstalledEntries(profileOf(app)).find((entry) => entry.id === `${SWAP_ORIGIN}#testswap`)?.state
  await row.locator('.switch').click()
  expect(await waitFor(async () => (await row.locator('.switch input').getAttribute('aria-label')) === 'Test Swap is off')).toBe(true)
  expect(await waitFor(() => stateOf() === 'off')).toBe(true)
  await row.locator('.switch').click()
  expect(await waitFor(async () => (await row.locator('.switch input').getAttribute('aria-label')) === 'Test Swap is on')).toBe(true)
  expect(await waitFor(() => stateOf() === 'on')).toBe(true)
}, QA_TEST_TIMEOUT_MS)

/** A Bitcoin address that is not the person's. */
const MERCHANT = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4'
/** The address the wallet of the test phrase pays from, and a coin it holds. */
const PAYING = 'bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu'
const COIN = funding([{ script: ownScript(BIP84(0), 'p2wpkh'), amount: 2_000_000n }], 1)

it('[app:pay-third-party-facilitator-every-shape] asks a signature for a token allowed through Permit2 and a payout in Ether, for a Bitcoin deposit with its memo, and for Ether that pays Bitcoin', async () => {
  const chain = await startEthRpcFixture({ handle: holdingTokens })
  const names = await startEsploraNames({ coins: [{ address: PAYING, txid: COIN.txid, hex: Buffer.from(COIN.raw).toString('hex'), sats: 2_000_000 }], mines: true })
  const every = await launchSwapRig(chain.url, { legs: EVERY_LEG, esplora: names })
  try {
    await stubNativeDialogs(every.app)
    await addSwapSite(every.app)
    const pay = async (id: string, request: unknown, route: string): Promise<{ sheet: Page, site: AppServer, view: Page }> => {
      const { site, view } = await newPaySite(every.app, every.chrome, servers, id)
      const sheet = await askToPay(every.app, site, view, request)
      await payBy(sheet, route)
      await pressConfirm(sheet)
      return { sheet: await nextSignature(every.app), site, view }
    }
    const refuseSignature = async (signing: Page, site: AppServer, view: Page): Promise<void> => {
      await pressReject(signing)
      expect((await settled(site, view, 0)).ended?.error).toBeDefined()
      expect(await waitFor(async () => await confirmGone(every.app), 30_000)).toBe(true)
    }

    // Permit2: the first signature the person reads is the token's approval to Permit2, in the browser's own decoding.
    const token = await pay('pays-through-permit2', { amount: { value: '0.01', unit: 'ETH' }, accepts: [{ code: 'ETH_0_1', to: ETH_TO }] }, 'USDC (Ethereum) -> ETH (Test Swap)')
    expect(JSON.stringify(await readConfirm(token.sheet))).toMatch(/0x000000000022D473030F116dDEE9F6B43aC78BA3/i)
    await refuseSignature(token.sheet, token.site, token.view)

    // A Bitcoin deposit with a memo, paid out in Ether: one Bitcoin signature of exactly what the quote took in.
    const deposit = await pay('pays-by-deposit', { amount: { value: '0.01', unit: 'ETH' }, accepts: [{ code: 'ETH_0_1', to: ETH_TO }] }, 'BTC (Bitcoin) -> ETH (Test Swap)')
    const read = JSON.stringify(await readConfirm(deposit.sheet))
    expect(read).toContain('bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq')
    expect(read).toContain(`=:ETH.ETH:${ETH_TO.slice(2, 12)}`)
    await refuseSignature(deposit.sheet, deposit.site, deposit.view)

    // Ether in, Bitcoin out: the destination reaches the facilitator only now, and the one signature is a call with the Ether.
    const out = await pay('pays-bitcoin', { amount: { value: '0.001', unit: 'BTC' }, accepts: [{ code: 'BTC_0_1', to: MERCHANT }] }, 'ETH (Ethereum) -> BTC (Test Swap)')
    expect(JSON.stringify(await readConfirm(out.sheet))).toContain('0x5555555555555555555555555555555555555555')
    await refuseSignature(out.sheet, out.site, out.view)

    const seen = await facilitatorSeen(every.app, SWAP_PRINCIPAL)
    expect(seen.prepares.map((each) => each.details['destination'])).toEqual([ETH_TO, ETH_TO, MERCHANT])
    expect(JSON.stringify(seen.quotes)).not.toContain(MERCHANT)
    expect(chain.sends).toEqual([])
    expect(names.first.requests.filter((each) => each.method === 'POST')).toEqual([])
  } finally {
    await every.close()
    await names.close()
    await chain.close()
  }
}, QA_TEST_TIMEOUT_MS)
