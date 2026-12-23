// An installed network node that opens no connection of its own stores data on Ethereum for a site, in the real shell: its declaration (no socket kind, a use of ETH_0_1_PLAN) is accepted,
// a node that names a server is not, and neither is one that answers the sites that ask it and uses the person's address (ETH_0_1); the site asks the node, the node asks the wallet for a plan inside the call it answers, and the person is asked ONCE, on the site's tab, with the
// integration named beside the site; every transaction is then signed from the address the site was given and sent one after another to a small Ethereum chain on loopback
// (test/support/series-chain-fixture.ts), and the node is answered only the progress. A plan that carries one transfer or one unknown call is refused before any sheet opens.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-store-plan.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import { readInstalledEntries } from '../../src/main/integrations/registry-store.js'
import { ETHFS_FACTORY, ETHFS_FILE_STORE } from '../../src/packages/coin-lib/eth/decoders/ethfs.js'
import { encodeUpload } from '../../src/packages/ethfs/integration/library/encoding.js'
import { FakeChain } from '../../src/packages/ethfs/integration/library/tests/chain.test-helpers.js'
import { planWrite } from '../../src/packages/ethfs/integration/library/write.js'
import { PHRASE } from '../../src/packages/coin-lib/btc/tests/psbt-fixtures.js'
import { confirmGone, confirmShown, pressConfirm, pressReject, readConfirm, waitConfirm } from '../support/confirm-support.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { startSeriesChain } from '../support/series-chain-fixture.js'
import type { RunningSeriesChain } from '../support/series-chain-fixture.js'
import { delay, findChrome, waitFor } from '../support/smoke-helpers.mjs'
import { launchPhase, ownedByPublisher, profileOf, startRig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { STORE_CODE, STORE_SITE, storeNodeBundle } from '../apps/integrations/store-node/site.mjs'
import { bytesOf, openSite, runCode } from './code-support.js'
import type { AppServer } from './code-support.js'
import { seam } from './install-seam-support.js'
import { WALLET_ADDRESS } from './ethfs-support.js'

const NET_SITE = 'store-net.eth'
const ADDRESS_SITE = 'store-address.eth'
const ORIGIN = `https://${STORE_SITE}`
const PRINCIPAL = integrationPrincipal(ORIGIN, 'store') ?? ''
const TEST_TIMEOUT_MS = 300_000
const FACTORY = ETHFS_FACTORY.toLowerCase()
const FILE_STORE = ETHFS_FILE_STORE.toLowerCase()

interface Progress {
  readonly id: string
  readonly state: string
  readonly steps: ReadonlyArray<{ readonly state: string }>
}

let app: ElectronApplication
let chrome: Page
let chain: RunningSeriesChain
let stop: () => Promise<void>
const servers: AppServer[] = []

beforeAll(async () => {
  chain = await startSeriesChain()
  const rig = await startRig({ v1: await withDeclaredTree(storeNodeBundle()), v2: await withDeclaredTree(storeNodeBundle({ site: NET_SITE, net: [{ server: 'relay.store-net.test:443', why: 'It sends the files to a relay.' }] })), v3: await withDeclaredTree(storeNodeBundle({ site: ADDRESS_SITE, use: 'ETH_0_1' })) }, {})
  // The sites' names are the launch's fixture names, so the launch keeps them (no fixtures of its own to override them); an install proves who publishes its site by the owner of the site's name.
  app = await launchPhase(rig, { names: { [STORE_SITE]: 'v1', [NET_SITE]: 'v2', [ADDRESS_SITE]: 'v3' }, owners: ownedByPublisher(STORE_SITE, NET_SITE, ADDRESS_SITE), env: { ORIVON_TEST_WALLET_MNEMONIC: PHRASE, ORIVON_TEST_ETH_RPC: chain.url } })
  chrome = findChrome(app)
  stop = async () => { await closeElectron(app).catch(() => {}); await rig.close() }
  // A network node may use only a code whose definition the browser holds, so the standard goes in before the node that answers it.
  const standard = await seam<{ outcome: string }>(app, 'install', `${ORIGIN}/`, ['store-standard'])
  const node = await seam<{ outcome: string }>(app, 'install', `${ORIGIN}/`, ['store'])
  if (standard.outcome !== 'installed' || node.outcome !== 'installed') throw new Error(`the store node was not installed: ${JSON.stringify([standard, node])}`)
  const started = await seam<{ ok: boolean }>(app, 'start', PRINCIPAL)
  if (!started.ok) throw new Error('the store node did not start')
}, 180_000)

afterAll(async () => {
  await stop().catch(() => {})
  await Promise.all(servers.map(async (server) => { await server.close() }))
  await chain.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** The steps a plan that stores one file is made of, as the library plans them, with the bytes the way a page hands them over. */
async function storePlan (name: string): Promise<{ readonly chainId: number, readonly steps: Array<{ readonly to: string, readonly data: { readonly $hex: string }, readonly gas: number }> }> {
  const upload = encodeUpload(new TextEncoder().encode(`the file ${name}`), name, { type: 'text/plain' })
  const planned = await planWrite(new FakeChain().reader(), { chainId: 1, filename: upload.filename, content: upload.content, metadata: upload.metadata })
  return { chainId: 1, steps: planned.transactions.map((tx) => ({ to: tx.to, data: bytesOf(tx.data), gas: tx.gas })) }
}

/** A site granted the node's group, open in the active tab. */
async function consumer (id: string): Promise<{ site: AppServer, view: Page }> {
  const opened = await openSite(app, chrome, id, [{ code: STORE_CODE, groups: ['store'] }])
  servers.push(opened.site)
  return opened
}

const ask = async (where: { site: AppServer, view: Page }, fn: string, args: readonly unknown[]) => (await runCode(where.site, where.view, STORE_CODE, [{ fn, args }], { groups: ['store'] })).steps[0]!
const textOf = (step: Awaited<ReturnType<typeof ask>>): string => step.ok ? (step.value as { text: string }).text : `rejected: ${step.code}`

it('[app:integration-without-connections-may-use-the-wallet] a node with no connection of its own is added with the wallet\'s code in its uses, and one that names a server, or answers others and uses the person\'s address, is refused it', async () => {
  const added = readInstalledEntries(profileOf(app)).filter((entry) => entry.id.startsWith(ORIGIN))
  expect(added.map((entry) => entry.id)).toContain(`${ORIGIN}#store`)
  const standard = await seam<{ outcome: string }>(app, 'install', `https://${NET_SITE}/`, ['store-standard'])
  expect(standard.outcome, JSON.stringify(standard)).toBe('installed')
  const refused = await seam<{ outcome: string, refusals?: string[] }>(app, 'install', `https://${NET_SITE}/`, ['store'])
  expect(refused.outcome).not.toBe('installed')
  expect(JSON.stringify(refused)).toContain('egress-keys')
  expect(readInstalledEntries(profileOf(app)).some((entry) => entry.id.startsWith(`https://${NET_SITE}`) && entry.id.endsWith('#store'))).toBe(false)
  // A node with no connection of its own that answers other principals is still refused the person's address: what it answers a site with could carry it. A group the person signs with (the `account` section)
  // is refused to it by the same verdict, which the install checks' unit shows; this fixture holds an address group.
  const addressStandard = await seam<{ outcome: string }>(app, 'install', `https://${ADDRESS_SITE}/`, ['store-standard'])
  expect(addressStandard.outcome, JSON.stringify(addressStandard)).toBe('installed')
  const withAddress = await seam<{ outcome: string, refusals?: string[] }>(app, 'install', `https://${ADDRESS_SITE}/`, ['store'])
  expect(withAddress.outcome).not.toBe('installed')
  expect(JSON.stringify(withAddress)).toContain('egress-keys')
  expect(readInstalledEntries(profileOf(app)).some((entry) => entry.id.startsWith(`https://${ADDRESS_SITE}`) && entry.id.endsWith('#store'))).toBe(false)
})

it('[app:eth-0-1-plan-stores-data-after-one-confirmation] a site that asks the node to store a file is asked once, on its tab, with the node named beside the site, and every transaction goes from its address', async () => {
  const where = await consumer('store-plan-site')
  const plan = await storePlan('hello.txt')
  const before = chain.sent.length
  const pending = ask(where, 'store', [plan])
  const sheet = await waitConfirm(app)
  const text = await readConfirm(sheet)
  expect(text.asker).toContain('The integration from ipfs://store.eth')
  // The site the node works for is named under the asker, beside the integration that asks. The wallet package's Account draws its panel in the sheet, which has no Details list to hold a row.
  expect(text.onBehalfOf).toBe(`for ${where.site.origin}`)
  expect(text.headline).toBe(`Store 1 file on EthFS with ${String(plan.steps.length)} transactions`)
  // A contract call is rated High (`ETH_RISK['contract-call']`), and a High sheet is confirmed by pressing twice (`needsDoublePress`, read by the sheet's button and its guard).
  expect(text.risk).toBe('High risk')
  expect(text.confirm).toBe('Sign and send (press twice)')
  expect(chain.sent.length).toBe(before)
  await pressConfirm(sheet)
  expect(await waitFor(async () => await confirmGone(app), 20_000)).toBe(true)
  const started = JSON.parse(textOf(await pending)) as Progress
  expect(started.steps).toHaveLength(plan.steps.length)

  let progress = started
  expect(await waitFor(async () => {
    progress = JSON.parse(textOf(await ask(where, 'status', [started.id]))) as Progress
    return progress.state === 'done'
  }, 60_000)).toBe(true)
  expect(progress.steps.every((step) => step.state === 'mined')).toBe(true)
  const sent = chain.sent.slice(before)
  expect(sent.map((tx) => tx.to)).toEqual(plan.steps.map((step) => step.to.toLowerCase()))
  expect(sent.every((tx) => tx.from === WALLET_ADDRESS.toLowerCase() && tx.value === 0n)).toBe(true)
  expect(sent.map((tx) => tx.nonce)).toEqual(sent.map((_tx, at) => (sent[0]?.nonce ?? 0) + at))
  expect(sent.some((tx) => tx.to === FACTORY) && sent.some((tx) => tx.to === FILE_STORE)).toBe(true)
  expect(JSON.stringify(started)).not.toContain(sent[0]?.raw.slice(2) ?? 'unreachable')
})

it('[app:eth-0-1-plan-signs-storage-and-nothing-else] a plan that carries a transfer or a call the wallet does not know is refused before any sheet, and the node is told invalid', async () => {
  const where = await consumer('store-plan-refused')
  const plan = await storePlan('refused.txt')
  const before = chain.sent.length
  const transfer = { chainId: 1, steps: [...plan.steps, { to: '0x3333333333333333333333333333333333333333', gas: 21_000 }] }
  expect(textOf(await ask(where, 'store', [transfer]))).toBe('refused: invalid')
  const unknown = { chainId: 1, steps: [{ to: '0x7777777777777777777777777777777777777777', data: { $hex: 'b6b55f25'.padEnd(72, '0') }, gas: 100_000 }, ...plan.steps] }
  expect(textOf(await ask(where, 'store', [unknown]))).toBe('refused: invalid')
  await delay(1_000)
  expect(await confirmShown(app)).toBe(false)
  expect(chain.sent.length).toBe(before)
})

it('[app:eth-0-1-plan-rejected-sends-nothing] a plan the person rejects sends nothing and tells the node denied', async () => {
  const where = await consumer('store-plan-rejected')
  const before = chain.sent.length
  const pending = ask(where, 'store', [await storePlan('rejected.txt')])
  const sheet = await waitConfirm(app)
  await pressReject(sheet)
  expect(textOf(await pending)).toBe('refused: denied')
  expect(await waitFor(async () => await confirmGone(app), 20_000)).toBe(true)
  expect(chain.sent.length).toBe(before)
}, TEST_TIMEOUT_MS)
