// A computer whose router maps no port starts its IPFS node to punch a hole. When the node says punching cannot work here, the node's page starts it again to
// listen on its port, so a port the person forwards by hand still serves, and the report says the node fell back and why and how it is reached. The stand-in for the node reads the options of a start as the real node's start does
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
import { answerQuestion, noNativeDialogs, readQuestion, stubNativeDialogs, waitQuestion } from '../../../../test/support/question-support.js'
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

/** Waits until the report says the node was started `via` that way: the fixture must change what it says before the page looks again. */
const startedVia = async (via: string): Promise<boolean> => await waitFor(async () => (await reachInReport()).via === via, 60_000)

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

/** Announces `cid` and answers the sheet the gate puts before the call with Allow. */
async function published (site: AppServer, view: Page, cid: string): Promise<StepOutcome> {
  const pending = runCode(site, view, CODE, [{ fn: 'provide', args: [cid] }])
  const panel = await waitQuestion(app)
  expect((await readQuestion(panel)).title).toBe('Allow this?')
  await answerQuestion(app, 'Allow')
  return (await pending).steps[0] as StepOutcome
}

it('[app:publish-punches-when-no-port-is-mapped] starts the node to listen on its port when it says no hole can be punched, and the report says it fell back and why and that the node listening is not reached, for the router\'s reason', async () => {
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
  expect(await startedVia('port')).toBe(true)
  // The node, listening, no longer says anything of punching, and is not reached.
  node.setPunch('off')
  expect(await reachInReport()).toMatchObject({ via: 'port', fellBack: 'symmetric-nat' })

  // The listening node is read as any: unreachable, for the router's reason.
  expect(await reachInReport()).toMatchObject({ via: 'port', fellBack: 'symmetric-nat', reach: 'unreachable', reason: 'no-port-mapping' })
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:publish-punches-when-no-port-is-mapped] reads direct when, the node listening again, a port forwarded by hand serves, and the page reads it direct', async () => {
  const opened = await openSite(app, chrome, 'punch-fallback-served', [{ code: CODE, groups: GROUPS }])
  servers.push(opened.site)
  const { site, view } = opened
  const cid = await keptFolder(site, view)
  node.setReachable(false)
  node.setPunch('no-public-relay', { relaysKnown: 0, failed: 2 })

  const announced = await published(site, view, cid)
  expect(announced).toMatchObject({ ok: true, value: { verdict: 'ok' } })
  expect(await startedVia('port')).toBe(true)
  // The person had forwarded the port by hand: the node, listening, is reached.
  node.setPunch('off')
  node.setReachable(true)
  expect(await reachInReport()).toMatchObject({ via: 'port', fellBack: 'no-public-relay' })

  expect(await waitFor(async () => (await reachInReport()).reach === 'direct', 60_000)).toBe(true)
  const read = (await runCode(site, view, CODE, [{ fn: 'published' }])).steps[0]
  expect(read).toMatchObject({ ok: true, value: { reachable: true, reach: 'direct' } })
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)
