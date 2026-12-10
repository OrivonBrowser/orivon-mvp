// A computer whose router maps no port starts its IPFS node to punch a hole. When the node says punching cannot work here, the browser starts it again to
// listen on its port, so a port the person forwards by hand still serves; the person is told what can still be done only once the node listens and is still
// not reached, and the report says the node fell back and why. The stand-in for the node reads the options of a start as the real node's start does
// (`ORIVON_TEST_IPFS_STARTS`), so the whole decision runs in the real shell, and the fixture says what a node that punches would say.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/ipfs/e2e/e2e-publish-punch-fallback.test.ts
import { afterAll, beforeEach, afterEach, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { carOfDag } from '../../../protocols/ipfs/tests/car.test-helpers.js'
import { buildDag } from '../../../protocols/ipfs/tests/dag.test-helpers.js'
import { createFixtureNetwork, startFixtureGateway } from '../../../../test/apps/ipfs-gateway/gateway.mjs'
import { ipfsGatewayEnv, startNamedGateway } from '../../../../test/support/ipfs-gateway-names.js'
import { runCommand } from '../../../../test/support/auth-support.js'
import { assertNoElectronSurvivors } from '../../../../test/support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, questionGone, readQuestion, stubNativeDialogs, waitQuestion } from '../../../../test/support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { activeTabInfo, waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { bytesOf, openSite, runCode, verifierListening } from '../../../../test/integrations/code-support.js'
import type { AppServer, StepOutcome } from '../../../../test/integrations/code-support.js'

const CODE = 'IPFS_0_2'
const GROUPS = ['read', 'store', 'preview', 'inspect', 'publish', 'address']
const CHUNK = 60_000

type FixtureNode = Awaited<ReturnType<typeof startFixtureGateway>>

let app: ElectronApplication
let chrome: Page
let node: FixtureNode
let peer: FixtureNode
let publicGateway: FixtureNode
const servers: AppServer[] = []

interface ReachReport { readonly mapping: string, readonly via: string, readonly fellBack: string, readonly reach: string, readonly reason: string }

beforeEach(async () => {
  const network = createFixtureNetwork()
  node = await startNamedGateway({}, { features: 'add,pin,car,provide,ipns,sealed-keys', network })
  peer = await startNamedGateway({}, { network })
  publicGateway = await startNamedGateway({})
  const launched = await launchShell({
    env: {
      ORIVON_TEST_ETH_FIXTURES: JSON.stringify({}),
      ...ipfsGatewayEnv(publicGateway),
      ORIVON_TEST_DOH: `${publicGateway.url}/dns-query`,
      ORIVON_TEST_IPFS_NODE: node.url,
      ORIVON_TEST_IPFS_NODE_RETRY_WAIT_MS: '500',
      // A router that opens no port, a node whose answer about being reached counts at once, and a node whose start reads the options like the real one's.
      ORIVON_TEST_ROUTER_MAPPING: 'none',
      ORIVON_TEST_IPFS_SETTLE_MS: '0',
      ORIVON_TEST_IPFS_STARTS: '1'
    }
  })
  app = launched.app
  chrome = launched.chrome
  await stubNativeDialogs(app)
  expect(await verifierListening(app)).toBe(true)
}, 120_000)

afterEach(async () => {
  await app.close().catch(() => {})
  await Promise.all(servers.splice(0).map(async (server) => { await server.close() }))
  await Promise.all([node.close(), peer.close(), publicGateway.close()])
})

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** What the report says of who can open the sites, read from the page the person would send. */
async function reachInReport (): Promise<ReachReport> {
  const open = (): Page[] => app.windows().filter((window) => window.url().startsWith('orivon://report') && !window.isClosed())
  await runCommand(chrome, 'report.open')
  expect(await waitFor(() => open().length > 0)).toBe(true)
  const page = open()[0] as Page
  const tab = (await activeTabInfo(chrome)).activeId as string
  await page.waitForSelector('#report-preview', { state: 'attached' })
  let text = ''
  expect(await waitFor(async () => { text = await page.locator('#report-preview').textContent() ?? ''; return text.includes('"reach"') }), text.slice(0, 300)).toBe(true)
  await chrome.evaluate((id) => { (window as unknown as { orivonShell: { closeTab: (id: string) => void } }).orivonShell.closeTab(id) }, tab)
  expect(await waitFor(() => open().length === 0)).toBe(true)
  // What the browser knows of the way to reach this computer is the publishing block's; whether it is reached, and why not, is the IPFS package's section.
  const { diagnostics } = JSON.parse(text) as { diagnostics: { publishing: { reach: Omit<ReachReport, 'reach' | 'reason'> }, packages: { ipfs?: { reach: string, reason: string } } } }
  return { ...diagnostics.publishing.reach, reach: diagnostics.packages.ipfs?.reach ?? 'unknown', reason: diagnostics.packages.ipfs?.reason ?? 'none' }
}

/** How the node was last started to be reached, read from the announcer's counts at once: the fixture must change what it says before the watch asks again. */
async function startedVia (): Promise<string> {
  return await app.evaluate(() => (globalThis as unknown as { __orivonDevAnnouncer: { stats: { reading: () => { reach: { via: string } } } } }).__orivonDevAnnouncer.stats.reading().reach.via)
}

async function keptFolder (site: AppServer, view: Page): Promise<string> {
  const dag = await buildDag({ 'index.html': '<!doctype html><title>fallback</title>' })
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

/** Announces `cid` and answers the sheet with Publish. */
async function published (site: AppServer, view: Page, cid: string): Promise<StepOutcome> {
  const pending = runCode(site, view, CODE, [{ fn: 'provide', args: [cid] }])
  const panel = await waitQuestion(app)
  expect((await readQuestion(panel)).title).toBe('Publish this site?')
  await answerQuestion(app, 'Publish')
  return (await pending).steps[0] as StepOutcome
}

it('[app:publish-punches-when-no-port-is-mapped] starts the node to listen on its port when it says no hole can be punched, and then tells the person the port to forward by hand, the relay, IPv6 and a pinning service, once the node listens and is still not reached', async () => {
  const opened = await openSite(app, chrome, 'punch-fallback', [{ code: CODE, groups: GROUPS }])
  servers.push(opened.site)
  const { site, view } = opened
  const cid = await keptFolder(site, view)
  node.setReachable(false)
  node.setPunch('checking')

  const announced = await published(site, view, cid)
  expect(announced).toMatchObject({ ok: true, value: { verdict: 'ok' } })
  // The router said it maps none, so the node was started to punch: the report says so, and nothing has fallen back.
  expect(await reachInReport()).toMatchObject({ mapping: 'none', via: 'punch', fellBack: 'none' })

  // The node says no hole can be punched in this router: the browser starts it to listen, and the report says so and says why.
  node.setPunch('symmetric-nat', { relaysKnown: 3, failed: 5 })
  expect(await waitFor(async () => (await startedVia()) === 'port', 60_000)).toBe(true)
  // The node, listening, no longer says anything of punching, and is not reached.
  node.setPunch('off')
  expect(await reachInReport()).toMatchObject({ via: 'port', fellBack: 'symmetric-nat' })

  // Nothing was said until it listened: the notice comes with the steps that need the port it listens on.
  const told = await questionTitled('Visitors cannot open this site now')
  expect(told.message).toBe('Your router gives each computer it talks to a different port, so the hole punched in it for one visitor does not work for the next.')
  expect(told.warning).toBe(true)
  expect(told.buttons).toEqual(['OK'])
  const steps = told.detail.split('\n').filter((line) => /^\d\. /.test(line))
  expect(steps).toHaveLength(5)
  expect(steps[0]).toMatch(/UPnP or NAT-PMP/)
  expect(steps[1]).toMatch(/^2\. Name a relay in Settings under Web3/)
  expect(steps[2]).toMatch(/^3\. Forward TCP port \d{4,5} to this computer, by hand, in your router$/)
  expect(steps[3]).toMatch(/IPv6/)
  expect(steps[4]).toMatch(/pinning service/)
  await answerQuestion(app, 'OK')
  expect(await questionGone(app)).toBe(true)

  // The listening node is read as any: unreachable, for the router's reason.
  expect(await reachInReport()).toMatchObject({ via: 'port', fellBack: 'symmetric-nat', reach: 'unreachable', reason: 'no-port-mapping' })
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:publish-punches-when-no-port-is-mapped] tells the person nothing when, the node listening again, a port forwarded by hand serves, and the page reads direct', async () => {
  const opened = await openSite(app, chrome, 'punch-fallback-served', [{ code: CODE, groups: GROUPS }])
  servers.push(opened.site)
  const { site, view } = opened
  const cid = await keptFolder(site, view)
  node.setReachable(false)
  node.setPunch('no-public-relay', { relaysKnown: 0, failed: 2 })

  const announced = await published(site, view, cid)
  expect(announced).toMatchObject({ ok: true, value: { verdict: 'ok' } })
  expect(await waitFor(async () => (await startedVia()) === 'port', 60_000)).toBe(true)
  // The person had forwarded the port by hand: the node, listening, is reached.
  node.setPunch('off')
  node.setReachable(true)
  expect(await reachInReport()).toMatchObject({ via: 'port', fellBack: 'no-public-relay' })

  expect(await waitFor(async () => (await reachInReport()).reach === 'direct', 60_000)).toBe(true)
  expect(await questionGone(app)).toBe(true)
  const read = (await runCode(site, view, CODE, [{ fn: 'published' }])).steps[0]
  expect(read).toMatchObject({ ok: true, value: { reachable: true, reach: 'direct' } })
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

/** Waits for the question panel to show the sheet titled `title`, which may take the place of another one that is closing. */
async function questionTitled (title: string): Promise<Awaited<ReturnType<typeof readQuestion>>> {
  let said: Awaited<ReturnType<typeof readQuestion>> | undefined
  expect(await waitFor(async () => {
    try {
      said = await readQuestion(await waitQuestion(app, 2_000))
      return said.title === title
    } catch {
      return false
    }
  }, 60_000)).toBe(true)
  return said as Awaited<ReturnType<typeof readQuestion>>
}
