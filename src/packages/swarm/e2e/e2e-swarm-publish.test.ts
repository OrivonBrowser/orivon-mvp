// Publishing a site to Swarm from a real page in the real shell against a stand-in for the Swarm node that records every request, and keeping a feed that points at a reference. A page
// granted `publish` of SWARM_0_4 hands the Swarm node's page a folder as one archive in pieces and asks it to upload: the browser's gate asks the person first, the package's own check
// of the files refuses a folder with a secret in it (the page is told which files to leave out), and only then are the files sent, under a batch of the node's, as a collection that holds
// exactly the folder's files. Nothing reaches the node before the person says yes, on a Not now, for a folder with a secret in it, for an archive another site began, or with no storage to
// publish onto. An upload that outlasts the call is rejoined by `uploadStatus`. A feed is made and updated through SWARM_0_2 with a key the Swarm node's page keeps sealed under the id of the site, the browser's
// gate asks the person before each update, and the chunk the node is handed verifies as the reader checks it.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/swarm/e2e/e2e-swarm-publish.test.ts
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { FAKE_SECRETS } from '../../../main/publish-scan/tests/fixtures.test-helpers.js'
import { MAX_FEED_WRITES_PER_DAY, MAX_FEEDS_PER_CALLER } from '../publisher/feed-limits.js'
import { runCommand } from '../../../../test/support/auth-support.js'
import { assertNoElectronSurvivors, closeElectron } from '../../../../test/support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, questionGone, readQuestion, stubNativeDialogs, waitQuestion } from '../../../../test/support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../../../../test/support/qa-helpers.js'
import { activeTabInfo, waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { skewFixtureNodeClock } from '../../../../test/support/swarm-fixture.js'
import { openSwarmPage } from './swarm-node-page.test-helpers.js'
import { callGated, feedStorageOf, shortened, updateAtOn } from './swarm-feed.test-helpers.js'
import type { FeedStorage } from './swarm-feed.test-helpers.js'
import { grantCode, openSite, runCode, useAnswersOnce, verifierListening } from '../../../../test/integrations/code-support.js'
import type { AppServer, StepOutcome } from '../../../../test/integrations/code-support.js'
import { registerBareSite } from '../../../../test/integrations/use-support.js'
import { BATCH, closeKeeping, filesOfTar, GRANTS_NEW as GRANTS, ROOMY, stageArchive, stageFolder, startPageWorld } from '../../../../test/integrations/swarm-publish-support.js'
import type { PublishNode, World } from '../../../../test/integrations/swarm-publish-support.js'

/** How many feed writes go at once, and the pause after each batch, so the page is never asked for more than its calls to the browser may be. */
const WRITES_PER_BATCH = 8
const BATCH_PAUSE_MS = 2_000
const FEEDS = 'SWARM_0_2'
const UPLOADS = 'SWARM_0_4'
const GOOD = { 'index.html': '<!doctype html><title>garden</title><body>tomatoes in May</body>', 'style.css': 'body { color: #123 }' }
const SECRET = { 'index.html': '<!doctype html><title>garden</title>', 'app/config.js': `export const token = "${FAKE_SECRETS['github'] ?? ''}"\n` }
const REFERENCE = /^[0-9a-f]{64}$/
const OTHER_REFERENCE = 'cd'.repeat(32)

let app: ElectronApplication
let chrome: Page
let world: World
let node: PublishNode
const servers: AppServer[] = []

beforeAll(async () => {
  world = await startPageWorld()
  node = world.node
  const launched = await launchShell({ env: world.env })
  app = launched.app
  chrome = launched.chrome
  await stubNativeDialogs(app)
  expect(await verifierListening(app)).toBe(true)
}, 120_000)

afterAll(async () => {
  await app.close().catch(() => {})
  await Promise.all(servers.map(async (server) => { await server.close() }))
  await world.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

async function feedStorage (target: ElectronApplication = app): Promise<FeedStorage> {
  return await feedStorageOf(target, node)
}

/** What the bug report the person would send says, as text, read from the page that shows it. */
async function reportText (): Promise<string> {
  const open = (): Page[] => app.windows().filter((window) => window.url().startsWith('orivon://report') && !window.isClosed())
  await runCommand(chrome, 'report.open')
  expect(await waitFor(() => open().length > 0)).toBe(true)
  const page = open()[0] as Page
  const tab = (await activeTabInfo(chrome)).activeId as string
  await page.waitForSelector('#report-preview', { state: 'attached' })
  let text = ''
  expect(await waitFor(async () => { text = await page.locator('#report-preview').textContent() ?? ''; return text.includes('"diagnostics"') }), text.slice(0, 300)).toBe(true)
  await chrome.evaluate((id) => { (window as unknown as { orivonShell: { closeTab: (id: string) => void } }).orivonShell.closeTab(id) }, tab)
  expect(await waitFor(() => open().length === 0)).toBe(true)
  return text
}

/** One call of a page's handle (`code`'s), with nothing in front of the person; a refusal's words come back too. */
async function callOnce (site: AppServer, view: Page, fn: string, args: unknown[] = [], code = FEEDS, words = code === UPLOADS): Promise<StepOutcome> {
  return (await runCode(site, view, code, [{ fn, args }], { words })).steps[0] as StepOutcome
}

/** Calls `fn` and answers the sheet it raises with the button labelled `label`; returns what the sheet said and what the page was told. */
async function callAnswering (site: AppServer, view: Page, fn: string, args: unknown[], label: string, code = FEEDS, shell: ElectronApplication = app): Promise<{ said: Awaited<ReturnType<typeof readQuestion>>, outcome: StepOutcome }> {
  const pending = callOnce(site, view, fn, args, code)
  const panel = await waitQuestion(shell)
  const said = await readQuestion(panel)
  await answerQuestion(shell, label)
  return { said, outcome: await pending }
}

/** Calls `fn` and answers the gate's sheet with `label` if it draws one: a call the page then refuses was asked about first, or its yes was remembered. */
async function callThroughGate (site: AppServer, view: Page, fn: string, args: unknown[], label: string, code = FEEDS, shell: ElectronApplication = app): Promise<{ outcome: StepOutcome, asked: boolean }> {
  return await callGated(shell, site, view, code, fn, args, label)
}

/** An upload of the staged folder `id`, with the person's yes given on the gate's sheet. */
async function uploadAllowed (site: AppServer, view: Page, id: string): Promise<StepOutcome> {
  return (await callAnswering(site, view, 'upload', [id], 'Allow', UPLOADS)).outcome
}

/** A feed made on `code`'s handle with the person's yes given on the gate's sheet, which asks at every creation, on every Swarm code, and keeps no yes for the next. */
async function createAllowed (site: AppServer, view: Page, label: string, code = FEEDS, shell: ElectronApplication = app, words = false): Promise<StepOutcome> {
  const pending = callOnce(site, view, 'feedCreate', [label], code, words)
  await answerQuestion(shell, 'Allow')
  return await pending
}

async function newSite (id: string): Promise<{ site: AppServer, view: Page }> {
  const opened = await openSite(app, chrome, id, GRANTS)
  servers.push(opened.site)
  expect(await useAnswersOnce(opened.site, opened.view, UPLOADS, ['publish'])).toBe(true)
  return opened
}

const refusedWords = (outcome: StepOutcome): string => outcome.ok ? '' : outcome.message ?? ''

it('[app:swarm-code-publish-after-the-persons-yes] uploads a folder the page staged only after the person\'s yes at the gate and the package\'s own check, as a collection of exactly its files under the node\'s batch, and nothing before, on Not now, with a secret in it, or for an archive another site began', async () => {
  const { site, view } = await newSite('swarm-upload')
  const staged = await stageFolder(site, view, GOOD)
  expect(node.posts('/bzz'), 'staging in pieces sends the node nothing').toHaveLength(0)

  // The gate asks in words of the standard before the Swarm package's page is asked to upload; the node has heard nothing.
  const asking = callOnce(site, view, 'upload', [staged.id], UPLOADS)
  const said = await readQuestion(await waitQuestion(app))
  expect(said.title).toBe('Allow this?')
  expect(said.warning).toBe(true)
  expect(said.buttons).toEqual(['Not now', 'Allow'])
  expect(`${said.message} ${said.detail}`).toMatch(/Publish files to Swarm[\s\S]*cannot be taken back/)
  expect(said.facts[0]).toBe('Standard: Swarm')
  expect(JSON.stringify(said)).not.toContain(staged.id)
  expect(node.posts('/bzz')).toHaveLength(0)
  await answerQuestion(app, 'Allow')

  const first = await asking
  expect(first).toMatchObject({ ok: true, value: { verdict: 'ok', reference: expect.stringMatching(REFERENCE), files: 2, bytes: Object.values(GOOD).join('').length } })
  const sent = node.posts('/bzz')
  expect(sent).toHaveLength(1)
  expect(sent[0]?.headers['swarm-postage-batch-id']).toBe(BATCH)
  expect(sent[0]?.headers['swarm-collection']).toBe('true')
  expect(sent[0]?.headers['swarm-index-document']).toBe('index.html')
  expect(sent[0]?.headers['swarm-error-document']).toBeUndefined()
  expect(filesOfTar(sent[0]?.body ?? new Uint8Array())).toEqual(GOOD)

  // The status of the upload gives the same answer, asks nothing and sends nothing more.
  expect(await callOnce(site, view, 'uploadStatus', [staged.id], UPLOADS)).toEqual(first)
  expect(await questionGone(app)).toBe(true)
  expect(node.posts('/bzz')).toHaveLength(1)

  // A Not now sends nothing.
  const second = await stageFolder(site, view, { 'index.html': '<!doctype html><title>second</title>' })
  const declined = await callAnswering(site, view, 'upload', [second.id], 'Not now', UPLOADS)
  expect(declined.outcome).toEqual({ ok: true, value: { verdict: 'declined' } })
  expect(node.posts('/bzz')).toHaveLength(1)

  // A folder with a secret in it is checked by the package after the yes: the page is told which files to leave out, no second sheet is drawn, and nothing is sent.
  const dirty = await stageFolder(site, view, SECRET)
  expect(await uploadAllowed(site, view, dirty.id)).toEqual({ ok: true, value: { verdict: 'exclude', paths: ['app/config.js'] } })
  expect(await questionGone(app)).toBe(true)
  expect(node.posts('/bzz')).toHaveLength(1)

  // An archive another site began is as unknown as one never begun, and what is no archive is refused in words: nothing is sent for either.
  const other = await newSite('swarm-upload-other')
  expect(await uploadAllowed(other.site, other.view, staged.id)).toEqual({ ok: false, code: 'invalid', message: expect.any(String) })
  expect(await callOnce(other.site, other.view, 'uploadStatus', [staged.id], UPLOADS)).toMatchObject({ ok: false, code: 'invalid' })
  expect(await uploadAllowed(site, await visit(app, chrome, `${site.origin}/`), 'never-begun')).toMatchObject({ ok: false, code: 'invalid' })
  await stageArchive(site, view, 'junk', new Uint8Array(1024).fill(120))
  const junk = await uploadAllowed(site, view, 'junk')
  // The page refuses it before anything is sent and says so (`unsent`), so the site reads `unavailable`, as it does for a read, with the page's own words.
  expect(junk).toMatchObject({ ok: false, code: 'unavailable' })
  expect(refusedWords(junk)).toMatch(/archive/)
  expect(node.posts('/bzz')).toHaveLength(1)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:swarm-code-publish-needs-storage] answers an upload with the page\'s words that say what to do and sends nothing when the node holds no storage, answers a feed\'s maker `unavailable` with words of one line, and lists the batches without their ids', async () => {
  const { site, view } = await newSite('swarm-no-batch')
  const staged = await stageFolder(site, view, { 'index.html': '<!doctype html><title>no batch</title>' })
  const before = node.posts('/bzz').length

  // The page is told how much room there is and for how long, and never which batch holds it.
  const listed = await callOnce(site, view, 'batches', [], UPLOADS)
  expect(listed).toMatchObject({ ok: true, value: [{ state: 'usable', holds: expect.any(Number), used: 0, secondsLeft: ROOMY.batchTTL }] })
  expect(JSON.stringify(listed)).not.toContain(BATCH)

  node.batches = []
  try {
    expect(await callOnce(site, view, 'batches', [], UPLOADS)).toEqual({ ok: true, value: [] })
    const none = await uploadAllowed(site, view, staged.id)
    expect(none).toMatchObject({ ok: false, code: 'unavailable' })
    expect(refusedWords(none)).toMatch(/No storage to publish on: open the Swarm package, use a node of your own/)
    expect(await questionGone(app)).toBe(true)
    // A feed's maker is told too, in the words of the node's storage, once the person has said yes at the gate, and nothing is made or sent: the browser draws no notice of its own for the refusal. The page knows it sent
    // nothing, so the answer is `unavailable`, never `timeout`, and its words are one line of at most 80 characters that begin with what the person has to do.
    const made = await createAllowed(site, view, 'no-storage', FEEDS, app, true)
    expect(made).toMatchObject({ ok: false, code: 'unavailable' })
    expect(refusedWords(made)).toMatch(/Choose a node of your own in the Swarm package: this one has no storage\.$/)
    expect(await questionGone(app)).toBe(true)
    expect(node.posts('/bzz')).toHaveLength(before)
    expect(node.posts('/feeds')).toHaveLength(0)
  } finally {
    node.batches = [{ ...ROOMY }]
  }
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:swarm-code-upload-outlives-the-call] keeps an upload going while the node has not answered, shows it in the Swarm package as sending and then as waiting, and gives the same reference to the call that rejoins it by its id; a refusal by the node is told in words and a folder staged again starts afresh', async () => {
  const { site, view } = await newSite('swarm-long')
  const settled = node.posts('/bzz').length

  // The node refuses the batch: the page is told in words that name no reference, and the same id is not sent again.
  const refused = await stageFolder(site, view, GOOD)
  node.uploadStatus = 402
  const refusal = await uploadAllowed(site, view, refused.id)
  node.uploadStatus = 201
  expect(refusal).toMatchObject({ ok: false, code: 'timeout' })
  expect(refusedWords(refusal)).toMatch(/node refused the files/)
  expect(refusedWords(refusal)).not.toMatch(REFERENCE)

  // The node holds its answer: the upload is under way, and the package says so without an id or a reference.
  const long = await stageFolder(site, view, GOOD)
  const release = node.hold()
  const pending = callAnswering(site, view, 'upload', [long.id], 'Allow', UPLOADS)
  expect(await waitFor(() => node.posts('/bzz').length === settled + 2, 15_000)).toBe(true)
  const settings = await openSwarmPage(app, chrome)
  await settings.waitForSelector('#storage-uploads li')
  await settings.waitForFunction(() => /Uploading/.test(document.querySelector('#storage-uploads li')?.textContent ?? ''))
  expect(await callOnce(site, view, 'uploadStatus', [long.id], UPLOADS)).toEqual({ ok: true, value: { verdict: 'uploading', state: 'sending' } })

  // Long past the time a folder of this size should take, with the node silent, the upload is waiting for credit and has not failed.
  await skewFixtureNodeClock(app, 10 * 60_000)
  await settings.waitForFunction(() => /Waiting/.test(document.querySelector('#storage-uploads li')?.textContent ?? ''))
  expect(await callOnce(site, view, 'uploadStatus', [long.id], UPLOADS)).toEqual({ ok: true, value: { verdict: 'uploading', state: 'paused' } })
  release()
  const done = (await pending).outcome
  expect(done).toMatchObject({ ok: true, value: { verdict: 'ok', reference: expect.stringMatching(REFERENCE), files: 2 } })
  expect(await callOnce(site, view, 'uploadStatus', [long.id], UPLOADS)).toEqual(done)
  await settings.waitForFunction(() => /Published/.test(document.querySelector('#storage-uploads li')?.textContent ?? ''))
  const text = (await settings.locator('#storage-uploads').textContent()) ?? ''
  expect(text).not.toContain(long.id)
  expect(text).not.toContain((done as { value: { reference: string } }).value.reference)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

const updateAt = async (owner: string, topic: string, index: bigint): Promise<{ reference: string } | undefined> => await updateAtOn(node, owner, topic, index)

type Made = { owner: string, topic: string, manifest: string, sealed: boolean }

it('[app:swarm-code-feed-signed-by-the-browser] makes a feed with a key the Swarm node\'s page keeps sealed under the site\'s id and signs each update there, so the chunk the node is handed verifies for the owner, for that site and label alone', async () => {
  const start = await feedStorage()
  const { site, view } = await newSite('swarm-feed')
  const made = await createAllowed(site, view, 'my-site')
  expect(made).toMatchObject({ ok: true, value: { owner: expect.stringMatching(/^[0-9a-f]{40}$/), topic: expect.stringMatching(REFERENCE), manifest: expect.stringMatching(REFERENCE), sealed: true } })
  const feed = (made as { value: Made }).value
  const manifests = node.posts('/feeds')
  expect(manifests).toHaveLength(1)
  expect(manifests[0]?.path).toBe(`/feeds/${feed.owner}/${feed.topic}`)
  expect(manifests[0]?.query.get('type')).toBe('sequence')
  expect(manifests[0]?.headers['swarm-postage-batch-id']).toBe(BATCH)

  // Making it again is asked about again, and the same feed is the answer, with nothing sent. A label that is no label is refused, after the question.
  expect(await createAllowed(site, view, 'my-site')).toEqual({ ok: true, value: feed })
  expect(node.posts('/feeds')).toHaveLength(1)
  expect(await createAllowed(site, view, 'a label with spaces')).toEqual({ ok: false, code: 'invalid' })

  // Updates go to the next index each time, and each chunk is signed by the feed's key, at the address a reader looks for it.
  // Each reference is asked about first, at the browser's gate (the spec of the feed's gate holds what the sheet says).
  expect((await callAnswering(site, view, 'feedUpdate', ['my-site', OTHER_REFERENCE], 'Allow')).outcome).toEqual({ ok: true, value: { owner: feed.owner, index: 0 } })
  expect((await callAnswering(site, view, 'feedUpdate', ['my-site', 'ab'.repeat(32)], 'Allow')).outcome).toEqual({ ok: true, value: { owner: feed.owner, index: 1 } })
  expect(await updateAt(feed.owner, feed.topic, 0n)).toEqual({ reference: OTHER_REFERENCE })
  expect(await updateAt(feed.owner, feed.topic, 1n)).toEqual({ reference: 'ab'.repeat(32) })
  expect(await updateAt(feed.owner, feed.topic, 2n)).toBeUndefined()
  const socs = node.posts('/soc')
  expect(socs).toHaveLength(2)
  expect(socs.every((each) => each.headers['swarm-postage-batch-id'] === BATCH && each.path.startsWith(`/soc/${feed.owner}/`))).toBe(true)

  // The key is the page's: it was made and is kept there, sealed in the page's storage as one feed more and one count of writes more, and the node was never handed it.
  const kept = await feedStorage()
  expect(kept.feeds - start.feeds).toBe(1)
  expect(kept.counts - start.counts).toBe(1)
  expect(kept.unsealed).toBe(0)
  expect(kept.sentToNode).toBe(0)

  // The key and the label are the site's own: another site has no feed of that label, and a label never made has none either; each refusal comes after the gate, which asked about the reference or remembered the yes.
  const other = await newSite('swarm-feed-other')
  expect((await callThroughGate(other.site, other.view, 'feedUpdate', ['my-site', OTHER_REFERENCE], 'Allow')).outcome).toEqual({ ok: false, code: 'invalid' })
  const again = await visit(app, chrome, `${site.origin}/`)
  expect((await callThroughGate(site, again, 'feedUpdate', ['never-made', OTHER_REFERENCE], 'Allow')).outcome).toEqual({ ok: false, code: 'invalid' })
  expect((await callThroughGate(site, again, 'feedUpdate', ['my-site', 'not a reference'], 'Allow')).outcome).toEqual({ ok: false, code: 'invalid' })
  expect(node.posts('/soc')).toHaveLength(2)
  expect((await feedStorage()).feeds - start.feeds).toBe(1)

  // The report names no feed: neither its owner, its topic nor a reference it was pointed at.
  const report = await reportText()
  for (const named of [feed.owner, feed.topic, feed.manifest, OTHER_REFERENCE, 'ab'.repeat(32)]) expect(report).not.toContain(named)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:swarm-code-feed-points-at-what-was-checked] asks about every reference at the browser\'s gate, on the gate\'s own sheet that names the standard and the reference in short, sends nothing on Not now and asks again next time, and remembers a yes for that site and reference; a feed made through any Swarm code is asked about at every creation', async () => {
  const { site, view } = await newSite('swarm-feed-target')
  const feed = ((await createAllowed(site, view, 'my-site')) as { value: Made }).value

  // A reference is asked about first, and Not now sends nothing.
  const posted = node.posts('/soc').length
  const declined = await callAnswering(site, view, 'feedUpdate', ['my-site', OTHER_REFERENCE], 'Not now')
  expect(declined.said.title).toBe('Allow this?')
  expect(declined.said.warning).toBe(true)
  expect(declined.said.buttons).toEqual(['Not now', 'Allow'])
  expect(`${declined.said.message} ${declined.said.detail}`).toMatch(/Publish files to Swarm[\s\S]*cannot be taken back/)
  expect(declined.said.facts[0]).toBe('Standard: Swarm')
  expect(declined.said.facts[1]).toBe(`Address: ${shortened(OTHER_REFERENCE)}`)
  expect(JSON.stringify(declined.said)).not.toContain(OTHER_REFERENCE)
  expect(JSON.stringify(declined.said)).not.toContain(feed.owner)
  expect(declined.outcome).toMatchObject({ ok: false, code: 'denied' })
  expect(node.posts('/soc')).toHaveLength(posted)
  expect(await updateAt(feed.owner, feed.topic, 0n)).toBeUndefined()

  // The same reference is asked about again after a Not now, and a yes points the feed at it, at the index that was waiting.
  const pointed = await callAnswering(site, view, 'feedUpdate', ['my-site', OTHER_REFERENCE], 'Allow')
  expect(pointed.said.title).toBe('Allow this?')
  expect(pointed.outcome).toEqual({ ok: true, value: { owner: feed.owner, index: 0 } })
  expect(await updateAt(feed.owner, feed.topic, 0n)).toEqual({ reference: OTHER_REFERENCE })

  // The yes is kept for that site and reference: the same reference is not asked about again, and another reference is.
  expect(await callOnce(site, view, 'feedUpdate', ['my-site', OTHER_REFERENCE])).toEqual({ ok: true, value: { owner: feed.owner, index: 1 } })
  expect(await questionGone(app)).toBe(true)
  const next = await callAnswering(site, view, 'feedUpdate', ['my-site', 'ab'.repeat(32)], 'Allow')
  expect(next.said.facts[1]).toBe(`Address: ${shortened('ab'.repeat(32))}`)
  expect(next.outcome).toEqual({ ok: true, value: { owner: feed.owner, index: 2 } })
  expect(node.posts('/soc')).toHaveLength(posted + 3)

  // Making a feed through the newest code is asked about too, at every call: the sheet names the standard and no address, Not now makes no feed and posts no manifest,
  // and a yes is not kept for the next creation.
  const manifests = node.posts('/feeds').length
  const refused = await callAnswering(site, view, 'feedCreate', ['asked-feed'], 'Not now', UPLOADS)
  expect(refused.said.title).toBe('Allow this?')
  expect(refused.said.warning).toBe(true)
  expect(refused.said.facts[0]).toBe('Standard: Swarm')
  expect(refused.said.facts.some((fact) => fact.startsWith('Address:'))).toBe(false)
  expect(refused.outcome).toMatchObject({ ok: false, code: 'denied' })
  expect(node.posts('/feeds')).toHaveLength(manifests)
  const created = await callAnswering(site, view, 'feedCreate', ['asked-feed'], 'Allow', UPLOADS)
  expect(created.outcome).toMatchObject({ ok: true, value: { sealed: true } })
  expect(node.posts('/feeds')).toHaveLength(manifests + 1)
  const asked = await callAnswering(site, view, 'feedCreate', ['asked-feed'], 'Allow', UPLOADS)
  expect(asked.outcome).toEqual(created.outcome)
  expect(node.posts('/feeds')).toHaveLength(manifests + 1)

  // The older codes answer through the same page and ask the same, so no code makes a feed the person was not asked about.
  const olderRefused = await callAnswering(site, view, 'feedCreate', ['older-feed'], 'Not now')
  expect(olderRefused.said.title).toBe('Allow this?')
  expect(olderRefused.said.warning).toBe(true)
  expect(olderRefused.said.facts[0]).toBe('Standard: Swarm')
  expect(olderRefused.said.facts.some((fact) => fact.startsWith('Address:'))).toBe(false)
  expect(olderRefused.outcome).toMatchObject({ ok: false, code: 'denied' })
  expect(node.posts('/feeds')).toHaveLength(manifests + 1)
  expect(await createAllowed(site, view, 'older-feed')).toMatchObject({ ok: true, value: { sealed: true } })
  expect(node.posts('/feeds')).toHaveLength(manifests + 2)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:swarm-code-feed-writes-are-bounded] makes no more feeds than a site may have and writes no more to them in a day than it may spend of one batch, and stamps nothing past either', async () => {
  const { site, view } = await newSite('swarm-feed-bound')
  const manifests = node.posts('/feeds').length
  const updates = node.posts('/soc').length

  // The most feeds a site may have are made, and the next label is refused with no key and no manifest: the page knows it sent nothing, so a refusal reads `limit` to the site, with the words that name the bound.
  // Each creation is asked about at the gate first, so each label gets the person's yes.
  const labels = Array.from({ length: MAX_FEEDS_PER_CALLER + 1 }, (_, i) => `feed-${String(i)}`)
  const made: StepOutcome[] = []
  for (const label of labels) made.push(await createAllowed(site, view, label, FEEDS, app, true))
  expect(made.map((step) => step.ok)).toEqual([...Array.from({ length: MAX_FEEDS_PER_CALLER }, () => true), false])
  expect(made.at(-1)).toMatchObject({ ok: false, code: 'limit' })
  expect(refusedWords(made.at(-1) as StepOutcome)).toContain(`the most it may, ${String(MAX_FEEDS_PER_CALLER)}`)
  expect(node.posts('/feeds')).toHaveLength(manifests + MAX_FEEDS_PER_CALLER)

  // What is left of the day's writes is spent on updates (the reference is asked about once), and the one after it stamps nothing.
  const room = MAX_FEED_WRITES_PER_DAY - MAX_FEEDS_PER_CALLER
  await callAnswering(site, view, 'feedUpdate', ['feed-0', OTHER_REFERENCE], 'Allow')
  // The writes go in batches with a pause between: each takes the page a number of calls of its own to the browser (its secrets and its connection to the node), and the budget of such calls refills as time passes.
  const written = { steps: [] as StepOutcome[] }
  for (let sent = 0; sent < room; sent += WRITES_PER_BATCH) {
    const batch = await runCode(site, view, FEEDS, Array.from({ length: Math.min(WRITES_PER_BATCH, room - sent) }, () => ({ fn: 'feedUpdate', args: ['feed-0', OTHER_REFERENCE] })), { words: true })
    written.steps.push(...batch.steps as StepOutcome[])
    if (sent + WRITES_PER_BATCH < room) await new Promise((resolve) => { setTimeout(resolve, BATCH_PAUSE_MS) })
  }
  expect(written.steps.slice(0, room - 1).every((step) => step.ok)).toBe(true)
  expect(written.steps.at(-1)).toMatchObject({ ok: false, code: 'limit' })
  expect(refusedWords(written.steps.at(-1) as StepOutcome)).toContain(`${String(MAX_FEED_WRITES_PER_DAY)} times`)
  expect(node.posts('/soc')).toHaveLength(updates + room)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

/** A site registered and granted again on a shell started anew, at the origin it had before. */
async function reopen (shell: { app: ElectronApplication, chrome: Page }, site: AppServer, id: string): Promise<Page> {
  await registerBareSite(shell.app, site.origin, id)
  for (const { code, groups } of GRANTS) await grantCode(shell.app, site.origin, code, groups)
  return await visit(shell.app, shell.chrome, `${site.origin}/`)
}

it('[app:swarm-code-feed-signed-by-the-browser] keeps the sealed key and the next index across a restart, the key is in the profile only sealed and in no file the browser keeps of its own', async () => {
  const first = await launchShell({ env: world.env })
  let profile = ''
  let site: AppServer | undefined
  let owner = ''
  let topic = ''
  try {
    expect(await verifierListening(first.app)).toBe(true)
    const opened = await openSite(first.app, first.chrome, 'swarm-restart', GRANTS)
    site = opened.site
    servers.push(site)
    expect(await useAnswersOnce(site, opened.view, UPLOADS, ['publish'])).toBe(true)
    const before = await feedStorage(first.app)
    const made = await createAllowed(site, opened.view, 'kept', FEEDS, first.app)
    expect(made).toMatchObject({ ok: true, value: { sealed: true } })
    expect((await callAnswering(site, opened.view, 'feedUpdate', ['kept', OTHER_REFERENCE], 'Allow', FEEDS, first.app)).outcome).toMatchObject({ ok: true })
    owner = (made as { value: Made }).value.owner
    topic = (made as { value: Made }).value.topic
    const kept = await feedStorage(first.app)
    expect(kept.feeds - before.feeds).toBe(1)
    expect(kept.unsealed).toBe(0)
    expect(kept.sentToNode).toBe(0)
  } finally {
    profile = await closeKeeping(first)
  }
  expect(await updateAt(owner, topic, 0n)).toEqual({ reference: OTHER_REFERENCE })
  // The browser keeps no file of feeds' keys of its own any more: the page's vault, sealed, is where they are.
  expect(existsSync(join(profile, 'swarm-feed-keys.json'))).toBe(false)

  const second = await launchShell({ reuseProfile: profile, env: world.env })
  try {
    expect(await verifierListening(second.app)).toBe(true)
    const view = await reopen(second, site as AppServer, 'swarm-restart')
    expect(await useAnswersOnce(site as AppServer, view, UPLOADS, ['publish'])).toBe(true)
    // The same key, so the same owner, and the index after the one written before the restart; nothing was asked of the network to find it.
    expect(await createAllowed(site as AppServer, view, 'kept', FEEDS, second.app)).toMatchObject({ ok: true, value: { owner, topic } })
    expect((await callAnswering(site as AppServer, view, 'feedUpdate', ['kept', 'ab'.repeat(32)], 'Allow', FEEDS, second.app)).outcome).toEqual({ ok: true, value: { owner, index: 1 } })
    expect(await updateAt(owner, topic, 1n)).toEqual({ reference: 'ab'.repeat(32) })
    const after = await feedStorage(second.app)
    expect(after.unsealed).toBe(0)
    expect(after.sentToNode).toBe(0)
    expect(node.seen.filter((each) => each.path.startsWith('/chunks/') || each.path.startsWith('/feeds/')).filter((each) => each.method === 'GET')).toEqual([])
  } finally {
    await closeElectron(second.app)
  }
}, QA_TEST_TIMEOUT_MS * 2)
