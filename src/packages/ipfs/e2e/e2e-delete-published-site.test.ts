// Deleting a site that published, from Settings > Web3sites, against a fixture that stands in for the IPFS node Orivon runs and a second fixture
// node that stands for a peer: the armed Delete asks about the site's lasting IPFS addresses (a count, no name), ticked unless the person unticks
// it. Ticked, the second press stops the peer finding what the site announced and deletes its keys; unticked, it stops the announce and leaves
// the keys; with the node unable to say (its keys locked), it keeps the keys and says the entry was not done.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/ipfs/e2e/e2e-delete-published-site.test.ts
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { createIPNSRecord, marshalIPNSRecord } from 'ipns'
import { generateKeyPair } from '@libp2p/crypto/keys'
import { base36 } from 'multiformats/bases/base36'
import { CID } from 'multiformats/cid'
import { carOfDag } from '../../../protocols/ipfs/tests/car.test-helpers.js'
import { buildDag } from '../../../protocols/ipfs/tests/dag.test-helpers.js'
import { createFixtureNetwork, startFixtureGateway } from '../../../../test/apps/ipfs-gateway/gateway.mjs'
import { ipfsGatewayEnv, startNamedGateway } from '../../../../test/support/ipfs-gateway-names.js'
import { runCommand } from '../../../../test/support/auth-support.js'
import { assertNoElectronSurvivors } from '../../../../test/support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, stubNativeDialogs, waitQuestion } from '../../../../test/support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { activeTabId, closeSiteTab, deleteButton } from '../../../../test/support/web3site-data-support.js'
import { openWeb3site } from '../../../../test/support/web3sites-support.js'
import { devGrant, grantRequest, manifestOf, openSettings } from '../../../../test/support/web3sites-kept-support.js'
import { bytesOf, openSite, runCode, verifierListening } from '../../../../test/integrations/code-support.js'
import type { AppServer, StepOutcome } from '../../../../test/integrations/code-support.js'

const CODE = 'IPFS_0_2'
const GROUPS = ['read', 'store', 'preview', 'inspect', 'publish', 'address']
const CHUNK = 60_000
const RELAY = '/ip4/93.184.216.34/tcp/4821/p2p/12D3KooWT1YgJCM1X5ddHQBWwPU3uv51jpH4QBMkgzzgjxDy9xja'

let app: ElectronApplication
let chrome: Page
let node: Awaited<ReturnType<typeof startFixtureGateway>>
let peer: Awaited<ReturnType<typeof startFixtureGateway>>
let publicGateway: Awaited<ReturnType<typeof startFixtureGateway>>
const servers: AppServer[] = []

beforeAll(async () => {
  const network = createFixtureNetwork()
  node = await startNamedGateway({}, { features: 'add,pin,car,provide,ipns,sealed-keys', network })
  peer = await startNamedGateway({}, { network })
  publicGateway = await startNamedGateway({})
  const launched = await launchShell({
    seedProfile: async (dir) => { await writeFile(join(dir, 'settings.json'), JSON.stringify({ version: 1, values: { 'web3.ipfsPublishRelay': RELAY } })) },
    env: {
      ORIVON_TEST_ETH_FIXTURES: JSON.stringify({}),
      ...ipfsGatewayEnv(publicGateway),
      ORIVON_TEST_DOH: `${publicGateway.url}/dns-query`,
      ORIVON_TEST_IPFS_NODE: node.url,
      ORIVON_TEST_IPFS_NODE_RETRY_WAIT_MS: '500'
    }
  })
  app = launched.app
  chrome = launched.chrome
  await stubNativeDialogs(app)
  expect(await verifierListening(app)).toBe(true)
}, 120_000)

afterAll(async () => {
  await app.close().catch(() => {})
  await Promise.all(servers.map(async (server) => { await server.close() }))
  await Promise.all([node.close(), peer.close(), publicGateway.close()])
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const keyCount = (): number => node.keyScopes().reduce((total: number, scope: string) => total + node.keyLabelsOf(scope).length, 0)

const peerHas = async (cid: string): Promise<boolean> => (await fetch(`${peer.url}/ipfs/${cid}?format=raw`)).status === 200

/** One call of the page's handle, with nothing in front of the person. */
async function callOnce (site: AppServer, view: Page, fn: string, args: unknown[] = []): Promise<StepOutcome> {
  return (await runCode(site, view, CODE, [{ fn, args }])).steps[0] as StepOutcome
}

/** A site that keeps a folder, announces it, makes a key and names the folder with it, and is a row in Settings under `name` with its tab closed. */
async function publishedSite (id: string, name: string): Promise<{ site: AppServer, cid: string }> {
  const opened = await openSite(app, chrome, id, [{ code: CODE, groups: GROUPS }])
  const { site, view } = opened
  servers.push(site)
  const dag = await buildDag({ 'index.html': `<!doctype html><title>${name}</title><body>${name}</body>` })
  const car = carOfDag(dag)
  const chunks: Uint8Array[] = []
  for (let at = 0; at < car.length; at += CHUNK) chunks.push(car.subarray(at, at + CHUNK))
  const upload = `folder-${dag.root.toString().slice(-8)}`
  const imported = await runCode(site, view, CODE, [
    { fn: 'importBegin', args: [upload, car.length] },
    ...chunks.map((chunk) => ({ fn: 'importChunk', args: [upload, bytesOf(chunk)] })),
    { fn: 'importEnd', args: [upload] }
  ])
  const cid = dag.root.toString()
  expect(imported.steps.at(-1)).toMatchObject({ ok: true, value: { cid } })
  const announcing = callOnce(site, view, 'provide', [cid])
  await waitQuestion(app)
  await answerQuestion(app, 'Allow')
  expect(await announcing).toMatchObject({ ok: true, value: { verdict: 'ok' } })
  expect(await callOnce(site, view, 'keyCreate', ['my-site'])).toMatchObject({ ok: true, value: { label: 'my-site' } })
  // Naming the folder is a call the gate asks about on its own: it is another group, so the yes to the announce does not cover it.
  const naming = callOnce(site, view, 'namePublish', ['my-site', cid])
  await waitQuestion(app)
  await answerQuestion(app, 'Allow')
  expect(await naming).toMatchObject({ ok: true, value: { verdict: 'ok' } })
  expect(await peerHas(cid)).toBe(true)
  const siteTab = await activeTabId(chrome)
  await runCommand(chrome, 'tab.new')
  await closeSiteTab(app, chrome, siteTab, site.origin)
  await devGrant(app, grantRequest(site.origin, manifestOf(`app.orivon.publish.${id}`, name)))
  return { site, cid }
}

/**
 * The line at the top of the list once Delete has answered. The page writes it only when the reply says every step ran, so what it reports
 * as deleted is deleted: the row leaves the list earlier, when the grants go, and says nothing of the steps after them.
 */
async function deletedLine (settings: Page): Promise<string> {
  let line = ''
  const answered = await waitFor(async () => {
    line = (await settings.locator('li.w3s-status').allTextContents()).find((text) => text.startsWith('Deleted ')) ?? ''
    return line !== ''
  }, 60_000)
  expect(answered, 'Delete answered').toBe(true)
  return line
}

/** The row of `name`, armed: the page is told what goes, and the entry for the lasting addresses is in the question. */
async function armed (settings: Page, name: string) {
  const row = await openWeb3site(settings, name)
  await row.locator('.w3s-actions').waitFor()
  const remove = deleteButton(row)
  await remove.click()
  await row.locator('#w3s-armed-addresses').waitFor()
  return { row, remove }
}

it('deletes the keys a site made and stops the peer finding what it announced, when the lasting addresses are left ticked, and tells the person no name', async () => {
  const { cid } = await publishedSite('delete-ticked', 'Garden site')
  const before = keyCount()
  expect(before).toBeGreaterThan(0)
  const settings = await openSettings(app, chrome, '/apps')
  const { row, remove } = await armed(settings, 'Garden site')

  expect(await row.locator('#w3s-remove-addresses li').textContent()).toBe(`Its lasting IPFS addresses (${String(before)}): the sites you published under them stop being updatable`)
  expect(await row.locator('#w3s-remove-addresses input').isChecked()).toBe(true)
  expect(await row.locator('#w3s-armed-addresses').textContent()).toBe('Orivon deletes them from its IPFS node, and they cannot be made again.')
  expect(await peerHas(cid)).toBe(true)
  expect(keyCount()).toBe(before)

  await remove.click()
  expect(await waitFor(async () => await settings.locator('li.w3s-site', { hasText: 'Garden site' }).count() === 0, 60_000)).toBe(true)
  const told = await deletedLine(settings)
  expect(told).toMatch(/Removed from your browser too: its lasting IPFS addresses\.$/)
  expect(told).not.toMatch(/my-site|k51|bafy/)
  expect(await waitFor(async () => !(await peerHas(cid)), 30_000)).toBe(true)
  expect(keyCount()).toBe(0)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('stops the announce but leaves the keys when the lasting addresses are unticked, and says they can be used again', async () => {
  const { cid } = await publishedSite('delete-unticked', 'Orchard site')
  const before = keyCount()
  expect(before).toBeGreaterThan(0)
  const settings = await openSettings(app, chrome, '/apps')
  const { row, remove } = await armed(settings, 'Orchard site')

  await row.locator('#w3s-remove-addresses input').uncheck()
  expect(await row.locator('#w3s-armed-addresses').textContent()).toMatch(/^They stay in Orivon's IPFS node, and .+ can use them again if you add it again\.$/)
  await remove.click()
  expect(await waitFor(async () => await settings.locator('li.w3s-site', { hasText: 'Orchard site' }).count() === 0, 60_000)).toBe(true)
  expect(await deletedLine(settings)).not.toMatch(/Removed from your browser too/)
  expect(await waitFor(async () => !(await peerHas(cid)), 30_000)).toBe(true)
  expect(keyCount()).toBe(before)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('keeps the keys and says the lasting addresses were not deleted when the node cannot be asked, without a way to try again', async () => {
  await publishedSite('delete-locked', 'Cellar site')
  const before = keyCount()
  const settings = await openSettings(app, chrome, '/apps')
  node.setKeysLocked(true)
  try {
    const { row, remove } = await armed(settings, 'Cellar site')
    expect(await row.locator('#w3s-remove-addresses input').isChecked()).toBe(true)
    await remove.click()
    expect(await waitFor(async () => /lasting addresses/.test(await settings.locator('li.w3s-status').first().textContent().catch(() => '') ?? ''), 60_000)).toBe(true)
    expect(await settings.locator('li.w3s-status').first().textContent()).toMatch(/could not reach its IPFS node to delete the lasting addresses this site made, so they stay/)
  } finally {
    node.setKeysLocked(false)
  }
  expect(keyCount()).toBe(before)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

/** Presses Clear in Settings > Privacy with `options` ticked and history not, and closes that tab, so the site's tab is in front again. */
async function clearOnly (options: readonly string[]): Promise<void> {
  await chrome.evaluate(() => { (window as unknown as { orivonShell: { runCommand: (id: string) => void } }).orivonShell.runCommand('siteSettings.open') })
  expect(await waitFor(() => app.windows().some((w) => w.url().startsWith('orivon://settings') && !w.isClosed()))).toBe(true)
  const settings = app.windows().find((w) => w.url().startsWith('orivon://settings') && !w.isClosed()) as Page
  const settingsTab = await activeTabId(chrome)
  await settings.click('a.nav-item:has-text("Privacy")')
  await settings.locator('.clear-history input').uncheck()
  for (const option of options) {
    await settings.locator('.clear-option', { hasText: option }).waitFor()
    await settings.locator('.clear-option', { hasText: option }).locator('input').check()
  }
  await settings.click('.clear-actions .btn.danger')
  await settings.click('.clear-actions .btn.danger.armed')
  await settings.waitForFunction(() => Array.from(document.querySelectorAll('.clear-actions p')).some((p) => p.textContent === 'Cleared.'))
  await closeSiteTab(app, chrome, settingsTab, 'orivon://settings')
}

it('keeps the name a site made and the names it keeps put again through a Clear of the site\'s data, and lets both go with a Delete of the site', async () => {
  const id = 'clear-then-delete'
  const opened = await openSite(app, chrome, id, [{ code: CODE, groups: GROUPS }])
  const { site, view } = opened
  servers.push(site)
  const dag = await buildDag({ 'index.html': '<!doctype html><title>Lasting</title><body>Lasting</body>' })
  const car = carOfDag(dag)
  const chunks: Uint8Array[] = []
  for (let at = 0; at < car.length; at += CHUNK) chunks.push(car.subarray(at, at + CHUNK))
  const upload = `folder-${dag.root.toString().slice(-8)}`
  const cid = dag.root.toString()
  expect((await runCode(site, view, CODE, [
    { fn: 'importBegin', args: [upload, car.length] },
    ...chunks.map((chunk) => ({ fn: 'importChunk', args: [upload, bytesOf(chunk)] })),
    { fn: 'importEnd', args: [upload] }
  ])).steps.at(-1)).toMatchObject({ ok: true, value: { cid } })
  const allowed = async (fn: string, args: unknown[]): Promise<StepOutcome> => {
    const pending = callOnce(site, view, fn, args)
    await waitQuestion(app)
    await answerQuestion(app, 'Allow')
    return await pending
  }
  expect(await allowed('provide', [cid])).toMatchObject({ ok: true, value: { verdict: 'ok' } })
  const made = await callOnce(site, view, 'keyCreate', ['lasting'])
  const name = (made as { value: { name: string } }).value.name
  expect(await allowed('namePublish', ['lasting', cid])).toMatchObject({ ok: true, value: { verdict: 'ok', name } })
  // A record the site's own key signed, kept put again every hour: the page's book holds it under the site's id.
  const key = await generateKeyPair('Ed25519')
  const kept = CID.createV1(0x72, key.publicKey.toMultihash()).toString(base36)
  const record = marshalIPNSRecord(await createIPNSRecord(key, `/ipfs/${cid}`, 1n, 7 * 24 * 60 * 60 * 1000))
  expect(await callOnce(site, view, 'namePut', [kept, bytesOf(record), { every: 3600 }])).toMatchObject({ ok: true, value: { verdict: 'ok' } })
  const listed = async (): Promise<{ keys: unknown, kept: unknown }> => ({ keys: (await callOnce(site, view, 'keys') as { value: unknown }).value, kept: ((await callOnce(site, view, 'nameKept')) as { value: Array<{ name: string }> }).value.map((each) => each.name) })
  const before = await listed()
  expect(before.kept).toEqual([kept])
  expect(before.keys).toEqual([{ label: 'lasting', name, cid, sequence: 1, published: expect.any(Number) }])

  // A Clear of what the browser kept about the sites empties the node's store of folders, and leaves the lasting address and the names kept put again, since the id the page keeps them under is the one a Clear leaves.
  await clearOnly(['Cached files', 'Cookies and site data'])
  const after = await listed()
  expect(after.kept).toEqual([kept])
  expect((after.keys as Array<{ label: string, name: string }>).map((each) => [each.label, each.name])).toEqual([['lasting', name]])

  // A Delete of the site ends its id: the page lets go of the names it kept put again and the node deletes the key.
  const siteTab = await activeTabId(chrome)
  await runCommand(chrome, 'tab.new')
  await closeSiteTab(app, chrome, siteTab, site.origin)
  await devGrant(app, grantRequest(site.origin, manifestOf(`app.orivon.publish.${id}`, 'Lasting site')))
  const settings = await openSettings(app, chrome, '/apps')
  const { remove } = await armed(settings, 'Lasting site')
  const keysBefore = keyCount()
  expect(keysBefore).toBeGreaterThan(0)
  await remove.click()
  expect(await waitFor(async () => await settings.locator('li.w3s-site', { hasText: 'Lasting site' }).count() === 0, 60_000)).toBe(true)
  expect(await waitFor(() => keyCount() === 0, 60_000)).toBe(true)
  expect(await waitFor(() => node.requests.some((path: string) => path.startsWith(`/orivon/ipns/kept/${kept}`)), 60_000), 'the node was told to let go of the name kept put again').toBe(true)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)
