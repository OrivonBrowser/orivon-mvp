// A site published from the browser is not copied to the pinning service the person connected: a page granted `publish` keeps a folder and announces it, the
// person answers the gate's sheet, which names no service, and the service is asked nothing before it, after it, on Not now, when the page stops announcing the
// folder or when the site is deleted. `published()` says `none` for the folder's pin. A pin the person made at the service by hand, for the very folder a site
// published, is never let go of. Keeping a copy at the service after a publish, and letting go of it, are off until the person's pinning service is told what a
// publish gives it. The fixture service is on this computer, so connecting it first asks the person for that one address, and the answer is held for the later calls.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/ipfs/e2e/e2e-publish-pinning.test.ts
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { carOfDag } from '../../../protocols/ipfs/tests/car.test-helpers.js'
import { buildDag } from '../../../protocols/ipfs/tests/dag.test-helpers.js'
import { createFixtureNetwork, startFixtureGateway } from '../../../../test/apps/ipfs-gateway/gateway.mjs'
import { ipfsGatewayEnv, startNamedGateway } from '../../../../test/support/ipfs-gateway-names.js'
import { startFixturePinningService } from '../../../../test/apps/pinning-service/service.mjs'
import { runCommand } from '../../../../test/support/auth-support.js'
import { assertNoElectronSurvivors } from '../../../../test/support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, questionGone, readQuestion, stubNativeDialogs, waitQuestion } from '../../../../test/support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { delay, waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { activeTabId, closeSiteTab, deleteButton } from '../../../../test/support/web3site-data-support.js'
import { openWeb3site } from '../../../../test/support/web3sites-support.js'
import { openSettings } from '../../../../test/support/web3sites-kept-support.js'
import { drawnPage, openPackagePage } from '../../../../test/support/package-gui-support.js'
import { bytesOf, openSite, runCode, verifierListening } from '../../../../test/integrations/code-support.js'
import type { AppServer, CodeRun, StepOutcome } from '../../../../test/integrations/code-support.js'
import { originOf } from '../../../main/integrations/install-entry-points.js'
import { IPFS_GUI } from '../gui/paths.js'
import { IPFS_PACKET } from '../listing.js'
import { publishSectionWhere, readPublishSection } from './ipfs-publish-report-support.js'

const CODE = 'IPFS_0_2'
const IPFS_GUI_URL = `${originOf(IPFS_PACKET)}/${IPFS_GUI}`
const GROUPS = ['read', 'store', 'preview', 'inspect', 'publish', 'address']
const CHUNK = 60_000
const ARMED = 'Click again to delete'
const RELAY = '/ip4/93.184.216.34/tcp/4821/p2p/12D3KooWT1YgJCM1X5ddHQBWwPU3uv51jpH4QBMkgzzgjxDy9xja'
/** Long enough after an announce was counted for a copy at the service to have been asked for, were one going to be. */
const QUIET_MS = 8_000

let app: ElectronApplication
let chrome: Page
let node: Awaited<ReturnType<typeof startFixtureGateway>>
let publicGateway: Awaited<ReturnType<typeof startFixtureGateway>>
let service: Awaited<ReturnType<typeof startFixturePinningService>>
const servers: AppServer[] = []

beforeAll(async () => {
  const network = createFixtureNetwork()
  node = await startNamedGateway({}, { features: 'add,pin,car,provide,ipns', network })
  publicGateway = await startNamedGateway({})
  service = await startFixturePinningService({ network })
  const launched = await launchShell({
    seedProfile: async (dir) => { await writeFile(join(dir, 'settings.json'), JSON.stringify({ version: 1, values: { 'web3.ipfsPublishRelay': RELAY } })) },
    env: {
      ORIVON_TEST_PASSWORD_KEYRING: '1',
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
  await Promise.all([node.close(), publicGateway.close(), service.close()])
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** Closes the package page the person was in, which brings them back to the tab they came from. */
async function leavePackagePage (): Promise<void> {
  await closeSiteTab(app, chrome, await activeTabId(chrome), 'orivon://integrations/GUI/')
}

/** Closes the Settings tab the person was in, which brings them back to the tab they came from. */
async function leaveSettings (): Promise<void> {
  await closeSiteTab(app, chrome, await activeTabId(chrome), 'orivon://settings')
}

/** The package's own page, drawn in the node declaration's session: its pinning section is the form, once the pinning integration has answered what is kept. */
async function openSection (): Promise<Page> {
  await openPackagePage(app, chrome, 'orivon.ipfs')
  expect(await waitFor(() => drawnPage(app, IPFS_GUI_URL) !== undefined, 60_000)).toBe(true)
  const page = drawnPage(app, IPFS_GUI_URL) as Page
  await page.waitForSelector('#pinning-form, #pinning-connected', { state: 'attached' })
  return page
}

/**
 * Connects the service on the IPFS package's page, as the person would, with its own address as the gateway. The service is on this computer, which the pinning
 * integration may reach only at the person's own word for that one address: the first connect asks, naming the address, and the service is asked nothing until the yes.
 */
async function connectService (): Promise<void> {
  const page = await openSection()
  // The form is drawn once the pinning integration has answered what is kept; it starts when the page first asks.
  await page.waitForSelector('#pinning-connect', { state: 'visible' })
  await page.fill('#pinning-url', service.url)
  await page.fill('#pinning-gateway-url', service.url)
  await page.fill('#pinning-token', service.token)
  await page.click('#pinning-connect')
  const asked = await readQuestion(await waitQuestion(app))
  expect(asked.message).toContain('127.0.0.1')
  expect(asked.detail).toContain('Pinning service')
  expect(service.requests).toEqual([])
  await answerQuestion(app, 'Allow')
  expect(await waitFor(async () => await page.locator('#pinning-connected').isVisible())).toBe(true)
  expect(await questionGone(app)).toBe(true)
  await leavePackagePage()
}

async function forgetService (): Promise<void> {
  const page = await openSection()
  await page.waitForSelector('#pinning-forget', { state: 'visible' })
  await page.click('#pinning-forget')
  expect(await waitFor(async () => await page.locator('#pinning-form').isVisible())).toBe(true)
  await leavePackagePage()
}

/** A site that keeps `files` in its own space as a folder, and the content id it was answered. */
async function keeps (site: AppServer, view: Page, files: Record<string, string | Uint8Array>): Promise<string> {
  const dag = await buildDag(files)
  const car = carOfDag(dag)
  const chunks: Uint8Array[] = []
  for (let at = 0; at < car.length; at += CHUNK) chunks.push(car.subarray(at, at + CHUNK))
  const id = `folder-${dag.root.toString().slice(-8)}`
  const run = await runCode(site, view, CODE, [
    { fn: 'importBegin', args: [id, car.length] },
    ...chunks.map((chunk) => ({ fn: 'importChunk', args: [id, bytesOf(chunk)] })),
    { fn: 'importEnd', args: [id] }
  ])
  expect(run.steps.at(-1)).toMatchObject({ ok: true, value: { cid: dag.root.toString() } })
  return dag.root.toString()
}

const stepOf = (run: CodeRun, index = 0): StepOutcome => run.steps[index] as StepOutcome

async function callOnce (site: AppServer, view: Page, fn: string, args: unknown[] = []): Promise<StepOutcome> {
  return stepOf(await runCode(site, view, CODE, [{ fn, args }]))
}

/** Calls `fn` and answers the sheet it raises with the button labelled `label`; returns what the sheet said and what the page was told. */
async function callAnswering (site: AppServer, view: Page, fn: string, args: unknown[], label: string): Promise<{ said: Awaited<ReturnType<typeof readQuestion>>, outcome: StepOutcome }> {
  const pending = callOnce(site, view, fn, args)
  const panel = await waitQuestion(app)
  const said = await readQuestion(panel)
  await answerQuestion(app, label)
  return { said, outcome: await pending }
}

async function newSite (id: string): Promise<{ site: AppServer, view: Page }> {
  const opened = await openSite(app, chrome, id, [{ code: CODE, groups: GROUPS }])
  servers.push(opened.site)
  return opened
}

/** What `published()` says of the pin of `cid`, as the page would read it. */
async function pinOf (site: AppServer, view: Page, cid: string): Promise<{ state: string, reason?: string } | undefined> {
  const answer = await callOnce(site, view, 'published')
  if (!answer.ok) return undefined
  const listed = (answer.value as { sites: Array<{ cid: string, pin?: { state: string, reason?: string } }> }).sites
  return listed.find((one) => one.cid === cid)?.pin
}

/** Deletes the Web3site row named `title` from the Settings page, arming the button and pressing it again, and waits until the row is gone. */
async function deleteWeb3site (page: Page, title: string): Promise<void> {
  const row = await openWeb3site(page, title)
  await row.locator('.w3s-actions').waitFor()
  await deleteButton(row).click()
  await waitFor(async () => (await deleteButton(row).textContent()) === ARMED)
  await deleteButton(row).click()
  expect(await waitFor(async () => await page.locator('li.w3s-site', { hasText: title }).count() === 0, 30_000)).toBe(true)
}

const deletes = (): number => service.requests.filter((request) => request.method === 'DELETE').length
const posts = (): number => service.requests.filter((request) => request.method === 'POST').length

/** The names of the pins the service holds of `cid`. */
const pinNames = (cid: string): string[] => service.held().filter((pin) => pin.cid === cid).map((pin) => pin.name)

/** Waits until the page's count of announces that ended well has grown past `before`, and then as long as a copy at the service would have been asked for after it. */
async function afterAnnounceCounted (before: number): Promise<void> {
  expect(await publishSectionWhere(app, chrome, (section) => (section.announces['ok'] ?? 0) > before)).toMatchObject({ announces: { ok: expect.any(Number) } })
  await delay(QUIET_MS)
}

it('[app:ipfs-code-published-pin-at-service] sends the service nothing when a site publishes: the sheet names no service, a Not now and an Allow ask it nothing, and the page reads none for the folder\'s pin', async () => {
  const { site, view } = await newSite('pin-keep')
  const cid = await keeps(site, view, { 'index.html': '<!doctype html><title>garden</title><body>tomatoes in May</body>', 'style.css': 'body { color: #123 }' })
  const announcedBefore = (await readPublishSection(app, chrome)).announces['ok'] ?? 0

  // With no service connected the sheet does not mention one, and a Not now asks nothing of anyone.
  const none = await callAnswering(site, view, 'provide', [cid], 'Not now')
  expect(none.said.message).not.toMatch(/pinning service/)
  expect(none.outcome).toEqual({ ok: true, value: { verdict: 'declined' } })
  await connectService()
  expect(service.requests.map((request) => `${request.method} ${request.path}`)).toEqual(['GET /pins'])
  service.requests.length = 0
  const back = view
  expect(await pinOf(site, back, cid)).toEqual({ state: 'none' })

  // With a service connected the gate's sheet is the same: it names no service and no copy, and a Not now still asks the service nothing.
  const host = `127.0.0.1:${new URL(service.url).port}`
  const refused = await callAnswering(site, back, 'provide', [cid], 'Not now')
  expect(`${refused.said.message} ${refused.said.detail} ${refused.said.facts.join('\n')}`).not.toMatch(/pinning service|a copy is kept/i)
  expect(`${refused.said.message} ${refused.said.detail} ${refused.said.facts.join('\n')}`).not.toContain(host)
  expect(refused.outcome).toEqual({ ok: true, value: { verdict: 'declined' } })
  expect(service.requests).toEqual([])

  // Allow: the node announces, and the service is asked nothing, not once the page has counted the announce and not after the time a copy would have taken.
  const published = await callAnswering(site, back, 'provide', [cid], 'Allow')
  expect(published.outcome).toMatchObject({ ok: true, value: { verdict: 'ok' } })
  await afterAnnounceCounted(announcedBefore)
  expect(service.requests).toEqual([])
  expect(posts()).toBe(0)
  expect(service.held()).toEqual([])

  // The page is told nothing is held at a service, and nothing of the service.
  expect(await pinOf(site, back, cid)).toEqual({ state: 'none' })
  expect(await callOnce(site, back, 'published')).toMatchObject({ ok: true, value: { sites: [{ cid, announced: 'yes', pin: { state: 'none' } }] } })
  expect(JSON.stringify(await callOnce(site, back, 'published'))).not.toContain(service.token)
  expect(JSON.stringify(await callOnce(site, back, 'published'))).not.toContain(host)
  expect(service.requests).toEqual([])
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:ipfs-code-published-pin-at-service] lets go of nothing at the service when the page stops announcing a folder and when the site is deleted, and leaves the pin the person made there for the very same folder', async () => {
  const stopped = await newSite('pin-same-withdraw')
  const first = await keeps(stopped.site, stopped.view, { 'index.html': '<!doctype html><title>published, and pinned by hand</title>' })
  await callAnswering(stopped.site, stopped.view, 'provide', [first], 'Allow')
  service.pinByHand(first, 'my backup')
  expect(pinNames(first)).toEqual(['my backup'])
  const withdrawn = deletes()
  expect(await callOnce(stopped.site, stopped.view, 'unprovide', [first])).toEqual({ ok: true, value: true })
  await delay(QUIET_MS)
  expect(deletes()).toBe(withdrawn)
  expect(pinNames(first)).toEqual(['my backup'])

  const deleted = await newSite('pin-same-delete')
  const second = await keeps(deleted.site, deleted.view, { 'index.html': '<!doctype html><title>deleted, and pinned by hand</title>' })
  await callAnswering(deleted.site, deleted.view, 'provide', [second], 'Allow')
  service.pinByHand(second, 'my backup')
  const before = deletes()
  const asked = service.requests.length
  const tab = await activeTabId(chrome)
  await runCommand(chrome, 'tab.new')
  await closeSiteTab(app, chrome, tab, deleted.site.origin)
  await deleteWeb3site(await openSettings(app, chrome, '/apps'), 'Behaviour pin-same-delete')
  await delay(QUIET_MS)
  // Not a search for the folder either: a request that finds no pin of Orivon's to remove still tells the service which site's folder is asked about.
  expect(service.requests.length).toBe(asked)
  expect(deletes()).toBe(before)
  expect(pinNames(second)).toEqual(['my backup'])
  expect(posts()).toBe(0)
  await leaveSettings()
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:ipfs-code-published-pin-at-service] asks nothing of a service that was forgotten', async () => {
  await forgetService()
  service.requests.length = 0
  const { site, view } = await newSite('pin-forgotten')
  const cid = await keeps(site, view, { 'index.html': '<!doctype html><title>forgotten</title>' })
  const published = await callAnswering(site, view, 'provide', [cid], 'Allow')
  expect(published.said.message).not.toMatch(/pinning service/)
  expect(published.outcome).toMatchObject({ ok: true, value: { verdict: 'ok' } })
  expect(await pinOf(site, view, cid)).toEqual({ state: 'none' })
  expect(service.requests).toEqual([])
}, QA_TEST_TIMEOUT_MS)
