// A site published from the browser is kept at the pinning service the person connected, and the page is told how far that got: a page granted `publish`
// keeps a folder and announces it, the person's yes covers the service as well and the sheet names it, and only then is the service asked to keep the
// folder. `published()` says queued, pinning or pinned for it, and says pinned only once the service's own answer and its gateway both name the folder.
// A service that answers about another content id never reads pinned. Stopping the announce and deleting the site ask the service to let the folder go.
// Nothing is asked of the service before the announce, on Not now, or with no service connected.
//
//   node scripts/build-e2e.mjs && node scripts/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-publish-pinning.test.ts
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { carOfDag } from '../../src/protocols/ipfs/tests/car.test-helpers.js'
import { buildDag } from '../../src/protocols/ipfs/tests/dag.test-helpers.js'
import { createFixtureNetwork, startFixtureGateway } from '../apps/ipfs-gateway/gateway.mjs'
import { startFixturePinningService } from '../apps/pinning-service/service.mjs'
import { runCommand } from '../support/auth-support.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { activeTabId, closeSiteTab, deleteButton } from '../support/web3site-data-support.js'
import { openWeb3site } from '../support/web3sites-support.js'
import { openSettings } from '../support/web3sites-kept-support.js'
import { bytesOf, openSite, runCode, verifierListening } from './code-support.js'
import type { AppServer, CodeRun, StepOutcome } from './code-support.js'

const CODE = 'IPFS_0_2'
const GROUPS = ['read', 'store', 'preview', 'publish', 'address']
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
  node = await startFixtureGateway({}, { features: 'add,pin,car,provide,ipns', network })
  publicGateway = await startFixtureGateway({})
  service = await startFixturePinningService({ network })
  const launched = await launchShell({
    seedProfile: async (dir) => { await writeFile(join(dir, 'settings.json'), JSON.stringify({ version: 1, values: { 'web3.ipfsPublishRelay': RELAY } })) },
    env: {
      ORIVON_TEST_PASSWORD_KEYRING: '1',
      ORIVON_TEST_ETH_FIXTURES: JSON.stringify({}),
      ORIVON_TEST_IPFS_GATEWAYS: publicGateway.url,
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

/** Closes the Settings tab the person was in, which brings them back to the tab they came from. */
async function leaveSettings (): Promise<void> {
  await closeSiteTab(app, chrome, await activeTabId(chrome), 'orivon://settings')
}

/** Connects the service through Settings, as the person would, with its own address as the gateway. */
async function connectService (): Promise<void> {
  const page = await openSettings(app, chrome, '/pinning')
  await page.waitForSelector('#pinning-connect')
  // The rail draws an icon beside Swarm storage and the pinning service, as it does beside every other entry.
  for (const entry of ['Swarm storage', 'Pinning service']) expect(await page.locator('.nav-item', { hasText: entry }).locator('svg.icon').count(), entry).toBe(1)
  await page.fill('#pinning-url', service.url)
  await page.fill('#pinning-gateway-url', service.url)
  await page.fill('#pinning-token', service.token)
  await page.click('#pinning-connect')
  expect(await waitFor(async () => (await page.locator('#pinning-host').count()) === 1)).toBe(true)
  await leaveSettings()
}

async function forgetService (): Promise<void> {
  const page = await openSettings(app, chrome, '/pinning')
  await page.click('#pinning-forget')
  expect(await waitFor(async () => (await page.locator('#pinning-url').count()) === 1)).toBe(true)
  await leaveSettings()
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
      return asked() >= first + 2
    }, PIN_WAIT_MS)
    expect(again, 'the service was asked only once').toBe(true)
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
  expect(service.held().some((pin) => pin.cid === second)).toBe(false)
  expect(service.held().map((pin) => pin.cid)).toContain(byHand)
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
