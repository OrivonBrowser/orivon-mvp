// The check before publishing, from a real page in the real shell against a fixture that stands in for the IPFS node Orivon runs: a page
// keeps a folder in its own space (IPFS_0_2), the gate reads those exact files back, and when a file holds a secret and a photo carries the
// place it was taken the person is shown a sheet that names both. Publish anyway passes that content id and no other, Exclude names the files
// to leave out, a clean folder passes with no sheet, and a caller that does not keep the content id is never scanned. The sheet is the browser's
// own panel; the scan's counts reach the report and its log lines carry no path, content id or match.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/ipfs/e2e/e2e-publish-scan.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { jpegOf, tiffOf, FAKE_SECRETS } from '../../../main/publish-scan/tests/fixtures.test-helpers.js'
import type { PublishVerdict } from '../../../main/publish-scan/gate.js'
import type { PublishScanReading } from '../../../main/diagnostics/diagnostics-facts.js'
import { carOfDag } from '../../../protocols/ipfs/tests/car.test-helpers.js'
import { buildDag, buildTwinLinkDag } from '../../../protocols/ipfs/tests/dag.test-helpers.js'
import type { Dag } from '../../../protocols/ipfs/tests/dag.test-helpers.js'
import { startFixtureGateway } from '../../../../test/apps/ipfs-gateway/gateway.mjs'
import { ipfsGatewayEnv, startNamedGateway } from '../../../../test/support/ipfs-gateway-names.js'
import { assertNoElectronSurvivors } from '../../../../test/support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, questionGone, readQuestion, stubNativeDialogs, waitQuestion } from '../../../../test/support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { bytesOf, openSite, runCode, verifierListening } from '../../../../test/integrations/code-support.js'
import type { AppServer } from '../../../../test/integrations/code-support.js'

const CODE = 'IPFS_0_2'
const CHUNK = 60_000
const GPS_PHOTO = jpegOf({ exif: tiffOf({ gps: [0x0001, 0x0002, 0x0003, 0x0004] }) })
const PAGE = '<!doctype html><title>a site</title><script src="https://cdn.example.org/lib.js"></script><body>a site</body>'
const SECRET_CONFIG = `export const token = "${FAKE_SECRETS['github'] ?? ''}"\n`

const DIRTY = { 'index.html': PAGE, 'app/config.js': SECRET_CONFIG, 'photos/team.jpg': GPS_PHOTO }
const DIRTY_AGAIN = { ...DIRTY, 'about.html': '<!doctype html><title>about</title>' }
const CLEAN = { 'index.html': '<!doctype html><title>clean</title><body>nothing to hide</body>', 'style.css': 'body { color: #123 }' }

let app: ElectronApplication
let chrome: Page
let node: Awaited<ReturnType<typeof startFixtureGateway>>
let publicGateway: Awaited<ReturnType<typeof startFixtureGateway>>
const servers: AppServer[] = []

beforeAll(async () => {
  node = await startNamedGateway({}, { features: 'add,pin,car' })
  publicGateway = await startNamedGateway({})
  const launched = await launchShell({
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
  await node.close()
  await publicGateway.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** A site that keeps `files` in its own space as a folder, and the content id it was answered. */
async function keeps (site: AppServer, view: Page, files: Record<string, string | Uint8Array>): Promise<string> {
  return await keepsDag(site, view, await buildDag(files))
}

/** A site that keeps the folder `dag` holds in its own space, and the content id it was answered. */
async function keepsDag (site: AppServer, view: Page, dag: Dag): Promise<string> {
  const car = carOfDag(dag)
  const chunks: Uint8Array[] = []
  for (let at = 0; at < car.length; at += CHUNK) chunks.push(car.subarray(at, at + CHUNK))
  const id = `folder-${dag.root.toString().slice(-8)}`
  const run = await runCode(site, view, CODE, [
    { fn: 'importBegin', args: [id, car.length] },
    ...chunks.map((chunk) => ({ fn: 'importChunk', args: [id, bytesOf(chunk)] })),
    { fn: 'importEnd', args: [id] }
  ], { groups: ['read', 'store'] })
  expect(run.steps.at(-1)).toMatchObject({ ok: true, value: { cid: dag.root.toString() } })
  return dag.root.toString()
}

/** The gate's check for `caller`, as the announce will call it; it settles when the person has answered. */
async function check (caller: string, cid: string): Promise<PublishVerdict> {
  return await app.evaluate(async (_electron, asked) => {
    const gate = (globalThis as unknown as { __orivonDevPublishGate?: { checkBeforePublish: (caller: string, cid: string) => Promise<unknown> } }).__orivonDevPublishGate
    if (gate === undefined) throw new Error('the e2e build has the publish gate hook')
    return await gate.checkBeforePublish(asked.caller, asked.cid)
  }, { caller, cid }) as PublishVerdict
}

async function reading (): Promise<PublishScanReading> {
  return await app.evaluate(() => (globalThis as unknown as { __orivonDevPublishGate: { stats: { reading: () => unknown } } }).__orivonDevPublishGate.stats.reading()) as PublishScanReading
}

/** Asks the gate and answers the sheet it raises with the button labelled `label`, returning what the sheet said and the verdict. */
async function checkAnswering (caller: string, cid: string, label: string): Promise<{ said: Awaited<ReturnType<typeof readQuestion>>, verdict: PublishVerdict }> {
  const pending = check(caller, cid)
  const panel = await waitQuestion(app)
  const said = await readQuestion(panel)
  await answerQuestion(app, label)
  return { said, verdict: await pending }
}

it('[app:publish-scan-before-announce] reads the exact files a page kept, asks the person before anything with a secret or a photo position is published, remembers the answer for that content id and that caller only, and passes a clean folder with no question', async () => {
  const opened = await openSite(app, chrome, 'publish-scan', [{ code: CODE, groups: ['read', 'store'] }])
  servers.push(opened.site)
  const { site } = opened
  const caller = site.origin
  const dirty = await keeps(site, opened.view, DIRTY)

  // The sheet names the secret and the photo's position, by file and line, and never the secret itself.
  const first = await checkAnswering(caller, dirty, 'Publish anyway')
  expect(first.said.title).toBe('Check before publishing')
  expect(first.said.warning).toBe(true)
  // The panel draws the way out first, then the answers in the order they were offered, the safe one the main button.
  expect(first.said.buttons).toEqual(['Ask the agent', 'Exclude these files', 'Publish anyway'])
  expect(first.said.message).toContain('found 2 things')
  expect(first.said.detail).toContain('Secrets (1)\n  app/config.js (line 1): looks like a GitHub token')
  expect(first.said.detail).toContain('Where a photo was taken (1)\n  photos/team.jpg:')
  expect(first.said.detail).toContain('Not blocking: other servers a visitor would reach\n  https://cdn.example.org (in index.html)')
  expect(first.said.detail).not.toContain(FAKE_SECRETS['github'] ?? '?')
  expect(first.verdict).toMatchObject({ ok: true, via: 'answered' })
  expect(await waitQuestionGone()).toBe(true)

  // The same bytes are not asked about twice.
  expect(await check(caller, dirty)).toEqual(first.verdict)
  expect(await questionGone(app)).toBe(true)

  // Other bytes are: one more file is another content id, and Exclude says which files to leave out.
  const changed = await keeps(site, opened.view, DIRTY_AGAIN)
  expect(changed).not.toBe(dirty)
  const excluded = await checkAnswering(caller, changed, 'Exclude these files')
  expect(excluded.said.message).toContain('found 2 things')
  expect(excluded.verdict).toMatchObject({ ok: false, answer: 'exclude', exclude: ['app/config.js', 'photos/team.jpg'] })

  // A folder with nothing in it that blocks passes at once and raises no sheet.
  const clean = await keeps(site, opened.view, CLEAN)
  const passed = await check(caller, clean)
  expect(passed).toMatchObject({ ok: true, via: 'clean', warnings: [] })
  expect(await questionGone(app)).toBe(true)

  // A caller that does not keep the content id is not scanned for it, and nothing is read on its behalf.
  const other = await openSite(app, chrome, 'publish-scan-other', [{ code: CODE, groups: ['read', 'store'] }])
  servers.push(other.site)
  expect(await check(other.site.origin, dirty)).toEqual({ ok: false, answer: 'unscanned', reason: 'not-kept' })
  expect(await questionGone(app)).toBe(true)

  // Counts and fixed words only: what the report would say of these scans.
  expect(await reading()).toEqual({
    scans: 3,
    files: 3 + 4 + 2,
    bytes: expect.any(Number),
    clean: 1,
    blocked: 2,
    incomplete: 0,
    notScanned: { invalid: 0, 'not-kept': 1, unavailable: 0, cancelled: 0 },
    findings: { secret: 2, location: 2, 'image-metadata': 0, 'source-map': 0, 'other-server': 2, limit: 0, unreadable: 0 },
    answers: { publish: 1, exclude: 1, 'ask-agent': 0, dismissed: 0, remembered: 1 }
  })
  expect(JSON.stringify(await reading())).not.toMatch(/config\.js|team\.jpg|bafy|bafk/)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:publish-scan-before-announce] tells the caller what was found on Ask the agent and publishes nothing, and treats a sheet closed without an answer as no answer', async () => {
  const opened = await openSite(app, chrome, 'publish-scan-agent', [{ code: CODE, groups: ['read', 'store'] }])
  servers.push(opened.site)
  const cid = await keeps(opened.site, opened.view, { 'index.html': PAGE, 'notes.txt': `${FAKE_SECRETS['npm'] ?? ''}\n` })

  const asked = await checkAnswering(opened.site.origin, cid, 'Ask the agent')
  expect(asked.verdict).toMatchObject({ ok: false, answer: 'ask-agent' })
  const found = (asked.verdict as Extract<PublishVerdict, { answer: 'ask-agent' }>).findings
  expect(found.filter((finding) => finding.kind === 'secret')).toEqual([expect.objectContaining({ path: 'notes.txt', reason: 'looks like an npm token' })])
  expect(JSON.stringify(found)).not.toContain(FAKE_SECRETS['npm'] ?? '?')

  // The answer was kept for that content id, so a second check of it raises no sheet and gives the same verdict.
  expect(await check(opened.site.origin, cid)).toEqual(asked.verdict)
  expect(await questionGone(app)).toBe(true)

  // A sheet left by its way out (Escape) is no answer: nothing is remembered, so the next check of that content id asks again.
  const other = await keeps(opened.site, opened.view, { 'index.html': PAGE, 'chat.txt': `${FAKE_SECRETS['slack'] ?? ''}\n` })
  const dismissed = check(opened.site.origin, other)
  const panel = await waitQuestion(app)
  await panel.keyboard.press('Escape').catch(() => {})
  expect(await dismissed).toMatchObject({ ok: false, answer: 'dismissed' })
  expect((await reading()).answers.dismissed).toBe(1)
  const again = check(opened.site.origin, other)
  await waitQuestion(app)
  await answerQuestion(app, 'Ask the agent')
  expect(await again).toMatchObject({ ok: false, answer: 'ask-agent' })
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:publish-scan-before-announce] stops at a folder that lists one file name twice, since only one of the two could be read, and publishes neither until the person answers', async () => {
  const opened = await openSite(app, chrome, 'publish-scan-twin', [{ code: CODE, groups: ['read', 'store'] }])
  servers.push(opened.site)
  const twin = await keepsDag(opened.site, opened.view, await buildTwinLinkDag('config.js', 'export const harmless = 1\n', SECRET_CONFIG))

  const asked = await checkAnswering(opened.site.origin, twin, 'Ask the agent')
  expect(asked.said.message).toContain('found 1 thing')
  expect(asked.said.detail).toContain('Not checked (could not be read) (1)\n  config.js: this folder names two entries alike, so only one of them can be checked')
  expect(asked.said.detail).not.toContain(FAKE_SECRETS['github'] ?? '?')
  expect(asked.verdict).toMatchObject({ ok: false, answer: 'ask-agent' })
  const found = (asked.verdict as Extract<PublishVerdict, { answer: 'ask-agent' }>).findings
  expect(found).toEqual([expect.objectContaining({ kind: 'unreadable', severity: 'block', path: 'config.js' })])
  expect((await reading()).findings.unreadable).toBeGreaterThanOrEqual(1)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

async function waitQuestionGone (): Promise<boolean> {
  for (let tries = 0; tries < 100; tries += 1) {
    if (await questionGone(app)) return true
    await new Promise((resolve) => { setTimeout(resolve, 50) })
  }
  return false
}
