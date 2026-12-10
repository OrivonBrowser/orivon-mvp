// Deleting a site that published, from Settings > Web3sites, against a fixture that stands in for the IPFS node Orivon runs and a second fixture
// node that stands for a peer: the armed Delete holds one box, ticked, that ends the site's id with it, and says nothing of lasting addresses. Ticked, the second press ends
// the id, so the node's page stops the peer finding what the site announced and deletes its keys, in the background; with the node unable to say (its keys locked), the
// keys stay until it can. Unticked, the announce still stops with the retired space, the id is not ended and the keys stay, and the site added again at the same
// address is handed the id it had: its key is where it left it and the folder is named with it again.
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
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../../../../test/support/qa-helpers.js'
import { waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { activeTabId, closeSiteTab, deleteButton } from '../../../../test/support/web3site-data-support.js'
import { openWeb3site } from '../../../../test/support/web3sites-support.js'
import { devGrant, grantRequest, manifestOf, openSettings } from '../../../../test/support/web3sites-kept-support.js'
import { bytesOf, grantCode, openSite, runCode, verifierListening } from '../../../../test/integrations/code-support.js'
import { registerBareSite } from '../../../../test/integrations/use-support.js'
import type { AppServer, StepOutcome } from '../../../../test/integrations/code-support.js'

const CODE = 'IPFS_0_2'
/** The code that adds the names a site keeps put again, which `IPFS_0_2` has no functions for. */
const NAMES = 'IPFS_0_3'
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
  node = await startNamedGateway({}, { features: 'add,pin,car,provide,ipns,sealed-keys,ipns-lifetime,ipns-put,ipns-put-once,ipns-put-background,addresses', network })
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
async function callOnce (site: AppServer, view: Page, fn: string, args: unknown[] = [], code: string = CODE): Promise<StepOutcome> {
  return (await runCode(site, view, code, [{ fn, args }])).steps[0] as StepOutcome
}

/** Hands the page of `site` the folder `car` in chunks, so the node keeps it in the space the site has now; what the last step answered. */
async function importFolder (site: AppServer, view: Page, car: Uint8Array, cid: string): Promise<StepOutcome> {
  const chunks: Uint8Array[] = []
  for (let at = 0; at < car.length; at += CHUNK) chunks.push(car.subarray(at, at + CHUNK))
  const upload = `folder-${cid.slice(-8)}`
  const imported = await runCode(site, view, CODE, [
    { fn: 'importBegin', args: [upload, car.length] },
    ...chunks.map((chunk) => ({ fn: 'importChunk', args: [upload, bytesOf(chunk)] })),
    { fn: 'importEnd', args: [upload] }
  ])
  return imported.steps.at(-1) as StepOutcome
}

/** A site that keeps a folder, announces it, makes a key and names the folder with it, and is a row in Settings under `name` with its tab closed. `car` is the folder, to import again where a test needs it. */
async function publishedSite (id: string, name: string): Promise<{ site: AppServer, cid: string, key: string, car: Uint8Array }> {
  const opened = await openSite(app, chrome, id, [{ code: CODE, groups: GROUPS }])
  const { site, view } = opened
  servers.push(site)
  const dag = await buildDag({ 'index.html': `<!doctype html><title>${name}</title><body>${name}</body>` })
  const car = carOfDag(dag)
  const cid = dag.root.toString()
  expect(await importFolder(site, view, car, cid)).toMatchObject({ ok: true, value: { cid } })
  const announcing = callOnce(site, view, 'provide', [cid])
  await waitQuestion(app)
  await answerQuestion(app, 'Allow')
  expect(await announcing).toMatchObject({ ok: true, value: { verdict: 'ok' } })
  const made = await callOnce(site, view, 'keyCreate', ['my-site'])
  expect(made).toMatchObject({ ok: true, value: { label: 'my-site' } })
  const key = (made as { value: { name: string } }).value.name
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
  return { site, cid, key, car }
}

/** Adds the site at `origin` again after its Delete, as the person would: registered under the same id, granted the same codes, and opened. */
async function readded (site: AppServer, id: string): Promise<Page> {
  await registerBareSite(app, site.origin, id)
  for (const code of [CODE, NAMES]) expect(await grantCode(app, site.origin, code, GROUPS)).toHaveLength(GROUPS.length)
  return await visit(app, chrome, `${site.origin}/`)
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

/** The row of `name`, armed: the button asks for the second press. The question has no row for lasting IPFS addresses: it holds the box that ends the site's id, and the node's page lets go of what is kept under an id that ends. */
async function armed (settings: Page, name: string) {
  const row = await openWeb3site(settings, name)
  await row.locator('.w3s-actions').waitFor()
  const remove = deleteButton(row)
  await remove.click()
  await row.locator('.w3s-actions .btn.danger.armed').waitFor()
  await row.locator('#w3s-armed-id').waitFor()
  return { row, remove }
}

it('deletes the keys a site made and stops the peer finding what it announced when the box that ends its id is left ticked, with no question about its lasting addresses, and tells the person no name', async () => {
  const { cid } = await publishedSite('delete-ticked', 'Garden site')
  const before = keyCount()
  expect(before).toBeGreaterThan(0)
  const settings = await openSettings(app, chrome, '/apps')
  const { row, remove } = await armed(settings, 'Garden site')

  expect(await row.locator('#w3s-remove-addresses').count()).toBe(0)
  expect(await row.locator('#w3s-armed-addresses').count()).toBe(0)
  expect(await row.locator('#w3s-remove-id li').textContent()).toBe('Forget it in every integration that knows it (what they kept for it goes with it)')
  expect(await row.locator('#w3s-remove-id input').isChecked()).toBe(true)
  expect(await row.locator('#w3s-armed-id').textContent()).toMatch(/^Orivon ends the site's id and asks every integration that was handed it to let go of what it kept under it\. Added again, .+ is handed a new id\.$/)
  expect(await peerHas(cid)).toBe(true)
  expect(keyCount()).toBe(before)

  await remove.click()
  expect(await waitFor(async () => await settings.locator('li.w3s-site', { hasText: 'Garden site' }).count() === 0, 60_000)).toBe(true)
  const told = await deletedLine(settings)
  expect(told).not.toMatch(/lasting IPFS addresses|my-site|k51|bafy/)
  // The node's page lets go of the announces under the retired space and of the keys under the ended id once the browser has told it: in the background, so it is waited for.
  expect(await waitFor(async () => !(await peerHas(cid)), 60_000)).toBe(true)
  expect(await waitFor(async () => keyCount() === 0, 60_000)).toBe(true)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('keeps the keys while the node cannot be asked, finishes the Delete without a word about them, and deletes them once it can', async () => {
  await publishedSite('delete-locked', 'Cellar site')
  const before = keyCount()
  const settings = await openSettings(app, chrome, '/apps')
  node.setKeysLocked(true)
  try {
    const { row, remove } = await armed(settings, 'Cellar site')
    expect(await row.locator('#w3s-remove-id input').isChecked()).toBe(true)
    await remove.click()
    expect(await waitFor(async () => await settings.locator('li.w3s-site', { hasText: 'Cellar site' }).count() === 0, 60_000)).toBe(true)
    expect(await deletedLine(settings)).not.toMatch(/lasting addresses/)
    expect(keyCount()).toBe(before)
  } finally {
    node.setKeysLocked(false)
  }
  // The ended id stays written down in the page until the node answers; the page asks again each time a call of any site finds the node well.
  const poking = await openSite(app, chrome, 'delete-locked-poke', [{ code: CODE, groups: GROUPS }])
  servers.push(poking.site)
  expect(await waitFor(async () => {
    await callOnce(poking.site, poking.view, 'published')
    return keyCount() === 0
  }, 60_000)).toBe(true)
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
  const opened = await openSite(app, chrome, id, [{ code: CODE, groups: GROUPS }, { code: NAMES, groups: GROUPS }])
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
  expect(await callOnce(site, view, 'namePut', [kept, bytesOf(record), { every: 3600 }], NAMES)).toMatchObject({ ok: true, value: { verdict: 'ok' } })
  const listed = async (): Promise<{ keys: unknown, kept: unknown }> => ({ keys: (await callOnce(site, view, 'keys', [], NAMES) as { value: unknown }).value, kept: ((await callOnce(site, view, 'nameKept', [], NAMES)) as { value: Array<{ name: string }> }).value.map((each) => each.name) })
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

// Last: the key it keeps stays in the node on purpose, and the legs above read the node's keys down to none.
it('[app:site-delete-keeps-the-id-when-unticked] keeps the site\'s id when its box is unticked: the announce stops, the keys stay, and the site added again finds its key and names the folder with it again', async () => {
  const { site, cid, key, car } = await publishedSite('delete-kept', 'Orchard site')
  const before = keyCount()
  expect(before).toBeGreaterThan(0)
  const settings = await openSettings(app, chrome, '/apps')
  const { row, remove } = await armed(settings, 'Orchard site')
  expect(await row.locator('#w3s-remove-id input').isChecked()).toBe(true)
  await row.locator('#w3s-remove-id input').uncheck()
  expect(await row.locator('#w3s-armed-id').textContent()).toMatch(/^Orivon keeps the site's id\. What integrations kept for .+ under it stays, and every integration it used can recognise it if you add it again\.$/)
  await remove.click()
  expect(await waitFor(async () => await settings.locator('li.w3s-site', { hasText: 'Orchard site' }).count() === 0, 60_000)).toBe(true)
  expect(await deletedLine(settings)).not.toMatch(/lasting addresses|Removed from your browser too/)
  // The announce stops with the retired space; the id is not ended, so the node's page is told no id and the keys stay.
  expect(await waitFor(async () => !(await peerHas(cid)), 60_000)).toBe(true)
  expect(keyCount()).toBe(before)

  // Added again at the same address, the site is handed the id it had: the key it made is still its own, and the folder is named with it again.
  const view = await readded(site, 'delete-kept')
  const listed = (await callOnce(site, view, 'keys', [], NAMES) as { value: Array<{ label: string, name: string }> }).value
  expect(listed.map((each) => [each.label, each.name])).toEqual([['my-site', key]])
  // The Delete let go of the folder's copy and named the site's space anew, so the node keeps the folder in no space the site has now: the folder is imported again, and the kept key names it.
  expect(await importFolder(site, view, car, cid)).toMatchObject({ ok: true, value: { cid } })
  const naming = callOnce(site, view, 'namePublish', ['my-site', cid])
  await waitQuestion(app)
  await answerQuestion(app, 'Allow')
  expect(await naming).toMatchObject({ ok: true, value: { verdict: 'ok', name: key } })
  expect(keyCount()).toBe(before)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)
