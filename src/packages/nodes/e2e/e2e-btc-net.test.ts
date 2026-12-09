// What a page gets from BTC_NET_0_1 through orivon.use, from a real page in the real shell, against two Esplora fixtures standing in for
// mempool.space and blockstream.info: the read profile answers the reads of the module in the shapes it declares from the first
// explorer and the second answers when the first is down, the question names the node as a hidden page of its own origin, rated as any installed node is (not rated until the Web3 Score judges it), and a broadcast
// is sent to the first explorer once and to no other, whatever the first answers.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/nodes/e2e/e2e-btc-net.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { assertNoElectronSurvivors } from '../../../../test/support/launch-electron.mjs'
import { BROADCAST_TXID, CONFIRMED_COIN, FEE_ESTIMATES, KNOWN_ADDRESS, KNOWN_TX_HEX, POOL_COIN, SPENDING_TX, TIP_HEIGHT, startEsploraNames } from '../../../../test/support/esplora-fixture.js'
import type { EsploraFixture, EsploraNames } from '../../../../test/support/esplora-fixture.js'
import { answerQuestion, noNativeDialogs, questionGone, stubNativeDialogs, waitQuestion } from '../../../../test/support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { askUseTracked, bytesOf, hexOf, openSite, readRows, runCode } from '../../../../test/integrations/code-support.js'
import type { AppServer } from '../../../../test/integrations/code-support.js'

const READONLY = 'BTC_NET_0_1_READONLY'
const FULL = 'BTC_NET_0_1'
/** What the read group offers. */
const READS = ['addressActivity', 'estimateFees', 'getAddressHistory', 'getBlockHeight', 'getOutspend', 'getTransaction', 'getUTXOs']
/** One input, one output, no witness: well formed, which is all the Bitcoin page asks of a transaction before it posts it to an explorer. */
const SIGNED = Uint8Array.from(('01000000' + '01' + '11'.repeat(32) + '00000000' + '00' + 'ffffffff' + '01' + '1027000000000000' + '00' + '00000000').match(/../g) as string[], (pair) => Number.parseInt(pair, 16))
const UNKNOWN_TX = 'e'.repeat(64)

let app: ElectronApplication
let chrome: Page
let names: EsploraNames
let first: EsploraFixture
let second: EsploraFixture
const servers: AppServer[] = []

beforeAll(async () => {
  // One fixture for each server the Bitcoin node declares, reached under its real name over https (`ORIVON_TEST_INTEGRATION_SERVERS`).
  names = await startEsploraNames({ separate: true })
  first = names.first
  second = names.second
  const launched = await launchShell({ env: names.env })
  app = launched.app
  chrome = launched.chrome
  await stubNativeDialogs(app)
}, 120_000)

afterAll(async () => {
  await app.close().catch(() => {})
  await Promise.all(servers.map(async (server) => { await server.close() }))
  await names.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

it('[app:btc-net-0-1-reads-utxos-after-the-grant] the read profile answers the reads of the module from the Bitcoin node the browser ships and holds no way to send, and the question names the node and how it is rated', async () => {
  const opened = await openSite(app, chrome, 'btc-readonly')
  servers.push(opened.site)
  const { site, view } = opened

  // The person is asked about the read profile alone, and the row names who answers and how the integration is rated.
  const asked = askUseTracked(site, view, [READONLY])
  const panel = await waitQuestion(app)
  await panel.waitForSelector('.q:not(.arming)')
  const rows = await readRows(panel)
  expect(rows.map((row) => row.tag)).toEqual([READONLY])
  expect(rows[0]?.detail).toContain('Answered by mempool.space (Bitcoin) (a hidden page of nodes.orivon.eth) · Integration not rated')
  await answerQuestion(app, 'Allow on this site')
  const outcome = await asked.outcome
  expect(outcome).toMatchObject({ handles: [{ code: READONLY }] })
  expect('handles' in outcome && outcome.handles[0]?.functions.slice().sort()).toEqual(READS)

  const run = await runCode(site, view, READONLY, [
    { fn: 'getUTXOs', args: [KNOWN_ADDRESS] },
    { fn: 'getUTXOs', args: ['bc1qnothingatall000000000000000000000000'] },
    { fn: 'getUTXOs', args: ['not an address'] },
    { fn: 'getBlockHeight' },
    { fn: 'estimateFees' },
    { fn: 'getTransaction', args: [CONFIRMED_COIN.txid] },
    { fn: 'getTransaction', args: [UNKNOWN_TX] },
    { fn: 'getOutspend', args: [CONFIRMED_COIN.txid, 0] },
    { fn: 'getOutspend', args: [CONFIRMED_COIN.txid, 1] },
    { fn: 'getOutspend', args: [UNKNOWN_TX, 0] },
    { fn: 'getAddressHistory', args: [KNOWN_ADDRESS] },
    { fn: 'addressActivity', args: [KNOWN_ADDRESS, CONFIRMED_COIN.status.block_height + 1] },
    { fn: 'broadcastTransaction', args: [bytesOf(SIGNED)] }
  ])
  const [coins, none, malformed, height, fees, known, unknown, spent, unspent, spentUnknown, history, activity, send] = run.steps
  expect(coins).toEqual({ ok: true, value: [{ txid: CONFIRMED_COIN.txid, index: 0, sats: CONFIRMED_COIN.value, height: CONFIRMED_COIN.status.block_height }, { txid: POOL_COIN.txid, index: 1, sats: POOL_COIN.value, height: null }] })
  expect(none).toEqual({ ok: true, value: [] })
  expect(malformed).toEqual({ ok: false, code: 'invalid' })
  expect(height).toEqual({ ok: true, value: TIP_HEIGHT })
  expect(fees).toEqual({ ok: true, value: { fastest: FEE_ESTIMATES[1], fast: FEE_ESTIMATES[3], normal: FEE_ESTIMATES[6], economy: FEE_ESTIMATES[144] } })
  expect(known?.ok && hexOf((known.value as { raw: unknown }).raw)).toBe(KNOWN_TX_HEX)
  expect(known?.ok && (known.value as { height: number, confirmations: number })).toMatchObject({ height: CONFIRMED_COIN.status.block_height, confirmations: TIP_HEIGHT - CONFIRMED_COIN.status.block_height + 1 })
  expect(unknown).toEqual({ ok: true, value: null })
  // What spends an output: a transaction in a block, with the blocks on it counted from the tip; nothing; and null for a transaction the explorer does not know.
  expect(spent).toEqual({ ok: true, value: { spent: true, txid: SPENDING_TX.txid, height: SPENDING_TX.block_height, confirmations: TIP_HEIGHT - SPENDING_TX.block_height + 1 } })
  expect(unspent).toEqual({ ok: true, value: { spent: false, txid: null, height: null, confirmations: 0 } })
  expect(spentUnknown).toEqual({ ok: true, value: null })
  expect(history).toEqual({ ok: true, value: [{ txid: POOL_COIN.txid, height: null, sats: POOL_COIN.value }, { txid: CONFIRMED_COIN.txid, height: CONFIRMED_COIN.status.block_height, sats: CONFIRMED_COIN.value }] })
  expect(activity).toEqual({ ok: true, value: [{ txid: POOL_COIN.txid, height: null }] })
  // The read profile has no function that sends, however the page names it.
  expect(send).toEqual({ ok: false, code: 'absent' })

  // Only mempool.space was asked, by reads, but for a transaction it does not know, which blockstream.info is asked before the answer is null; a malformed address never left this computer.
  expect(second.requests.map((request) => `${request.method} ${request.url}`)).toEqual([`GET /tx/${UNKNOWN_TX}/hex`, `GET /tx/${UNKNOWN_TX}/outspend/0`])
  expect(first.requests.every((request) => request.method === 'GET')).toBe(true)
  expect(first.requests.map((request) => request.url).filter((url) => url.startsWith('/address/not'))).toEqual([])

  // With mempool.space down, blockstream.info answers the same read.
  second.requests.length = 0
  first.down = true
  const failover = await runCode(site, view, READONLY, [{ fn: 'getBlockHeight' }, { fn: 'getUTXOs', args: [KNOWN_ADDRESS] }])
  expect(failover.steps[0]).toEqual({ ok: true, value: TIP_HEIGHT })
  expect(failover.steps[1]?.ok).toBe(true)
  expect(second.requests.map((request) => request.url)).toEqual(['/blocks/tip/height', `/address/${KNOWN_ADDRESS}/utxo`])
  first.down = false
  expect(await questionGone(app)).toBe(true)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS * 2)

it('[app:btc-net-0-1-broadcast-sends-once] a granted broadcast posts the signed transaction to the first explorer once and answers its id; a refusal or an outage is answered as such and the second explorer never gets the transaction', async () => {
  const opened = await openSite(app, chrome, 'btc-broadcast', [{ code: FULL, groups: ['read', 'broadcast'] }])
  servers.push(opened.site)
  const { site, view } = opened
  first.requests.length = 0
  second.requests.length = 0

  const sent = await runCode(site, view, FULL, [{ fn: 'broadcastTransaction', args: [bytesOf(SIGNED)] }, { fn: 'getBlockHeight' }])
  expect(sent.functions).toContain('broadcastTransaction')
  expect(sent.steps).toEqual([{ ok: true, value: BROADCAST_TXID }, { ok: true, value: TIP_HEIGHT }])
  expect(first.requests.filter((request) => request.method === 'POST')).toEqual([{ method: 'POST', url: '/tx', host: 'mempool.space', body: Buffer.from(SIGNED).toString('hex') }])

  // An explorer that refuses the transaction says so once, and it is not offered to another.
  first.broadcast = 'refuse'
  const refused = await runCode(site, view, FULL, [{ fn: 'broadcastTransaction', args: [bytesOf(SIGNED)] }])
  expect(refused.steps).toEqual([{ ok: false, code: 'invalid' }])
  // One that is down is a timeout, since the transaction may have reached the network, and it is still sent to no other.
  first.broadcast = 'accept'
  first.down = true
  const down = await runCode(site, view, FULL, [{ fn: 'broadcastTransaction', args: [bytesOf(SIGNED)] }])
  expect(down.steps).toEqual([{ ok: false, code: 'timeout' }])
  first.down = false

  // Bytes that are no transaction are refused by the page itself, and no explorer is asked.
  const malformed = await runCode(site, view, FULL, [{ fn: 'broadcastTransaction', args: [bytesOf(new Uint8Array([2, 0, 0, 0, 1, 0xff]))] }])
  expect(malformed.steps).toEqual([{ ok: false, code: 'invalid' }])

  expect(first.requests.filter((request) => request.method === 'POST')).toHaveLength(3)
  expect(second.requests.filter((request) => request.method === 'POST')).toEqual([])
  expect(await questionGone(app)).toBe(true)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS * 2)
