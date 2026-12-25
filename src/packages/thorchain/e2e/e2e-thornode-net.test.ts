// What the browser's own payments get from THORNODE_NET_0_1, in the real shell, against two THORNode mocks on loopback standing in for
// the two operators the node declares, reached under their real names over https: a quote that names the pair and the amount sends nothing of who pays, the destination reaches the first
// operator only in the request that names it, the vaults come back only where both operators name them and a deposit's status in the
// shapes the module declares, a request that is not well formed never leaves this computer, and a node that is down, or one operator
// of the two that is, is `unavailable`. A site's ask for the code puts the usual question to the person first, and until they allow it the node is not asked.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/thorchain/e2e/e2e-thornode-net.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import type { Routed } from '../../../main/dev/dev-integration-calls.js'
import { THORNODE_ROW_ID } from '../integration/declaration.js'
import { assertNoElectronSurvivors } from '../../../../test/support/launch-electron.mjs'
import { BTC_VAULT, ETH_ROUTER, ETH_VAULT, KNOWN_DEPOSIT, MIN_AMOUNT_IN, PAID_OUT_TX, QUOTE_LIFETIME_SECONDS, RATE, THORCHAIN_NAMES, startThorchainNames } from '../../../../test/support/devnets/thorchain-mock.js'
import type { ThorchainMock, ThorchainNames } from '../../../../test/support/devnets/thorchain-mock.js'
import { answerQuestion, noNativeDialogs, questionGone, stubNativeDialogs, waitQuestion } from '../../../../test/support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { seam } from '../../../../test/integrations/channel-support.js'
import { askUseTracked, openSite, readRows } from '../../../../test/integrations/code-support.js'
import { openIntegrations } from '../../../../test/support/integrations-page-support.js'
import { findChrome, waitFor } from '../../../../test/support/smoke-helpers.mjs'

const CODE = 'THORNODE_NET_0_1'
const DESTINATION = '0x1111111111111111111111111111111111111111'
const REFUND = 'bc1qrefundaddress0000000000000000000000'
const AMOUNT = 100_000n

let app: ElectronApplication
let chrome: Page
let names: ThorchainNames
let mock: ThorchainMock

beforeAll(async () => {
  // One mock operator for each server the THORChain node declares, reached under its real name over https (`ORIVON_TEST_INTEGRATION_SERVERS`). The node is the row the first start adds from its packet.
  names = await startThorchainNames()
  mock = names.mock
  const launched = await launchShell({ env: names.env })
  app = launched.app
  chrome = launched.chrome
  await stubNativeDialogs(app)
}, 120_000)

afterAll(async () => {
  await app.close().catch(() => {})
  await names.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** A call the browser's own code makes to the code, below the router's page door: what its payments do. */
const ask = async (fn: string, ...args: unknown[]): Promise<Routed> => await seam<Routed>(app, 'routed', { code: CODE, fn, args, timeoutMs: 15_000 })
const value = (answer: Routed): Record<string, unknown> => {
  if (!answer.ok) throw new Error(`the call failed: ${answer.code}`)
  return answer.value as Record<string, unknown>
}
const queries = (): URLSearchParams[] => mock.requests.filter((request) => request.url.startsWith('/thorchain/quote/swap')).map((request) => new URL(request.url, 'http://mock.test').searchParams)

it('[app:thornode-net-0-1-answers-a-quote] the browser\'s own payments are answered a quote, the vaults and a deposit by the THORChain node the browser comes with, and the destination is sent only in the request that names it', async () => {
  // A quote of the pair and the amount alone: the node is told nothing of who pays or who is paid.
  const bare = value(await ask('quote', { fromAsset: 'BTC.BTC', toAsset: 'ETH.ETH', amount: AMOUNT.toString() }))
  const out = AMOUNT * RATE
  const fee = out / 100n
  expect(bare).toMatchObject({
    expectedAmountOut: (out - fee).toString(),
    fees: { asset: 'ETH.ETH', total: fee.toString(), slippageBps: 2, totalBps: 100 },
    inboundAddress: BTC_VAULT,
    router: null,
    memo: null,
    dustThreshold: '10000',
    recommendedMinAmountIn: MIN_AMOUNT_IN.toString(),
    inboundConfirmationSeconds: 600,
    totalSwapSeconds: 630
  })
  const lapses = bare['expiresAt'] as number
  expect(lapses).toBeGreaterThan(Date.now() + (QUOTE_LIFETIME_SECONDS - 120) * 1000)
  expect(lapses).toBeLessThan(Date.now() + (QUOTE_LIFETIME_SECONDS + 120) * 1000)
  // A price is asked of both operators, and neither is told more.
  expect(queries().map((query) => Object.fromEntries(query))).toEqual([0, 1].map(() => ({ from_asset: 'BTC.BTC', to_asset: 'ETH.ETH', amount: AMOUNT.toString() })))
  // The requests left under the names the node was given, not a page's or a payee's.
  expect(mock.requests.map((request) => request.host).sort()).toEqual([...THORCHAIN_NAMES].sort())

  // The same quote with a destination and a refund address is the one that carries the memo, and the only one that names them.
  const named = value(await ask('quote', { fromAsset: 'BTC.BTC', toAsset: 'ETH.ETH', amount: AMOUNT.toString(), destination: DESTINATION, refundAddress: REFUND, toleranceBps: 100 }))
  expect(named['memo']).toBe(`=:ETH.ETH:${DESTINATION}:${(out - fee).toString()}`)
  expect(Object.fromEntries(queries().find((query) => query.has('destination')) ?? [])).toEqual({ from_asset: 'BTC.BTC', to_asset: 'ETH.ETH', amount: AMOUNT.toString(), destination: DESTINATION, refund_address: REFUND, tolerance_bps: '100' })
  expect(queries().filter((query) => query.has('destination'))).toHaveLength(1)

  // An Ethereum deposit goes to the router.
  const back = value(await ask('quote', { fromAsset: 'ETH.ETH', toAsset: 'BTC.BTC', amount: AMOUNT.toString() }))
  expect(back).toMatchObject({ inboundAddress: ETH_VAULT, router: ETH_ROUTER })

  // The vaults come with their pauses, read again on every call.
  const vaults = await ask('inboundAddresses')
  const agreed = ['Nine Realms', 'Liquify']
  expect(vaults.ok && vaults.value).toMatchObject([{ chain: 'BTC', address: BTC_VAULT, halted: false, gasRate: '3', outboundFee: '30000', dustThreshold: '10000', agreedBy: agreed }, { chain: 'ETH', address: ETH_VAULT, router: ETH_ROUTER, halted: false, agreedBy: agreed }])
  // Every call asks both operators; a pause either reports shows.
  const asks = (): number => mock.requests.filter((request) => request.url === '/thorchain/inbound_addresses').length
  const counted = asks()
  mock.operators[1].haltBitcoin = true
  const halted = await ask('inboundAddresses')
  expect(halted.ok && halted.value).toMatchObject([{ chain: 'BTC', halted: true, chainTradingPaused: true, agreedBy: agreed }, { chain: 'ETH', halted: false }])
  expect(asks()).toBe(counted + 2)
  mock.operators[1].haltBitcoin = false

  // A chain on which the operators name different vaults, or a different router, has none, and the other chain is still named.
  mock.operators[1].btcVault = 'bc1qanothervault00000000000000000000000'
  const apart = await ask('inboundAddresses')
  expect(apart.ok && apart.value).toMatchObject([{ chain: 'BTC', address: null, router: null, agreedBy: [] }, { chain: 'ETH', address: ETH_VAULT, agreedBy: agreed }])
  mock.operators[1].btcVault = undefined
  mock.operators[1].router = '0x6666666666666666666666666666666666666666'
  const router = await ask('inboundAddresses')
  expect(router.ok && router.value).toMatchObject([{ chain: 'BTC', address: BTC_VAULT, agreedBy: agreed }, { chain: 'ETH', address: null, router: null, agreedBy: [] }])
  mock.operators[1].router = undefined

  // One operator that does not answer leaves no quorum.
  mock.operators[1].down = true
  expect(await ask('inboundAddresses')).toMatchObject({ ok: false, code: 'unavailable' })
  mock.operators[1].down = false

  // A deposit the node knows, and one it has not seen.
  const known = await ask('depositStatus', KNOWN_DEPOSIT.toLowerCase())
  expect(known.ok && known.value).toMatchObject({ inboundObserved: true, swapFinalised: true, outboundSigned: true, outTxs: [{ id: PAID_OUT_TX, chain: 'ETH', toAddress: DESTINATION, asset: 'ETH.ETH', amount: '5100000', kind: 'out' }], plannedOutTxs: [{ chain: 'ETH', refund: false }] })
  expect(await ask('depositStatus', 'EF'.repeat(32))).toMatchObject({ ok: true, value: null })

  // What is not well formed is refused here and never leaves this computer; what the node refuses is `invalid` too.
  const asked = mock.requests.length
  expect(await ask('quote', { fromAsset: 'not an asset', toAsset: 'ETH.ETH', amount: '1000' })).toMatchObject({ ok: false, code: 'invalid' })
  expect(await ask('quote', { fromAsset: 'BTC.BTC', toAsset: 'BTC.BTC', amount: '1000' })).toMatchObject({ ok: false, code: 'invalid' })
  expect(await ask('quote', { fromAsset: 'BTC.BTC', toAsset: 'ETH.ETH', amount: 'plenty' })).toMatchObject({ ok: false, code: 'invalid' })
  expect(await ask('depositStatus', 'not a hash')).toMatchObject({ ok: false, code: 'invalid' })
  expect(mock.requests.length).toBe(asked)
  expect(await ask('quote', { fromAsset: 'BTC.BTC', toAsset: 'ETH.ETH', amount: (MIN_AMOUNT_IN - 1n).toString() })).toMatchObject({ ok: false, code: 'invalid' })
  expect(await ask('quote', { fromAsset: 'BTC.BTC', toAsset: 'LTC.LTC', amount: AMOUNT.toString() })).toMatchObject({ ok: false, code: 'invalid' })

  // A node that is down is a node that cannot answer, not a refusal of the request.
  mock.down = true
  expect(await ask('inboundAddresses')).toMatchObject({ ok: false, code: 'unavailable' })
  expect(await ask('quote', { fromAsset: 'BTC.BTC', toAsset: 'ETH.ETH', amount: AMOUNT.toString() })).toMatchObject({ ok: false, code: 'unavailable' })
  mock.down = false
  expect(value(await ask('quote', { fromAsset: 'BTC.BTC', toAsset: 'ETH.ETH', amount: AMOUNT.toString() }))['expectedAmountOut']).toBe((out - fee).toString())
}, QA_TEST_TIMEOUT_MS * 2)

it('a site reaches the node only through the person: its ask for the code puts the usual question, and answered Not now the page is given nothing and the node is never asked', async () => {
  const before = mock.requests.length
  const { site, view } = await openSite(app, chrome, 'thornode-site')
  try {
    const asked = askUseTracked(site, view, [CODE])
    const panel = await waitQuestion(app)
    await panel.waitForSelector('.q:not(.arming)')
    // Nothing is learned from the page's side while the person decides.
    expect(asked.settled()).toBe(false)
    const rows = await readRows(panel)
    expect(rows.map((row) => row.tag)).toEqual([CODE, CODE])
    expect(rows.every((row) => row.detail?.includes('\nWhat it learns: '))).toBe(true)
    await answerQuestion(app, 'Not now')
    const outcome = await asked.outcome
    expect(JSON.stringify(outcome)).not.toContain('functions')
    expect(await questionGone(app)).toBe(true)
  } finally {
    await site.close()
  }
  expect(mock.requests.length).toBe(before)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

/** The row the node's packet adds at the first start. */
const ROW = THORNODE_ROW_ID
const card = (page: Page) => page.locator(`.health-card[data-id="${ROW}"]`)
const cardShown = async (page: Page): Promise<boolean> => (await page.locator('.health-card').evaluateAll((all) => all.map((each) => (each as HTMLElement).dataset['id'] ?? ''))).includes(ROW)

it('[app:thornode-net-0-1-says-when-its-operators-differ] a read of the vaults on which the operators differ makes the row read failing, in the node\'s own words, after the third; a quote neither sets nor clears it and is still answered; a read on which they agree clears it', async () => {
  const quote = { fromAsset: 'BTC.BTC', toAsset: 'ETH.ETH', amount: AMOUNT.toString() }
  // A read in which the operators agree clears what an earlier spec of this launch left reported, so the count below starts at none.
  expect(await ask('inboundAddresses')).toMatchObject({ ok: true })
  mock.operators[1].btcVault = 'bc1qanothervault00000000000000000000000'
  try {
    for (let read = 0; read < 2; read += 1) {
      expect(await ask('inboundAddresses')).toMatchObject({ ok: true })
      expect(await ask('quote', quote)).toMatchObject({ ok: true })
    }
    // Two reads are no failure.
    const health = await openIntegrations(app, findChrome(app), '/health')
    expect(await cardShown(health)).toBe(false)
    await ask('inboundAddresses')
    expect(await waitFor(async () => await cardShown(await openIntegrations(app, findChrome(app), '/health')), 15_000)).toBe(true)
    const page = await openIntegrations(app, findChrome(app), '/health')
    expect(await card(page).locator('.card-words').textContent()).toBe('Failing: THORNode (Nine Realms, Liquify) says the operators name different vaults, 3 times')
    // The node stays in the person's order and still answers a quote, which does not clear what it said of the vaults.
    expect(value(await ask('quote', quote))['expectedAmountOut']).toBe(((AMOUNT * RATE) - (AMOUNT * RATE) / 100n).toString())
    expect(await cardShown(await openIntegrations(app, findChrome(app), '/health'))).toBe(true)
    // A read in which the operators agree clears it.
    mock.operators[1].btcVault = undefined
    expect(await ask('inboundAddresses')).toMatchObject({ ok: true })
    expect(await waitFor(async () => !(await cardShown(await openIntegrations(app, findChrome(app), '/health'))), 15_000)).toBe(true)
  } finally {
    mock.operators[1].btcVault = undefined
  }
}, QA_TEST_TIMEOUT_MS * 2)
