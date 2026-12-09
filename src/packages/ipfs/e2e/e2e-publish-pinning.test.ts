// A site published from the browser is kept at the pinning service the person connected, and the page is told how far that got: a page granted `publish`
// keeps a folder and announces it, the person's yes covers the service as well and the sheet names it, and only then is the service asked to keep the
// folder. `published()` says queued, pinning or pinned for it, and says pinned only once the service's own answer and its gateway both name the folder.
// A service that answers about another content id never reads pinned. Stopping the announce and deleting the site ask the service to let the folder go,
// unless another site still keeps or announces the same folder, which is one copy at the service: that copy stays while it is relied on, and goes with the last.
// Nothing is asked of the service before the announce, on Not now, or with no service connected. The fixture service is on this computer, so connecting it
// first asks the person for that one address, and the answer is held for the later calls.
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
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../../../../test/support/qa-helpers.js'
import { activeTabInfo, waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { activeTabId, closeSiteTab, deleteButton } from '../../../../test/support/web3site-data-support.js'
import { openWeb3site } from '../../../../test/support/web3sites-support.js'
import { openSettings } from '../../../../test/support/web3sites-kept-support.js'
import { drawnPage, openPackagePage } from '../../../../test/support/package-gui-support.js'
import { bytesOf, openSite, runCode, verifierListening } from '../../../../test/integrations/code-support.js'
import type { AppServer, CodeRun, StepOutcome } from '../../../../test/integrations/code-support.js'
import { originOf } from '../../../main/integrations/install-entry-points.js'
import { IPFS_GUI } from '../gui/paths.js'
import { IPFS_PACKET } from '../listing.js'

const CODE = 'IPFS_0_2'
const IPFS_GUI_URL = `${originOf(IPFS_PACKET)}/${IPFS_GUI}`
const GROUPS = ['read', 'store', 'preview', 'inspect', 'publish', 'address']
const CHUNK = 60_000
const ARMED = 'Click again to delete'
const RELAY = '/ip4/93.184.216.34/tcp/4821/p2p/12D3KooWT1YgJCM1X5ddHQBWwPU3uv51jpH4QBMkgzzgjxDy9xja'
const PIN_WAIT_MS = 45_000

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

/** Reads `published()` until the pin of `cid` is `wanted`, and returns every state it showed on the way. */
async function until (site: AppServer, view: Page, cid: string, wanted: string): Promise<string[]> {
  const seen: string[] = []
  const reached = await waitFor(async () => {
    const state = (await pinOf(site, view, cid))?.state ?? 'missing'
    if (seen.at(-1) !== state) seen.push(state)
    return state === wanted
  }, PIN_WAIT_MS)
  expect(reached, `the pin never read ${wanted}: ${JSON.stringify(seen)}`).toBe(true)
  return seen
}

/** What the report says of the requests to let a folder go, by outcome: counts only; the tab the report opened in is closed again. */
async function releaseCounts (): Promise<Record<string, number>> {
  const open = (): Page[] => app.windows().filter((window) => window.url().startsWith('orivon://report') && !window.isClosed())
  await runCommand(chrome, 'report.open')
  expect(await waitFor(() => open().length > 0)).toBe(true)
  const page = open()[0] as Page
  const tab = (await activeTabInfo(chrome)).activeId as string
  await page.waitForSelector('#report-preview', { state: 'attached' })
  let text = ''
  expect(await waitFor(async () => { text = await page.locator('#report-preview').textContent() ?? ''; return text.includes('"pinning"') }), text.slice(0, 300)).toBe(true)
  await chrome.evaluate((id) => { (window as unknown as { orivonShell: { closeTab: (id: string) => void } }).orivonShell.closeTab(id) }, tab)
  expect(await waitFor(() => open().length === 0)).toBe(true)
  const releases = (JSON.parse(text) as { diagnostics: { publishing: { pinning: { releases: Record<string, number> } } } }).diagnostics.publishing.pinning.releases
  expect(Object.values(releases).every((count) => Number.isInteger(count))).toBe(true)
  return releases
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

/** The row of a deleted site leaves the list once its grants go, before the node and the service are asked about its folders, so what the service holds is waited for, not read at once. */
async function serviceLetGo (cid: string): Promise<void> {
  expect(await waitFor(() => !service.held().some((pin) => pin.cid === cid), PIN_WAIT_MS), 'the service still holds the folder of the deleted site').toBe(true)
}

/** Waits until the report counts `count` folders left at the service for another site, which a Delete counts after its row has left the list. */
async function keptForAnotherCounted (count: number): Promise<void> {
  expect(await waitFor(async () => ((await releaseCounts())['kept-for-another'] ?? 0) >= count, 20_000), 'the report never counted the folder left for another site').toBe(true)
}

const posts = (): Array<{ cid: string, origins?: string[] }> => service.requests.filter((request) => request.method === 'POST').map((request) => JSON.parse(request.body) as { cid: string, origins?: string[] })

it('[app:ipfs-code-published-pin-at-service] asks the service to keep a folder only after the announce and the yes, names the service on the sheet, and reads pinned only once the service and its gateway name the folder', async () => {
  const { site, view } = await newSite('pin-keep')
  const cid = await keeps(site, view, { 'index.html': '<!doctype html><title>garden</title><body>tomatoes in May</body>', 'style.css': 'body { color: #123 }' })

  // With no service connected the sheet does not mention one, a Not now asks nothing of anyone, and the page is told nothing is held at a service.
  const none = await callAnswering(site, view, 'provide', [cid], 'Not now')
  expect(none.said.message).not.toMatch(/pinning service/)
  expect(none.outcome).toEqual({ ok: true, value: { verdict: 'declined' } })
  await connectService()
  expect(service.requests.map((request) => `${request.method} ${request.path}`)).toEqual(['GET /pins'])
  service.requests.length = 0
  const back = view
  expect(await pinOf(site, back, cid)).toEqual({ state: 'none' })
  service.requests.length = 0

  // The sheet names the service and says the person pays it; a Not now still asks the service nothing.
  const refused = await callAnswering(site, back, 'provide', [cid], 'Not now')
  expect(refused.said.message).toContain('Your pinning service will also be asked to keep a copy')
  expect(refused.said.facts.join('\n')).toContain(`A copy is kept at 127.0.0.1:${new URL(service.url).port}, your pinning service`)
  expect(refused.said.facts.join('\n')).toMatch(/you pay it/)
  expect(refused.outcome).toEqual({ ok: true, value: { verdict: 'declined' } })
  expect(service.requests).toEqual([])

  // Publish: the node announces first, then the service is asked once for exactly that folder, with the token in the header alone.
  const published = await callAnswering(site, back, 'provide', [cid], 'Publish')
  expect(published.outcome).toMatchObject({ ok: true, value: { verdict: 'ok' } })
  expect(await waitFor(() => posts().length === 1)).toBe(true)
  expect(posts()[0]?.cid).toBe(cid)
  for (const request of service.requests) {
    expect(request.authorized).toBe(true)
    expect(`${request.path}${request.query}${request.body}`).not.toContain(service.token)
  }

  // The page watches it go from asked to held; every state on the way is one of the service's, and the end is pinned.
  const seen = await until(site, back, cid, 'pinned')
  expect(seen.slice(0, -1).every((state) => state === 'queued' || state === 'pinning')).toBe(true)
  expect(service.held()).toEqual([expect.objectContaining({ cid, status: 'pinned' })])
  // The gateway was asked for the root block of exactly that folder, and the token did not go with that request.
  const gateway = service.requests.filter((request) => request.path === `/ipfs/${cid}`)
  expect(gateway.length).toBeGreaterThan(0)
  expect(gateway.every((request) => !request.authorized)).toBe(true)
  expect(await callOnce(site, back, 'published')).toMatchObject({ ok: true, value: { sites: [{ cid, announced: 'yes', pin: { state: 'pinned' } }] } })
  expect(JSON.stringify(await callOnce(site, back, 'published'))).not.toContain(service.token)
  expect(JSON.stringify(await callOnce(site, back, 'published'))).not.toContain(new URL(service.url).host)

  // Asking to announce it again raises no sheet and no second request to the service.
  expect(await callOnce(site, back, 'provide', [cid])).toMatchObject({ ok: true, value: { verdict: 'ok' } })
  expect(posts()).toHaveLength(1)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:ipfs-code-published-pin-at-service] shows on the site\'s row in Settings what the service holds of each folder it published, and that this computer must stay on until it is kept', async () => {
  const { site, view } = await newSite('pin-row')
  const cid = await keeps(site, view, { 'index.html': '<!doctype html><title>row</title>' })
  const host = `127.0.0.1:${new URL(service.url).port}`
  service.behave('never')
  try {
    expect(await callAnswering(site, view, 'provide', [cid], 'Publish')).toMatchObject({ outcome: { ok: true, value: { verdict: 'ok' } } })
    expect(await waitFor(() => posts().some((post) => post.cid === cid))).toBe(true)
    const page = await openSettings(app, chrome, '/apps')
    const row = await openWeb3site(page, 'Behaviour pin-row')
    const pin = row.locator('.w3s-published-folder .w3s-pin')
    await pin.waitFor()
    expect(await pin.textContent()).toBe(`Queued at ${host}`)
    expect(await row.locator('.w3s-published-announce').textContent()).toMatch(/^Announced/)
    expect(await row.locator('.w3s-published-note').textContent()).toContain('Keep this computer on')
    expect(await row.locator('.w3s-published-cid').textContent()).not.toContain(cid)
  } finally {
    service.behave('normal')
  }
  // The panel reads the state when it opens, so each look is a fresh page.
  const again = await openSettings(app, chrome, '/apps')
  let reopened = await openWeb3site(again, 'Behaviour pin-row')
  const kept = await waitFor(async () => {
    await again.reload()
    reopened = await openWeb3site(again, 'Behaviour pin-row')
    return (await reopened.locator('.w3s-published-folder .w3s-pin').textContent()) === `Kept at ${host}`
  }, PIN_WAIT_MS)
  expect(kept).toBe(true)
  expect(await reopened.locator('.w3s-published-note').count()).toBe(0)
  await leaveSettings()
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:ipfs-code-published-pin-at-service] never reads pinned for a service that answers about another content id, and says so in words', async () => {
  const { site, view } = await newSite('pin-lie')
  const cid = await keeps(site, view, { 'index.html': '<!doctype html><title>another garden</title>' })
  service.behave('lie')
  try {
    expect(await callAnswering(site, view, 'provide', [cid], 'Publish')).toMatchObject({ outcome: { ok: true, value: { verdict: 'ok' } } })
    // The service says pinned and names another folder: the page is told that, over as many readings as the service is asked for.
    const readings: Array<{ state: string, reason?: string }> = []
    const asked = (): number => service.requests.filter((request) => request.method === 'GET' && request.path === '/pins').length
    const first = asked()
    const again = await waitFor(async () => {
      const reading = await pinOf(site, view, cid)
      if (reading !== undefined) readings.push(reading)
      return asked() >= first + 2 && readings.length > 1
    }, PIN_WAIT_MS)
    expect(again, 'the service was asked only once, or the page was told only once').toBe(true)
    expect(readings.length).toBeGreaterThan(1)
    expect(readings.every((reading) => reading.state !== 'pinned')).toBe(true)
    expect(readings.at(-1)?.reason).toContain('different content id')
  } finally {
    service.behave('normal')
  }
}, QA_TEST_TIMEOUT_MS)

it('[app:ipfs-code-published-pin-at-service] reads failed with the service\'s reason in words when it cannot keep the folder', async () => {
  const { site, view } = await newSite('pin-refused')
  const cid = await keeps(site, view, { 'index.html': '<!doctype html><title>no funds</title>' })
  service.behave('funds')
  try {
    expect(await callAnswering(site, view, 'provide', [cid], 'Publish')).toMatchObject({ outcome: { ok: true, value: { verdict: 'ok' } } })
    expect(await waitFor(async () => (await pinOf(site, view, cid))?.state === 'failed', 20_000)).toBe(true)
    expect(await pinOf(site, view, cid)).toEqual({ state: 'failed', reason: 'the service says the account has no funds left' })
  } finally {
    service.behave('normal')
  }
}, QA_TEST_TIMEOUT_MS)

it('[app:ipfs-code-published-pin-at-service] asks the service to let a folder go when the page stops announcing it, and when the site is deleted', async () => {
  const stopped = await newSite('pin-withdraw')
  const first = await keeps(stopped.site, stopped.view, { 'index.html': '<!doctype html><title>first</title>' })
  await callAnswering(stopped.site, stopped.view, 'provide', [first], 'Publish')
  await until(stopped.site, stopped.view, first, 'pinned')
  expect(service.held().map((pin) => pin.cid)).toContain(first)
  expect(await callOnce(stopped.site, stopped.view, 'unprovide', [first])).toEqual({ ok: true, value: true })
  expect(await waitFor(() => !service.held().some((pin) => pin.cid === first))).toBe(true)
  expect(service.requests.some((request) => request.method === 'DELETE' && request.authorized)).toBe(true)
  expect(await pinOf(stopped.site, stopped.view, first)).toEqual({ state: 'none' })

  // A pin the person made by hand at the service, for a folder the browser never asked about, stays.
  const byHand = (await buildDag({ 'hand.txt': 'made at the service by the person' })).root.toString()
  service.pinByHand(byHand)

  const deleted = await newSite('pin-delete')
  const second = await keeps(deleted.site, deleted.view, { 'index.html': '<!doctype html><title>second</title>' })
  await callAnswering(deleted.site, deleted.view, 'provide', [second], 'Publish')
  await until(deleted.site, deleted.view, second, 'pinned')
  const tab = await activeTabId(chrome)
  await runCommand(chrome, 'tab.new')
  await closeSiteTab(app, chrome, tab, deleted.site.origin)
  const page = await openSettings(app, chrome, '/apps')
  const row = await openWeb3site(page, 'Behaviour pin-delete')
  await row.locator('.w3s-actions').waitFor()
  await deleteButton(row).click()
  await waitFor(async () => (await deleteButton(row).textContent()) === ARMED)
  await deleteButton(row).click()
  expect(await waitFor(async () => await page.locator('li.w3s-site', { hasText: 'Behaviour pin-delete' }).count() === 0, 30_000)).toBe(true)
  await serviceLetGo(second)
  expect(service.held().map((pin) => pin.cid)).toContain(byHand)
  await leaveSettings()
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

/** The names of the pins the service holds of `cid`. */
const pinNames = (cid: string): string[] => service.held().filter((pin) => pin.cid === cid).map((pin) => pin.name)

it('[app:ipfs-code-published-pin-at-service] lets go only of the pin the browser made, when the page stops announcing a folder and when the site is deleted, and leaves a pin the person made at the service for the very same folder', async () => {
  const stopped = await newSite('pin-same-withdraw')
  const first = await keeps(stopped.site, stopped.view, { 'index.html': '<!doctype html><title>pinned by the browser and by hand</title>' })
  await callAnswering(stopped.site, stopped.view, 'provide', [first], 'Publish')
  await until(stopped.site, stopped.view, first, 'pinned')
  service.pinByHand(first, 'my backup')
  expect(pinNames(first)).toEqual([`Orivon ${first.slice(0, 16)}`, 'my backup'])
  const withdrawn = deletes()
  expect(await callOnce(stopped.site, stopped.view, 'unprovide', [first])).toEqual({ ok: true, value: true })
  expect(await waitFor(() => deletes() > withdrawn)).toBe(true)
  expect(pinNames(first)).toEqual(['my backup'])
  expect(deletes()).toBe(withdrawn + 1)

  const deleted = await newSite('pin-same-delete')
  const second = await keeps(deleted.site, deleted.view, { 'index.html': '<!doctype html><title>deleted, and pinned by hand</title>' })
  await callAnswering(deleted.site, deleted.view, 'provide', [second], 'Publish')
  await until(deleted.site, deleted.view, second, 'pinned')
  service.pinByHand(second, 'my backup')
  const before = deletes()
  const tab = await activeTabId(chrome)
  await runCommand(chrome, 'tab.new')
  await closeSiteTab(app, chrome, tab, deleted.site.origin)
  await deleteWeb3site(await openSettings(app, chrome, '/apps'), 'Behaviour pin-same-delete')
  expect(await waitFor(() => deletes() > before, PIN_WAIT_MS), 'the service was never asked to let the folder go').toBe(true)
  expect(pinNames(second)).toEqual(['my backup'])
  expect(deletes()).toBe(before + 1)
  await leaveSettings()
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:ipfs-code-published-pin-at-service] keeps the copy at the service while another site still keeps or announces the same folder, and a site that never kept it cannot make the service let go of it', async () => {
  const SHARED = { 'index.html': '<!doctype html><title>two sites, one folder</title>' }
  const one = await newSite('pin-shared-a')
  const cid = await keeps(one.site, one.view, SHARED)
  await callAnswering(one.site, one.view, 'provide', [cid], 'Publish')
  await until(one.site, one.view, cid, 'pinned')
  const two = await newSite('pin-shared-b')
  expect(await keeps(two.site, two.view, SHARED)).toBe(cid)
  await callAnswering(two.site, two.view, 'provide', [cid], 'Publish')
  await until(two.site, two.view, cid, 'pinned')
  // One folder is one copy at the service, however many sites published it.
  expect(posts().filter((post) => post.cid === cid)).toHaveLength(1)
  expect(service.held().filter((pin) => pin.cid === cid)).toHaveLength(1)

  // A site that never kept the folder is told it announced nothing, and the service is not asked.
  const stranger = await newSite('pin-shared-c')
  const before = deletes()
  const counted = (await releaseCounts())['kept-for-another'] ?? 0
  expect(await callOnce(stranger.site, stranger.view, 'unprovide', [cid])).toEqual({ ok: true, value: false })

  // The first site stops announcing it: the second still does, so the copy stays and the report counts it, by number.
  const viewOne = await visit(app, chrome, `${one.site.origin}/`)
  expect(await callOnce(one.site, viewOne, 'unprovide', [cid])).toEqual({ ok: true, value: true })
  expect(await waitFor(async () => ((await releaseCounts())['kept-for-another'] ?? 0) >= counted + 1, 20_000)).toBe(true)
  // The stranger's call counted nothing: a release it caused would have been counted as well, a moment after.
  await new Promise((resolve) => setTimeout(resolve, 2_000))
  expect((await releaseCounts())['kept-for-another'] ?? 0).toBe(counted + 1)
  expect(deletes()).toBe(before)
  expect(service.held().map((pin) => pin.cid)).toContain(cid)
  // The second site still reads it pinned, and is not told a thing about the first.
  const viewTwo = await visit(app, chrome, `${two.site.origin}/`)
  expect(await pinOf(two.site, viewTwo, cid)).toEqual({ state: 'pinned' })
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:ipfs-code-published-pin-at-service] keeps the copy when one of two sites that published the same folder is deleted, and lets go of it when the other is', async () => {
  const SHARED = { 'index.html': '<!doctype html><title>two deleted sites, one folder</title>' }
  const gone = await newSite('pin-del-a')
  const cid = await keeps(gone.site, gone.view, SHARED)
  await callAnswering(gone.site, gone.view, 'provide', [cid], 'Publish')
  await until(gone.site, gone.view, cid, 'pinned')
  const last = await newSite('pin-del-b')
  expect(await keeps(last.site, last.view, SHARED)).toBe(cid)
  await callAnswering(last.site, last.view, 'provide', [cid], 'Publish')
  await until(last.site, last.view, cid, 'pinned')
  const before = deletes()
  const counted = (await releaseCounts())['kept-for-another'] ?? 0

  // The first site is deleted: its tab is the second's now, so it has none open. The copy stays for the second.
  const page = await openSettings(app, chrome, '/apps')
  const first = await openWeb3site(page, 'Behaviour pin-del-a')
  await first.locator('.w3s-actions').waitFor()
  await deleteButton(first).click()
  await waitFor(async () => (await deleteButton(first).textContent()) === ARMED)
  await deleteButton(first).click()
  expect(await waitFor(async () => await page.locator('li.w3s-site', { hasText: 'Behaviour pin-del-a' }).count() === 0, 30_000)).toBe(true)
  expect(deletes()).toBe(before)
  expect(service.held().map((pin) => pin.cid)).toContain(cid)
  await leaveSettings()
  await keptForAnotherCounted(counted + 1)
  expect(((await releaseCounts())['kept-for-another'] ?? 0)).toBe(counted + 1)

  // The second site is deleted: no other site keeps the folder, so the service is asked to let go of it.
  const tab = await activeTabId(chrome)
  await runCommand(chrome, 'tab.new')
  await closeSiteTab(app, chrome, tab, last.site.origin)
  const again = await openSettings(app, chrome, '/apps')
  const second = await openWeb3site(again, 'Behaviour pin-del-b')
  await second.locator('.w3s-actions').waitFor()
  await deleteButton(second).click()
  await waitFor(async () => (await deleteButton(second).textContent()) === ARMED)
  await deleteButton(second).click()
  expect(await waitFor(async () => await again.locator('li.w3s-site', { hasText: 'Behaviour pin-del-b' }).count() === 0, 30_000)).toBe(true)
  await serviceLetGo(cid)
  expect(deletes()).toBe(before + 1)
  await leaveSettings()
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:ipfs-code-published-pin-at-service] keeps the copy while another site only keeps the same folder without announcing it, and lets go of it when that site is deleted', async () => {
  const SHARED = { 'index.html': '<!doctype html><title>one announces, one only keeps</title>' }
  const announcing = await newSite('pin-hold-a')
  const cid = await keeps(announcing.site, announcing.view, SHARED)
  await callAnswering(announcing.site, announcing.view, 'provide', [cid], 'Publish')
  await until(announcing.site, announcing.view, cid, 'pinned')
  const holder = await newSite('pin-hold-b')
  expect(await keeps(holder.site, holder.view, SHARED)).toBe(cid)
  const before = deletes()
  const counted = (await releaseCounts())['kept-for-another'] ?? 0

  // The announcing site is deleted: the other still pins the folder in the node, so the copy at the service stays for it.
  const page = await openSettings(app, chrome, '/apps')
  await deleteWeb3site(page, 'Behaviour pin-hold-a')
  expect(deletes()).toBe(before)
  expect(service.held().map((pin) => pin.cid)).toContain(cid)
  await leaveSettings()
  await keptForAnotherCounted(counted + 1)
  expect((await releaseCounts())['kept-for-another'] ?? 0).toBe(counted + 1)

  // The site that only kept it is deleted: nothing else keeps the folder, so the service is asked to let go of it.
  const tab = await activeTabId(chrome)
  await runCommand(chrome, 'tab.new')
  await closeSiteTab(app, chrome, tab, holder.site.origin)
  const again = await openSettings(app, chrome, '/apps')
  await deleteWeb3site(again, 'Behaviour pin-hold-b')
  await serviceLetGo(cid)
  expect(deletes()).toBe(before + 1)
  await leaveSettings()
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:ipfs-code-published-pin-at-service] asks nothing of a service that was forgotten', async () => {
  await forgetService()
  service.requests.length = 0
  const { site, view } = await newSite('pin-forgotten')
  const cid = await keeps(site, view, { 'index.html': '<!doctype html><title>forgotten</title>' })
  const published = await callAnswering(site, view, 'provide', [cid], 'Publish')
  expect(published.said.message).not.toMatch(/pinning service/)
  expect(published.outcome).toMatchObject({ ok: true, value: { verdict: 'ok' } })
  expect(await pinOf(site, view, cid)).toEqual({ state: 'none' })
  expect(service.requests).toEqual([])
}, QA_TEST_TIMEOUT_MS)
