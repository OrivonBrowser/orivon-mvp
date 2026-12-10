// A Delete of a site that published, while the node cannot say (its keys are locked): the Delete finishes, and the node's page writes the ended id down in its own storage. The browser then quits, and at its next start,
// with the node able to answer, the page lets go of what is kept under the id: the keys the node made for the site are deleted though no page of any site is opened and nothing asks again.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/ipfs/e2e/e2e-delete-finishes-after-restart.test.ts
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { carOfDag } from '../../../protocols/ipfs/tests/car.test-helpers.js'
import { buildDag } from '../../../protocols/ipfs/tests/dag.test-helpers.js'
import { createFixtureNetwork } from '../../../../test/apps/ipfs-gateway/gateway.mjs'
import { ipfsGatewayEnv, startNamedGateway } from '../../../../test/support/ipfs-gateway-names.js'
import { runCommand } from '../../../../test/support/auth-support.js'
import { assertNoElectronSurvivors, closeElectron, profileDirOf } from '../../../../test/support/launch-electron.mjs'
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
let node: Awaited<ReturnType<typeof startNamedGateway>>
let publicGateway: Awaited<ReturnType<typeof startNamedGateway>>
const servers: AppServer[] = []

const envFor = (): Record<string, string> => ({
  ORIVON_TEST_ETH_FIXTURES: JSON.stringify({}),
  ...ipfsGatewayEnv(publicGateway),
  ORIVON_TEST_DOH: `${publicGateway.url}/dns-query`,
  ORIVON_TEST_IPFS_NODE: node.url,
  ORIVON_TEST_IPFS_NODE_RETRY_WAIT_MS: '500'
})

beforeAll(async () => {
  node = await startNamedGateway({}, { features: 'add,pin,car,provide,ipns,sealed-keys', network: createFixtureNetwork() })
  publicGateway = await startNamedGateway({})
  const launched = await launchShell({
    seedProfile: async (dir) => { await writeFile(join(dir, 'settings.json'), JSON.stringify({ version: 1, values: { 'web3.ipfsPublishRelay': RELAY } })) },
    env: envFor()
  })
  app = launched.app
  chrome = launched.chrome
  await stubNativeDialogs(app)
  expect(await verifierListening(app)).toBe(true)
}, 120_000)

afterAll(async () => {
  await app.close().catch(() => {})
  await Promise.all(servers.map(async (server) => { await server.close() }))
  await Promise.all([node.close(), publicGateway.close()])
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const keyCount = (): number => node.keyScopes().reduce((total: number, scope: string) => total + node.keyLabelsOf(scope).length, 0)

async function callOnce (site: AppServer, view: Page, fn: string, args: unknown[] = []): Promise<StepOutcome> {
  return (await runCode(site, view, CODE, [{ fn, args }])).steps[0] as StepOutcome
}

/** A site that keeps a folder, announces it, makes a key and names the folder with it, and is a row in Settings under `name` with its tab closed. */
async function publishedSite (id: string, name: string): Promise<void> {
  const { site, view } = await openSite(app, chrome, id, [{ code: CODE, groups: GROUPS }])
  servers.push(site)
  const dag = await buildDag({ 'index.html': `<!doctype html><title>${name}</title><body>${name}</body>` })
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
  expect(await callOnce(site, view, 'keyCreate', ['my-site'])).toMatchObject({ ok: true, value: { label: 'my-site' } })
  expect(await allowed('namePublish', ['my-site', cid])).toMatchObject({ ok: true, value: { verdict: 'ok' } })
  const siteTab = await activeTabId(chrome)
  await runCommand(chrome, 'tab.new')
  await closeSiteTab(app, chrome, siteTab, site.origin)
  await devGrant(app, grantRequest(site.origin, manifestOf(`app.orivon.publish.${id}`, name)))
}

it('lets go of the keys of a site deleted while the node could not say, at the next start of the browser, with no page opened', async () => {
  await publishedSite('delete-restart', 'Orchard site')
  const before = keyCount()
  expect(before).toBeGreaterThan(0)
  const settings = await openSettings(app, chrome, '/apps')
  node.setKeysLocked(true)
  const row = await openWeb3site(settings, 'Orchard site')
  await row.locator('.w3s-actions').waitFor()
  const remove = deleteButton(row)
  await remove.click()
  await row.locator('.w3s-actions .btn.danger.armed').waitFor()
  await remove.click()
  expect(await waitFor(async () => await settings.locator('li.w3s-site', { hasText: 'Orchard site' }).count() === 0, 60_000)).toBe(true)
  // The node cannot say: the keys stay, and the ended id waits in the page's storage.
  expect(keyCount()).toBe(before)

  const profile = profileDirOf(app)
  if (profile === undefined) throw new Error('the launcher did not report a profile directory')
  await closeElectron(app, { keepProfile: true })
  node.setKeysLocked(false)
  const launched = await launchShell({ reuseProfile: profile, env: envFor() })
  app = launched.app
  chrome = launched.chrome
  await stubNativeDialogs(app)
  expect(await waitFor(async () => keyCount() === 0, 120_000), 'the node holds none of the site\'s keys after the browser started again').toBe(true)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)
