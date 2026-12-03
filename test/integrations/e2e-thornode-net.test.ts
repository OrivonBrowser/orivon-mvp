// What the browser's own payments get from THORNODE_NET_0_1, in the real shell, against two THORNode mocks on loopback standing in for
// the public operators: a quote that names the pair and the amount sends nothing of who pays, the destination reaches the first
// operator only in the request that names it, the vaults come back only where both operators name them and a deposit's status in the
// shapes the module declares, a request that is not well formed never leaves this computer, and a node that is down, or one operator
// of the two that is, is `unavailable`. A site cannot ask for the code: it is the browser's own.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-thornode-net.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import type { Routed } from '../../src/main/dev/dev-integration-calls.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { BTC_VAULT, ETH_ROUTER, ETH_VAULT, KNOWN_DEPOSIT, MIN_AMOUNT_IN, PAID_OUT_TX, QUOTE_LIFETIME_SECONDS, RATE, startThorchainMock } from '../support/devnets/thorchain-mock.js'
import type { ThorchainMock } from '../support/devnets/thorchain-mock.js'
import { answerQuestion, noNativeDialogs, questionGone, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { seam } from './channel-support.js'
import { askUseTracked, openSite, readRows } from './code-support.js'

const CODE = 'THORNODE_NET_0_1'
const DESTINATION = '0x1111111111111111111111111111111111111111'
const REFUND = 'bc1qrefundaddress0000000000000000000000'
const AMOUNT = 100_000n

let app: ElectronApplication
let chrome: Page
let mock: ThorchainMock

beforeAll(async () => {
  mock = await startThorchainMock()
  const launched = await launchShell({ env: { ORIVON_TEST_THORNODE_URL: mock.urls.join(',') } })
  app = launched.app
  chrome = launched.chrome
  await stubNativeDialogs(app)
}, 120_000)

afterAll(async () => {
  await app.close().catch(() => {})
  await mock.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** A call the browser's own code makes to the code, below the router's page door: what its payments do. */
const ask = async (fn: string, ...args: unknown[]): Promise<Routed> => await seam<Routed>(app, 'routed', { code: CODE, fn, args, timeoutMs: 15_000 })
const value = (answer: Routed): Record<string, unknown> => {
  if (!answer.ok) throw new Error(`the call failed: ${answer.code}`)
  return answer.value as Record<string, unknown>
}
const queries = (): URLSearchParams[] => mock.requests.filter((request) => request.url.startsWith('/thorchain/quote/swap')).map((request) => new URL(request.url, 'http://mock.test').searchParams)

it('[app:thornode-net-0-1-answers-a-quote] the browser\'s own payments are answered a quote, the vaults and a deposit by the built-in THORChain node, and the destination is sent only in the request that names it', async () => {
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
  expect(Object.fromEntries(queries()[0] ?? [])).toEqual({ from_asset: 'BTC.BTC', to_asset: 'ETH.ETH', amount: AMOUNT.toString() })
  // The request left under the name the node was given, not a page's or a payee's.
  expect(mock.requests[0]?.host).toBe(`127.0.0.1:${String(mock.port)}`)

  // The same quote with a destination and a refund address is the one that carries the memo, and the only one that names them.
  const named = value(await ask('quote', { fromAsset: 'BTC.BTC', toAsset: 'ETH.ETH', amount: AMOUNT.toString(), destination: DESTINATION, refundAddress: REFUND, toleranceBps: 100 }))
  expect(named['memo']).toBe(`=:ETH.ETH:${DESTINATION}:${(out - fee).toString()}`)
  expect(Object.fromEntries(queries()[1] ?? [])).toEqual({ from_asset: 'BTC.BTC', to_asset: 'ETH.ETH', amount: AMOUNT.toString(), destination: DESTINATION, refund_address: REFUND, tolerance_bps: '100' })
  expect(queries().filter((query) => query.has('destination'))).toHaveLength(1)

  // An Ethereum deposit goes to the router.
  const back = value(await ask('quote', { fromAsset: 'ETH.ETH', toAsset: 'BTC.BTC', amount: AMOUNT.toString() }))
  expect(back).toMatchObject({ inboundAddress: ETH_VAULT, router: ETH_ROUTER })

  // The vaults come with their pauses, read again on every call.
  const vaults = await ask('inboundAddresses')
  const agreed = ['test-operator-1', 'test-operator-2']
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

it('a site cannot reach the node: its ask for the code is the ask for a code nothing defines, the page is answered null and the node is never asked', async () => {
  const before = mock.requests.length
  const { site, view } = await openSite(app, chrome, 'thornode-site')
  try {
    const asked = askUseTracked(site, view, [CODE])
    const panel = await waitQuestion(app)
    await panel.waitForSelector('.q:not(.arming)')
    // The question is the one for any code this browser does not describe: it names the code the page typed and nothing of a THORChain node.
    const rows = await readRows(panel)
    expect(rows).toHaveLength(1)
    expect(rows[0]?.words).toBe(`Use ${CODE}, a standard this browser does not describe`)
    expect(rows[0]?.detail?.endsWith('Nothing answers it yet.')).toBe(true)
    expect(`${rows[0]?.words} ${rows[0]?.detail}`).not.toMatch(/THORChain|ninerealms|liquify|swap|vault/i)
    await answerQuestion(app, 'Allow on this site')
    expect(await asked.outcome).toEqual({ handles: [null] })
    expect(await questionGone(app)).toBe(true)
  } finally {
    await site.close()
  }
  expect(mock.requests.length).toBe(before)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)
