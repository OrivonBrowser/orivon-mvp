// A computer whose router maps no port starts its IPFS node to punch a hole. When the node says punching cannot work here, the node's page starts it again to
// listen on its port, so a port the person forwards by hand still serves; the node's integration states why visitors cannot open what is announced (its
// standing condition, read on its card in Health) once the node says so, and the package's section of the report says the node is not reached and why. The stand-in
// for the node says what a node that punches would say, and the whole decision runs in the real shell.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/ipfs/e2e/e2e-publish-punch-fallback.test.ts
import { afterAll, beforeEach, afterEach, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { carOfDag } from '../../../protocols/ipfs/tests/car.test-helpers.js'
import { buildDag } from '../../../protocols/ipfs/tests/dag.test-helpers.js'
import { createFixtureNetwork, startFixtureGateway } from '../../../../test/apps/ipfs-gateway/gateway.mjs'
import { ipfsGatewayEnv, startNamedGateway } from '../../../../test/support/ipfs-gateway-names.js'
import { assertNoElectronSurvivors } from '../../../../test/support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, questionGone, readQuestion, stubNativeDialogs, waitQuestion } from '../../../../test/support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { bytesOf, openSite, runCode, verifierListening } from '../../../../test/integrations/code-support.js'
import type { AppServer, StepOutcome } from '../../../../test/integrations/code-support.js'
import { TITLE } from '../../../main/standards/confirm-each-call/confirm-sheet.js'
import { reachWords } from '../node/reach-watch.js'
import { publishSectionWhere, readPublishSection, reachConditionWhere } from './ipfs-publish-report-support.js'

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
      // A router that opens no port, and a node whose answer about being reached counts at once.
      ORIVON_TEST_ROUTER_MAPPING: 'none',
      ORIVON_TEST_IPFS_SETTLE_MS: '0',
      // The node's page starts the stand-in as it starts the real node, so its look at being reached runs.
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

/** One call of the page's handle, with nothing in front of the person. */
async function callOnce (site: AppServer, view: Page, fn: string, args: unknown[] = []): Promise<StepOutcome> {
  return (await runCode(site, view, CODE, [{ fn, args }])).steps[0] as StepOutcome
}

/** Announces `cid` and answers the gate's sheet with Allow. */
async function published (site: AppServer, view: Page, cid: string): Promise<StepOutcome> {
  const pending = runCode(site, view, CODE, [{ fn: 'provide', args: [cid] }])
  const panel = await waitQuestion(app)
  expect((await readQuestion(panel)).title).toBe(TITLE)
  await answerQuestion(app, 'Allow')
  return (await pending).steps[0] as StepOutcome
}

it('[app:publish-punches-when-no-port-is-mapped] says nothing while the node punches, then states the router\'s reason once the node says no hole can be punched and it listens on its port, and the report says the node is not reached', async () => {
  const opened = await openSite(app, chrome, 'punch-fallback', [{ code: CODE, groups: GROUPS }])
  servers.push(opened.site)
  const { site, view } = opened
  const cid = await keptFolder(site, view)
  node.setReachable(false)
  node.setPunch('checking')

  const announced = await published(site, view, cid)
  expect(announced).toMatchObject({ ok: true, value: { verdict: 'ok' } })
  // The node is still deciding whether a hole can be punched: the page reads checking, and nothing is stated yet.
  expect(await callOnce(site, view, 'published')).toMatchObject({ ok: true, value: { reachable: false, reach: 'checking' } })
  expect(await publishSectionWhere(app, chrome, (section) => section.reach === 'checking')).toMatchObject({ reach: 'checking' })
  expect((await reachConditionWhere(app, chrome, () => true)) ?? '').not.toContain('Visitors cannot open')

  // The node says no hole can be punched in this router: the page starts it to listen, and the node's card says why nobody can open the site, in the hole's own reason.
  node.setPunch('symmetric-nat', { relaysKnown: 3, failed: 5 })
  const said = await reachConditionWhere(app, chrome, (words) => words?.includes(reachWords('symmetric-nat')) === true)
  expect(said, 'the node\'s card says why visitors cannot open the site').toContain(reachWords('symmetric-nat'))
  expect(await questionGone(app)).toBe(true)

  // The node, listening, no longer says anything of punching, and is not reached: the report reads it as any, unreachable for the router's reason.
  node.setPunch('off')
  expect(await publishSectionWhere(app, chrome, (section) => section.reason === 'no-port-mapping', 25)).toMatchObject({ reach: 'unreachable', reason: 'no-port-mapping' })
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:publish-punches-when-no-port-is-mapped] states nothing when, the node listening again, a port forwarded by hand serves, and the page reads direct', async () => {
  const opened = await openSite(app, chrome, 'punch-fallback-served', [{ code: CODE, groups: GROUPS }])
  servers.push(opened.site)
  const { site, view } = opened
  const cid = await keptFolder(site, view)
  node.setReachable(false)
  node.setPunch('no-public-relay', { relaysKnown: 0, failed: 2 })

  const announced = await published(site, view, cid)
  expect(announced).toMatchObject({ ok: true, value: { verdict: 'ok' } })
  // The person had forwarded the port by hand: the node, listening, is reached.
  node.setPunch('off')
  node.setReachable(true)

  expect(await publishSectionWhere(app, chrome, (section) => section.reach === 'direct', 25)).toMatchObject({ reach: 'direct' })
  expect((await reachConditionWhere(app, chrome, (words) => words?.includes('Visitors cannot open') !== true)) ?? '').not.toContain('Visitors cannot open')
  expect(await questionGone(app)).toBe(true)
  const read = (await runCode(site, view, CODE, [{ fn: 'published' }])).steps[0]
  expect(read).toMatchObject({ ok: true, value: { reachable: true, reach: 'direct' } })
  expect((await readPublishSection(app, chrome)).reach).toBe('direct')
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)
