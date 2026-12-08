// What the browser's own payments get from BOLTZ_NET_0_1 in the real shell, from the Boltz node that is added at a profile's first start (the packet
// `boltz.orivon.eth`, row `https://boltz.orivon.eth#boltz-node`), against a Boltz mock on loopback standing in for api.boltz.exchange through the integration
// test seam (test/support/integration-servers.ts): the row is there on a fresh profile with the grants an Add records and the one server its declaration names as an
// `https.connect` pattern, the pair's fees and limits come back as
// whole satoshis, the making of a swap sends the invoice, the refund key and the pair hash and nothing else, a swap's status is null for a swap the service does
// not know, a request that is not well formed never leaves this computer, a refused swap is `invalid` and a service that is down is `unavailable` for a read and a
// `timeout` for the making of a swap (it may have been made). A site cannot ask for the code: it is the browser's own.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/boltz/e2e/e2e-boltz-net.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import type { Routed } from '../../../main/dev/dev-integration-calls.js'
import { readStoredGrants } from '../../../main/integrations/grant-store.js'
import { readInstalledEntries } from '../../../main/integrations/registry-store.js'
import { BOLTZ_DECLARATION } from '../integration/declaration.js'
import { assertNoElectronSurvivors } from '../../../../test/support/launch-electron.mjs'
import { CLAIM_KEY, KNOWN_SWAP, MAX_SATS, MINER_FEE, MIN_SATS, PAIR_HASH, SWAP_ADDRESS, startBoltzMock } from '../../../../test/support/devnets/boltz-mock.js'
import type { BoltzMock } from '../../../../test/support/devnets/boltz-mock.js'
import { serverIdentity } from '../../../../test/support/integration-servers.js'
import type { ServerIdentity } from '../../../../test/support/integration-servers.js'
import { answerQuestion, noNativeDialogs, questionGone, stubNativeDialogs, waitQuestion } from '../../../../test/support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { profileOf } from '../../../../test/web3/app-update-support.js'
import { seam } from '../../../../test/integrations/channel-support.js'
import { askUseTracked, openSite, readRows } from '../../../../test/integrations/code-support.js'

const CODE = 'BOLTZ_NET_0_1'
/** The server the node's declaration names, and the origin and id of the row the packet adds at a profile's first start. */
const SERVER_HOST = 'api.boltz.exchange'
const ORIGIN = 'https://boltz.orivon.eth'
const ROW = `${ORIGIN}#boltz-node`
const INVOICE = `lnbc1${'q'.repeat(60)}`
const REFUND_KEY = `03${'22'.repeat(32)}`

let app: ElectronApplication
let chrome: Page
let mock: BoltzMock
let identity: ServerIdentity

beforeAll(async () => {
  identity = serverIdentity([SERVER_HOST])
  mock = await startBoltzMock({ tls: identity })
  const launched = await launchShell({ env: identity.env({ [`${SERVER_HOST}:443`]: mock.port }) })
  app = launched.app
  chrome = launched.chrome
  await stubNativeDialogs(app)
}, 120_000)

afterAll(async () => {
  await app.close().catch(() => {})
  await mock.close()
  identity.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** A call the browser's own code makes to the code, below the router's page door: what its payments do. */
const ask = async (fn: string, ...args: unknown[]): Promise<Routed> => await seam<Routed>(app, 'routed', { code: CODE, fn, args, timeoutMs: 15_000 })
const value = (answer: Routed): Record<string, unknown> => {
  if (!answer.ok) throw new Error(`the call failed: ${answer.code}`)
  return answer.value as Record<string, unknown>
}
const swapRequest = { invoice: INVOICE, refundPublicKey: REFUND_KEY, pairHash: PAIR_HASH }

it('[app:boltz-node-is-added-at-first-start] the Boltz node is a row of a fresh profile, added as Add adds it: the type, the one server its pattern names and the browser\'s own payments', async () => {
  const userData = profileOf(app)
  const rows = readInstalledEntries(userData).filter((entry) => entry.origin === ORIGIN)
  expect(rows.map((entry) => ({ id: entry.id, type: entry.type, key: entry.key }))).toEqual([{ id: ROW, type: 'network-node', key: CODE }])
  const records = readStoredGrants(userData).filter((record) => record.origin === ORIGIN)
  expect(records.map((record) => record.declarationId)).toEqual(['boltz-node'])
  const grants = records[0]?.grants ?? []
  expect(grants.find((grant) => grant.id === 'browser-calls')).toMatchObject({ on: true, optional: false })
  // The one server is a pattern of the declaration, which the install granted to the node's principal; the record holds a row for no server.
  expect(BOLTZ_DECLARATION.capabilities?.net?.https?.connect).toEqual([`${SERVER_HOST}:443`])
  expect(grants.some((grant) => grant.id.startsWith('net:'))).toBe(false)
  expect(grants.every((grant) => grant.on)).toBe(true)
  // Nothing was asked: the first start answers as Add does, and the first window was drawn after the row was added.
  expect(await questionGone(app)).toBe(true)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:boltz-net-0-1-answers-pairs-swaps-and-status] the browser\'s own payments are answered the pair, a swap and its status by the Boltz node the profile added at its first start, and a swap request is sent only with the invoice, the refund key and the pair hash', async () => {
  // The pair: fees and limits as whole numbers, the rate in thousandths of a percent, read with a GET that carries nothing.
  expect(value(await ask('pairs'))).toEqual({ hash: PAIR_HASH, minimalSats: MIN_SATS, maximalSats: MAX_SATS, feeMilliPercent: 100, minerFeeSats: MINER_FEE })
  expect(mock.requests[0]).toMatchObject({ method: 'GET', url: '/v2/swap/submarine', body: '' })
  // The request left under the name the node's declaration lists, from the node's own page and not under a page's or a payee's.
  expect(mock.requests[0]?.host).toBe(SERVER_HOST)

  // The making of a swap is the one request that names the invoice, and it names nothing else of the person.
  const made = value(await ask('createSubmarine', swapRequest))
  expect(made).toMatchObject({ address: SWAP_ADDRESS, claimPublicKey: CLAIM_KEY, timeoutBlockHeight: 900_144, expectedAmount: 102_000 })
  expect(typeof made['id']).toBe('string')
  const posts = mock.requests.filter((request) => request.method === 'POST')
  expect(posts).toHaveLength(1)
  expect(JSON.parse(posts[0]?.body ?? '{}')).toEqual({ from: 'BTC', to: 'BTC', invoice: INVOICE, refundPublicKey: REFUND_KEY, pairHash: PAIR_HASH })

  // A swap the service knows has a status; one it does not know is null.
  expect(value(await ask('swapStatus', KNOWN_SWAP))).toEqual({ status: 'swap.created' })
  expect(await ask('swapStatus', 'NoSuchSwap1')).toMatchObject({ ok: true, value: null })

  // What is not well formed is refused here and never leaves this computer.
  const asked = mock.requests.length
  expect(await ask('createSubmarine', { ...swapRequest, invoice: 'not an invoice' })).toMatchObject({ ok: false, code: 'invalid' })
  expect(await ask('createSubmarine', { ...swapRequest, refundPublicKey: REFUND_KEY.slice(2) })).toMatchObject({ ok: false, code: 'invalid' })
  expect(await ask('createSubmarine', { ...swapRequest, pairHash: 'ab' })).toMatchObject({ ok: false, code: 'invalid' })
  expect(await ask('createSubmarine', { invoice: INVOICE })).toMatchObject({ ok: false, code: 'invalid' })
  expect(await ask('createSubmarine', { ...swapRequest, referralId: 'a field the module does not know' })).toMatchObject({ ok: false, code: 'invalid' })
  expect(await ask('swapStatus', '../submarine')).toMatchObject({ ok: false, code: 'invalid' })
  expect(mock.requests.length).toBe(asked)

  // A swap the service refuses is `invalid`, which is not a failure of the service.
  mock.refuseSwaps = true
  expect(await ask('createSubmarine', swapRequest)).toMatchObject({ ok: false, code: 'invalid' })
  mock.refuseSwaps = false
  expect(await ask('createSubmarine', { ...swapRequest, pairHash: 'ab'.repeat(32) })).toMatchObject({ ok: false, code: 'invalid' })

  // A service that is down cannot answer a read; for the making of a swap it may have been reached, so it is a timeout and the
  // payment follows what it was told instead of trying another provider.
  mock.down = true
  expect(await ask('pairs')).toMatchObject({ ok: false, code: 'unavailable' })
  expect(await ask('swapStatus', KNOWN_SWAP)).toMatchObject({ ok: false, code: 'unavailable' })
  expect(await ask('createSubmarine', swapRequest)).toMatchObject({ ok: false, code: 'timeout' })
  mock.down = false
  expect(value(await ask('pairs'))['hash']).toBe(PAIR_HASH)
}, QA_TEST_TIMEOUT_MS * 2)

it('a site cannot reach the node: its ask for the code is the ask for a code nothing defines, the page is answered null and the node is never asked', async () => {
  const before = mock.requests.length
  const { site, view } = await openSite(app, chrome, 'boltz-site')
  try {
    const asked = askUseTracked(site, view, [CODE])
    const panel = await waitQuestion(app)
    await panel.waitForSelector('.q:not(.arming)')
    // The question is the one for any code this browser does not describe: it names the code the page typed and nothing of Boltz.
    const rows = await readRows(panel)
    expect(rows).toHaveLength(1)
    expect(rows[0]?.words).toBe(`Use ${CODE}, a standard this browser does not describe`)
    expect(rows[0]?.detail?.endsWith('Nothing answers it yet.')).toBe(true)
    expect(`${rows[0]?.words} ${rows[0]?.detail}`.replaceAll(CODE, '')).not.toMatch(/Boltz|swap|Lightning|invoice/i)
    await answerQuestion(app, 'Allow on this site')
    expect(await asked.outcome).toEqual({ handles: [null] })
    expect(await questionGone(app)).toBe(true)
  } finally {
    await site.close()
  }
  expect(mock.requests.length).toBe(before)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)
