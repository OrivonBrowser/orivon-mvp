// What a page gets from ETH_PRICE_0_1 and BTC_PRICE_0_1 through orivon.use, from a real page in the real shell, against a fixture
// JSON-RPC endpoint standing in for the Ethereum node: the price is one read of the coin's Chainlink feed through that node, in
// dollars, as one source; the question names the prices node as a hidden program of its own origin, rated as an installed node is (not rated until the Web3 Score judges it, and never above the Ethereum node it reads through); an old, empty or
// missing feed answer is the page's `unavailable`, and so is a currency other than dollars.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/nodes/e2e/e2e-price-feeds.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { assertNoElectronSurvivors } from '../../../../test/support/launch-electron.mjs'
import { BTC_USD_PROXY, ETH_USD_PROXY, LATEST_ROUND_DATA, freshFeeds, startEthRpcFixture } from '../../../../test/support/eth-rpc-fixture.js'
import type { RunningEthRpcFixture } from '../../../../test/support/eth-rpc-fixture.js'
import { answerQuestion, noNativeDialogs, questionGone, stubNativeDialogs, waitQuestion } from '../../../../test/support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { chooseCode, openIntegrations } from '../../../../test/support/integrations-page-support.js'
import { askUseTracked, openSite, readRows, runCode, verifierListening } from '../../../../test/integrations/code-support.js'
import type { AppServer } from '../../../../test/integrations/code-support.js'

const ETH_PRICE = 'ETH_PRICE_0_1'
const BTC_PRICE = 'BTC_PRICE_0_1'
/** How far from now the time of a price may be: the fixture's round is a few seconds old. */
const TIME_SLACK_MS = 5 * 60_000

let app: ElectronApplication
let chrome: Page
let fixture: RunningEthRpcFixture
const servers: AppServer[] = []

beforeAll(async () => {
  fixture = await startEthRpcFixture()
  const launched = await launchShell({ env: { ORIVON_TEST_ETH_FIXTURES: JSON.stringify({}), ORIVON_TEST_ETH_RPC: fixture.url } })
  app = launched.app
  chrome = launched.chrome
  await stubNativeDialogs(app)
  expect(await verifierListening(app)).toBe(true)
}, 120_000)

afterAll(async () => {
  await app.close().catch(() => {})
  await Promise.all(servers.map(async (server) => { await server.close() }))
  await fixture.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** The feeds the endpoint was asked to read since the last call of this, in order. */
function feedsRead (): string[] {
  const read = fixture.calls
    .filter((call) => call.method === 'eth_call')
    .map((call) => call.params[0] as { to?: string, data?: string })
    .filter((transaction) => transaction.data === LATEST_ROUND_DATA)
    .map((transaction) => transaction.to?.toLowerCase() ?? '')
  fixture.calls.length = 0
  return read
}

const priceOf = (step: unknown): { price: string, at: number, sources: number } | null =>
  typeof step === 'object' && step !== null && 'ok' in step && step.ok === true && 'value' in step ? step.value as { price: string, at: number, sources: number } : null

it('[app:eth-price-0-1-reads-chainlink] the price of ether is the dollars of the ETH / USD feed read through the Ethereum node as one source; an old or empty answer, a currency other than dollars and a currency no one has are refused', async () => {
  const opened = await openSite(app, chrome, 'eth-price')
  servers.push(opened.site)
  const { site, view } = opened

  // The person is asked about the code alone, and the row names who answers and how the integration is rated.
  const asked = askUseTracked(site, view, [ETH_PRICE])
  const panel = await waitQuestion(app)
  await panel.waitForSelector('.q:not(.arming)')
  const rows = await readRows(panel)
  expect(rows.map((row) => row.tag)).toEqual([ETH_PRICE])
  expect(rows[0]?.detail).toContain('Answered by Chainlink prices (a hidden program of nodes.orivon.eth) · Integration not rated')
  await answerQuestion(app, 'Allow on this site')
  const outcome = await asked.outcome
  expect(outcome).toMatchObject({ handles: [{ code: ETH_PRICE }] })
  expect('handles' in outcome && outcome.handles[0]?.functions.slice().sort()).toEqual(['price'])

  feedsRead()
  const run = await runCode(site, view, ETH_PRICE, [
    { fn: 'price', args: ['USD'] },
    { fn: 'price', args: ['EUR'] },
    { fn: 'price', args: ['XXX'] }
  ])
  const [dollars, euros, nonsense] = run.steps
  const price = priceOf(dollars)
  expect(price).toMatchObject({ price: '2225.91664788', sources: 1 })
  expect(Math.abs((price?.at ?? 0) - Date.now())).toBeLessThan(TIME_SLACK_MS)
  expect(euros).toEqual({ ok: false, code: 'unavailable' })
  expect(nonsense).toEqual({ ok: false, code: 'invalid' })
  // One read of the ether feed for the dollars, and none for a currency nothing here answers or one that does not exist.
  expect(feedsRead()).toEqual([ETH_USD_PROXY])

  // A feed answer older than two hours, and one that is not a price, are not shown as a price.
  fixture.feeds.ageSeconds = 3 * 3600
  const old = await runCode(site, view, ETH_PRICE, [{ fn: 'price', args: ['USD'] }])
  expect(old.steps).toEqual([{ ok: false, code: 'unavailable' }])
  fixture.feeds.ageSeconds = freshFeeds().ageSeconds
  fixture.feeds.ethAnswer = 0n
  const empty = await runCode(site, view, ETH_PRICE, [{ fn: 'price', args: ['USD'] }])
  expect(empty.steps).toEqual([{ ok: false, code: 'unavailable' }])
  fixture.feeds.ethAnswer = freshFeeds().ethAnswer
  expect(feedsRead()).toEqual([ETH_USD_PROXY, ETH_USD_PROXY])

  // With the feed answering again, the price is back.
  const again = await runCode(site, view, ETH_PRICE, [{ fn: 'price', args: ['USD'] }])
  expect(priceOf(again.steps[0])).toMatchObject({ price: '2225.91664788', sources: 1 })
  expect(await questionGone(app)).toBe(true)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS * 2)

it('[app:btc-price-0-1-reads-chainlink] the price of bitcoin is the dollars of the BTC / USD feed read through the Ethereum node, a feed of its own beside the ether one, and a currency other than dollars is refused', async () => {
  const opened = await openSite(app, chrome, 'btc-price', [{ code: BTC_PRICE, groups: ['read'] }])
  servers.push(opened.site)
  const { site, view } = opened

  feedsRead()
  const run = await runCode(site, view, BTC_PRICE, [
    { fn: 'price', args: ['USD'] },
    { fn: 'price', args: ['CHF'] }
  ])
  expect(run.functions).toEqual(['price'])
  const [dollars, francs] = run.steps
  const price = priceOf(dollars)
  expect(price).toMatchObject({ price: '77061.93', sources: 1 })
  expect(Math.abs((price?.at ?? 0) - Date.now())).toBeLessThan(TIME_SLACK_MS)
  expect(francs).toEqual({ ok: false, code: 'unavailable' })
  expect(feedsRead()).toEqual([BTC_USD_PROXY])

  // The two coins are read from their own feeds: changing the ether one changes nothing here.
  fixture.feeds.ethAnswer = 1n
  const unchanged = await runCode(site, view, BTC_PRICE, [{ fn: 'price', args: ['USD'] }])
  fixture.feeds.ethAnswer = freshFeeds().ethAnswer
  expect(priceOf(unchanged.steps[0])).toMatchObject({ price: '77061.93' })
  expect(feedsRead()).toEqual([BTC_USD_PROXY])
  expect(await questionGone(app)).toBe(true)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS * 2)

it('[app:eth-price-0-1-reads-chainlink] the Integrations page lists Chainlink prices under the Ether price and under the Bitcoin price it also answers, as a row of its own under each, each saying it uses ETH_NET_0_1_READONLY and no word of someone else answering', async () => {
  const page = await openIntegrations(app, chrome, `/type/network-node?code=${ETH_PRICE}`)
  const group = (code: string) => page.locator('section.group', { has: page.locator('h3.group-head', { hasText: code }) })
  const ether = group(ETH_PRICE)
  expect(await ether.locator('.irow .row-name').allTextContents()).toEqual(['Chainlink prices'])
  // This build keeps the light client off, so nothing answers the Ethereum node and the line says so.
  expect(await ether.locator('.row-uses').allTextContents()).toEqual(['Uses ETH_NET_0_1_READONLY: nothing answers it'])
  expect(await ether.locator('.row-note').count()).toBe(0)
  expect(await ether.locator('.irow.served-row').count()).toBe(0)
  // The page draws one code at a time, so the Ether price's grips are counted while it is drawn, to be compared with the Bitcoin price's once that one is.
  const etherGrips = await ether.locator('.drag-grip').count()
  expect(etherGrips).toBe(1)
  await chooseCode(page, BTC_PRICE)
  const bitcoin = group(BTC_PRICE)
  expect(await bitcoin.locator('.irow .row-name').allTextContents()).toEqual(['Chainlink prices'])
  expect(await bitcoin.locator('.row-uses').allTextContents()).toEqual(['Uses ETH_NET_0_1_READONLY: nothing answers it'])
  // The prices node holds a row for each code it answers, so under neither is the row a copy that serves the group from another key.
  expect(await bitcoin.locator('.irow.served-row').count()).toBe(0)
  expect(await bitcoin.locator('.drag-grip').count()).toBe(etherGrips)
  expect(await bitcoin.locator('.empty-key').count()).toBe(0)
  expect(await bitcoin.getByRole('button', { name: /^Find one/ }).count()).toBe(0)
  expect(await page.getByText(/Answered by/).count()).toBe(0)

  // Each row is addressed once: every element that keeps the keyboard across a redraw, and every row a drag reads, has a name of its own, and the name under the Bitcoin price is not the one under the Ether price.
  const keysOf = async (): Promise<{ focus: Array<string | null>, rows: Array<string | null> }> => ({
    focus: await page.locator('[data-focus]').evaluateAll((elements) => elements.map((element) => element.getAttribute('data-focus'))),
    rows: await page.locator('.irow[data-row-key]').evaluateAll((elements) => elements.map((element) => element.getAttribute('data-row-key')))
  })
  const underBitcoin = await keysOf()
  await chooseCode(page, ETH_PRICE)
  const underEther = await keysOf()
  for (const keys of [underBitcoin, underEther]) {
    expect(new Set(keys.focus).size).toBe(keys.focus.length)
    expect(new Set(keys.rows).size).toBe(keys.rows.length)
  }
  expect(underBitcoin.rows.filter((key) => underEther.rows.includes(key))).toEqual([])
  await chooseCode(page, BTC_PRICE)

  // Its switch acts on the row under its own code: turned off under the Bitcoin price, the row stays there drawn as off and the row under the Ether price stays on.
  const rowOf = (where: typeof ether) => where.locator('.irow', { hasText: 'Chainlink prices' })
  const isOn = async (where: typeof ether): Promise<boolean> => await rowOf(where).locator('.switch input').isChecked()
  await rowOf(bitcoin).locator('.switch').click()
  expect(await waitFor(async () => !(await isOn(bitcoin)))).toBe(true)
  expect(await bitcoin.locator('.empty-key').count()).toBe(0)
  await chooseCode(page, ETH_PRICE)
  expect(await isOn(ether)).toBe(true)
  await chooseCode(page, BTC_PRICE)
  await rowOf(bitcoin).locator('.switch').click()
  expect(await waitFor(async () => await isOn(bitcoin))).toBe(true)
  expect(await bitcoin.locator('.empty-key').count()).toBe(0)
}, QA_TEST_TIMEOUT_MS)
