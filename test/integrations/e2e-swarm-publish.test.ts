// Publishing a site a page kept on this computer to Swarm, and keeping a feed that points at it, from a real page in the real shell against a stand-in
// for the Swarm node that records every request: a page granted `publish` of SWARM_0_2 asks to upload a folder, the browser checks it, asks the
// person, and only then reads the files and sends them, under the person's batch, as a collection that holds exactly the folder's files. Nothing
// reaches the node before the person says yes, on a Not now, for a folder with a secret in it, for a folder another site keeps, or with no storage
// bought. An upload that outlasts the call is joined by the next call; a feed is made and updated with a key the browser holds, and the chunk the node
// is handed verifies as the reader checks it. The second test is on an ordinary build: a page cannot reach the node's upload routes.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-swarm-publish.test.ts
import { createServer } from 'node:http'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { FAKE_SECRETS } from '../../src/main/publish-scan/tests/fixtures.test-helpers.js'
import { MAX_FEED_WRITES_PER_DAY, MAX_FEEDS_PER_CALLER } from '../../src/main/swarm-publish/feed-limits.js'
import type { SwarmPublishingReading } from '../../src/main/diagnostics/publishing-stated.js'
import { verifySoc, feedUpdateAddress } from '../../src/protocols/swarm/chunk.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, questionGone, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'
import { clickAddressBarRetrying } from '../support/e2e-helpers.js'
import { findViewShowing, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { openSettings } from '../support/web3sites-kept-support.js'
import { openPackagePage } from '../support/package-gui-support.js'
import { grantCode, openSite, runCode, verifierListening } from './code-support.js'
import type { AppServer, StepOutcome } from './code-support.js'
import { registerBareSite } from './use-support.js'
import { BATCH, closeKeeping, filesOfTar, GRANTS, keepFolder, ROOMY, startWorld } from './swarm-publish-support.js'
import type { PublishNode, World } from './swarm-publish-support.js'

const CODE = 'SWARM_0_2'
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
  world = await startWorld()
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

async function reading (target: ElectronApplication = app): Promise<SwarmPublishingReading> {
  return await target.evaluate(() => globalThis.__orivonDevSwarmPublisher?.stats.reading()) as SwarmPublishingReading
}

/** The key the browser holds for (`caller`, `label`), as hex, or an empty string when it holds none. */
async function keyHeld (target: ElectronApplication, caller: string, label: string): Promise<string> {
  return await target.evaluate(async (_electron, [who, name]) => {
    const found = await globalThis.__orivonDevSwarmPublisher?.feeds.find(who as string, name as string)
    return found?.state === 'ok' ? Buffer.from(found.record.key).toString('hex') : ''
  }, [caller, label])
}

/** What each counter of `group` gained between two readings, for the keys that moved. */
function gained (before: SwarmPublishingReading, after: SwarmPublishingReading, group: keyof SwarmPublishingReading): Record<string, number> {
  const out: Record<string, number> = {}
  const [was, now] = [before[group] as Record<string, number>, after[group] as Record<string, number>]
  for (const [key, count] of Object.entries(now)) if (count !== (was[key] ?? 0)) out[key] = count - (was[key] ?? 0)
  return out
}

const stepOf = (run: { steps: readonly StepOutcome[] }, index = 0): StepOutcome => run.steps[index] as StepOutcome

/** One call of the page's SWARM_0_2 handle, with nothing in front of the person. */
async function callOnce (site: AppServer, view: Page, fn: string, args: unknown[] = []): Promise<StepOutcome> {
  return stepOf(await runCode(site, view, CODE, [{ fn, args }]))
}

/** Calls `fn` and answers the sheet it raises with the button labelled `label`; returns what the sheet said and what the page was told. */
async function callAnswering (site: AppServer, view: Page, fn: string, args: unknown[], label: string, shell: ElectronApplication = app): Promise<{ said: Awaited<ReturnType<typeof readQuestion>>, outcome: StepOutcome }> {
  const pending = callOnce(site, view, fn, args)
  const panel = await waitQuestion(shell)
  const said = await readQuestion(panel)
  await answerQuestion(shell, label)
  return { said, outcome: await pending }
}

async function newSite (id: string): Promise<{ site: AppServer, view: Page }> {
  const opened = await openSite(app, chrome, id, GRANTS)
  servers.push(opened.site)
  return opened
}

const shortOf = (cid: string): string => `${cid.slice(0, 8)}...${cid.slice(-6)}`

it('[app:swarm-code-publish-after-the-persons-yes] uploads a folder the page keeps only after the check and the person\'s yes, as a collection of exactly its files under the person\'s batch, and nothing before, on Not now, with a secret in it, or for a folder another site keeps', async () => {
  const start = await reading()
  const { site, view } = await newSite('swarm-upload')
  const cid = await keepFolder(site, view, GOOD)

  // The sheet names the site's folder in its short form, how many files, what it takes of which batch and that it cannot be taken back; the node has heard nothing yet.
  const asking = callOnce(site, view, 'upload', [cid])
  const panel = await waitQuestion(app)
  const said = await readQuestion(panel)
  expect(said.title).toBe('Publish this site to Swarm?')
  expect(said.warning).toBe(true)
  expect(said.buttons).toEqual(['Not now', 'Publish'])
  expect(said.facts.join('\n')).toContain(`Folder: ${shortOf(cid)}, 2 files`)
  expect(said.facts.join('\n')).not.toContain(cid)
  expect(`${said.message} ${said.facts.join(' ')}`).toMatch(/cannot be taken back/)
  expect(said.link).toMatch(/preview/i)
  expect(node.posts('/bzz')).toHaveLength(0)
  await answerQuestion(app, 'Publish')

  const first = await asking
  expect(first).toMatchObject({ ok: true, value: { verdict: 'ok', reference: expect.stringMatching(REFERENCE), files: 2, bytes: Object.values(GOOD).join('').length } })
  const sent = node.posts('/bzz')
  expect(sent).toHaveLength(1)
  expect(sent[0]?.headers['swarm-postage-batch-id']).toBe(BATCH)
  expect(sent[0]?.headers['swarm-collection']).toBe('true')
  expect(sent[0]?.headers['swarm-index-document']).toBe('index.html')
  expect(sent[0]?.headers['swarm-error-document']).toBeUndefined()
  expect(filesOfTar(sent[0]?.body ?? new Uint8Array())).toEqual(GOOD)

  // The answer is kept for this page and this folder: asking again raises no sheet and sends nothing more.
  expect(await callOnce(site, view, 'upload', [cid])).toEqual(first)
  expect(await questionGone(app)).toBe(true)
  expect(node.posts('/bzz')).toHaveLength(1)

  // A Not now sends nothing.
  const second = await keepFolder(site, view, { 'index.html': '<!doctype html><title>second</title>' })
  const declined = await callAnswering(site, view, 'upload', [second], 'Not now')
  expect(declined.outcome).toEqual({ ok: true, value: { verdict: 'declined' } })
  expect(node.posts('/bzz')).toHaveLength(1)

  // A folder with a secret in it is checked before any yes is asked: the page is told which files, and nothing is sent.
  const dirty = await keepFolder(site, view, SECRET)
  const excluded = await callAnswering(site, view, 'upload', [dirty], 'Exclude these files')
  expect(excluded.said.title).toBe('Check before publishing')
  expect(excluded.outcome).toEqual({ ok: true, value: { verdict: 'exclude', paths: ['app/config.js'] } })
  expect(await questionGone(app)).toBe(true)
  expect(node.posts('/bzz')).toHaveLength(1)

  // Another site cannot upload this site's folder: it is as unknown as one never imported, and no sheet is raised for it. Text that is no content id is refused the same way.
  const other = await newSite('swarm-upload-other')
  expect(await callOnce(other.site, other.view, 'upload', [cid])).toEqual({ ok: false, code: 'invalid' })
  expect(await callOnce(site, await visit(app, chrome, `${site.origin}/`), 'upload', ['not a content id'])).toEqual({ ok: false, code: 'invalid' })
  expect(await questionGone(app)).toBe(true)
  expect(node.posts('/bzz')).toHaveLength(1)

  const counts = await reading()
  expect(gained(start, counts, 'uploads')).toEqual({ done: 1, declined: 1, 'gate-refused': 1, invalid: 2 })
  expect(gained(start, counts, 'verdicts')).toEqual({ ok: 2, exclude: 1 })
  expect(gained(start, counts, 'sheet')).toEqual({ asked: 2, publish: 1, 'not-now': 1 })
  expect(JSON.stringify(counts)).not.toMatch(/bafy|bafk|config\.js|127\.0\.0\.1/)
  expect(JSON.stringify(counts)).not.toContain(first.ok ? (first.value as { reference: string }).reference : '?')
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
  })).toBe(true)
  return said as Awaited<ReturnType<typeof readQuestion>>
}

it('[app:swarm-code-publish-after-the-persons-yes] does not take Publish anyway on the check\'s sheet for the yes to Swarm: a second sheet names Swarm, the batch and the room, and nothing is sent until the person publishes on it', async () => {
  const start = await reading()
  const { site, view } = await newSite('swarm-anyway')
  const dirty = await keepFolder(site, view, SECRET)
  const before = node.posts('/bzz').length

  const asking = callOnce(site, view, 'upload', [dirty])
  const scan = await readQuestion(await waitQuestion(app))
  expect(scan.title).toBe('Check before publishing')
  expect(`${scan.message} ${scan.facts.join(' ')}`).not.toMatch(/Swarm/)
  await answerQuestion(app, 'Publish anyway')

  const swarm = await questionTitled('Publish this site to Swarm?')
  expect(swarm.buttons).toEqual(['Not now', 'Publish'])
  const text = [swarm.message, ...swarm.facts].join('\n')
  expect(text).toContain('Swarm')
  expect(text).toContain(`under batch ${BATCH.slice(0, 8)}...${BATCH.slice(-4)}`)
  expect(text).toMatch(/of room and \d+ days left/)
  expect(node.posts('/bzz'), 'Publish anyway on the check\'s sheet sent nothing').toHaveLength(before)
  await answerQuestion(app, 'Publish')

  expect(await asking).toMatchObject({ ok: true, value: { verdict: 'ok', files: 2 } })
  expect(node.posts('/bzz')).toHaveLength(before + 1)
  expect(await questionGone(app)).toBe(true)

  // Not now on that sheet sends nothing, though the check's sheet was answered with Publish anyway.
  const other = await keepFolder(site, view, { ...SECRET, 'extra.txt': 'one more file' })
  const pending = callOnce(site, view, 'upload', [other])
  expect((await readQuestion(await waitQuestion(app))).title).toBe('Check before publishing')
  await answerQuestion(app, 'Publish anyway')
  await questionTitled('Publish this site to Swarm?')
  await answerQuestion(app, 'Not now')
  expect(await pending).toEqual({ ok: true, value: { verdict: 'declined' } })
  expect(node.posts('/bzz')).toHaveLength(before + 1)

  const counts = await reading()
  expect(gained(start, counts, 'uploads')).toEqual({ done: 1, declined: 1 })
  expect(gained(start, counts, 'sheet')).toEqual({ asked: 2, publish: 1, 'not-now': 1 })
  expect(JSON.stringify(counts)).not.toMatch(/bafy|bafk|config\.js|127\.0\.0\.1/)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:swarm-code-publish-needs-storage] answers unavailable and sends nothing when no storage is bought, with a notice that says where to buy it, and lists the batches without their ids', async () => {
  const start = await reading()
  const { site, view } = await newSite('swarm-no-batch')
  const cid = await keepFolder(site, view, { 'index.html': '<!doctype html><title>no batch</title>' })
  const before = node.posts('/bzz').length

  // The page is told how much room there is and for how long, and never which batch holds it.
  const listed = await callOnce(site, view, 'batches')
  expect(listed).toMatchObject({ ok: true, value: [{ state: 'usable', holds: expect.any(Number), used: 0, secondsLeft: ROOMY.batchTTL }] })
  expect(JSON.stringify(listed)).not.toContain(BATCH)

  node.batches = []
  try {
    expect(await callOnce(site, view, 'batches')).toEqual({ ok: true, value: [] })
    const none = callOnce(site, view, 'upload', [cid])
    const panel = await waitQuestion(app)
    const said = await readQuestion(panel)
    expect(said.title).toBe('Publishing to Swarm is not ready')
    expect(said.message).toMatch(/No Swarm storage has been bought yet\. Open the Swarm package in Integrations/)
    await answerQuestion(app, 'OK')
    expect(await none).toEqual({ ok: false, code: 'unavailable' })
    expect(await callOnce(site, view, 'feedCreate', ['no-storage'])).toEqual({ ok: false, code: 'unavailable' })
    expect(node.posts('/bzz')).toHaveLength(before)
    expect(node.posts('/feeds')).toHaveLength(0)
    const counts = await reading()
    expect(gained(start, counts, 'uploads')).toEqual({ 'no-batch': 1 })
    expect(gained(start, counts, 'feedCreates')).toEqual({ 'no-batch': 1 })
    expect(gained(start, counts, 'sheet')).toEqual({ notice: 1 })
  } finally {
    node.batches = [{ ...ROOMY }]
  }
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:swarm-code-upload-outlives-the-call] keeps an upload going while the node has not answered, shows it in Settings as sending and then as waiting, and gives the same reference to the call that joins it; a refusal by the node is told in words and the next call starts afresh', async () => {
  const start = await reading()
  const { site, view } = await newSite('swarm-long')
  const cid = await keepFolder(site, view, GOOD)
  const settled = node.posts('/bzz').length

  // The node refuses the batch: the page is told in words that name no reference, and the next call is a fresh try that needs no new yes.
  node.uploadStatus = 402
  expect((await callAnswering(site, view, 'upload', [cid], 'Publish')).outcome).toEqual({ ok: false, code: 'unavailable' })
  node.uploadStatus = 201

  // The node holds its answer: the upload is under way, and Settings says so without a content id or a reference.
  const release = node.hold()
  const long = callOnce(site, view, 'upload', [cid])
  expect(await waitFor(() => node.posts('/bzz').length === settled + 2, 15_000)).toBe(true)
  expect(await questionGone(app)).toBe(true)
  expect((await app.evaluate(() => globalThis.__orivonDevSwarmPublisher?.jobs.view()))?.[0]).toMatchObject({ phase: 'sending', files: 2 })
  const settings = await openPackagePage(app, chrome, 'orivon.swarm')
  await settings.waitForSelector('#storage-uploads li')
  expect(await settings.locator('#storage-uploads li').first().textContent()).toMatch(/Uploading/)

  // Long past the time a folder of this size should take, with the node silent, the upload is waiting for credit and has not failed.
  await app.evaluate(() => { globalThis.__orivonDevSwarmPublisher?.skew(10 * 60_000) })
  await settings.waitForFunction(() => /Waiting/.test(document.querySelector('#storage-uploads li')?.textContent ?? ''))
  expect((await app.evaluate(() => globalThis.__orivonDevSwarmPublisher?.jobs.view()))?.[0]).toMatchObject({ phase: 'paused' })
  release()
  const done = await long
  expect(done).toMatchObject({ ok: true, value: { verdict: 'ok', reference: expect.stringMatching(REFERENCE), files: 2 } })
  await settings.waitForFunction(() => /Published/.test(document.querySelector('#storage-uploads li')?.textContent ?? ''))
  const text = (await settings.locator('#storage-uploads').textContent()) ?? ''
  expect(text).not.toContain(cid)
  expect(text).not.toContain((done as { value: { reference: string } }).value.reference)

  const counts = await reading()
  expect(gained(start, counts, 'uploads')).toEqual({ failed: 1, 'paused-then-done': 1 })
  expect(gained(start, counts, 'sheet')).toEqual({ asked: 1, publish: 1, remembered: 1 })
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

/** The feed update chunk the node was given for update `index` of (owner, topic), checked as a reader would, and the reference it carries. */
async function updateAt (owner: string, topic: string, index: bigint): Promise<{ reference: string } | undefined> {
  const address = feedUpdateAddress(owner, topic, index)
  const chunk = node.chunks.get(address)
  const verified = chunk === undefined ? undefined : await verifySoc(address, chunk)
  if (verified === undefined || verified.owner !== owner) return undefined
  return { reference: Buffer.from(verified.wrapped.subarray(16, 48)).toString('hex') }
}

type Made = { owner: string, topic: string, manifest: string, sealed: boolean }

it('[app:swarm-code-feed-signed-by-the-browser] makes a feed with a key the browser holds and signs each update itself, so the chunk the node is handed verifies for the owner, for that page and label alone', async () => {
  const start = await reading()
  const { site, view } = await newSite('swarm-feed')
  const made = await callOnce(site, view, 'feedCreate', ['my-site'])
  expect(made).toMatchObject({ ok: true, value: { owner: expect.stringMatching(/^[0-9a-f]{40}$/), topic: expect.stringMatching(REFERENCE), manifest: expect.stringMatching(REFERENCE), sealed: true } })
  const feed = (made as { value: Made }).value
  const manifests = node.posts('/feeds')
  expect(manifests).toHaveLength(1)
  expect(manifests[0]?.path).toBe(`/feeds/${feed.owner}/${feed.topic}`)
  expect(manifests[0]?.query.get('type')).toBe('sequence')
  expect(manifests[0]?.headers['swarm-postage-batch-id']).toBe(BATCH)

  // Making it again is the same feed, and sends nothing. A label that is no label is refused.
  expect(await callOnce(site, view, 'feedCreate', ['my-site'])).toEqual({ ok: true, value: feed })
  expect(node.posts('/feeds')).toHaveLength(1)
  expect(await callOnce(site, view, 'feedCreate', ['a label with spaces'])).toEqual({ ok: false, code: 'invalid' })

  // Updates go to the next index each time, and each chunk is signed by the feed's key, at the address a reader looks for it.
  // The references here were not uploaded from this computer, so each is asked about first (the spec of the feed's target holds what the sheet says).
  expect((await callAnswering(site, view, 'feedUpdate', ['my-site', OTHER_REFERENCE], 'Point the feed')).outcome).toEqual({ ok: true, value: { owner: feed.owner, index: 0 } })
  expect((await callAnswering(site, view, 'feedUpdate', ['my-site', 'ab'.repeat(32)], 'Point the feed')).outcome).toEqual({ ok: true, value: { owner: feed.owner, index: 1 } })
  expect(await updateAt(feed.owner, feed.topic, 0n)).toEqual({ reference: OTHER_REFERENCE })
  expect(await updateAt(feed.owner, feed.topic, 1n)).toEqual({ reference: 'ab'.repeat(32) })
  expect(await updateAt(feed.owner, feed.topic, 2n)).toBeUndefined()
  const socs = node.posts('/soc')
  expect(socs).toHaveLength(2)
  expect(socs.every((each) => each.headers['swarm-postage-batch-id'] === BATCH && each.path.startsWith(`/soc/${feed.owner}/`))).toBe(true)

  // The key is the browser's: the node was never handed it, and it is not in the profile as it is held.
  const held = await keyHeld(app, site.origin, 'my-site')
  expect(held).toMatch(REFERENCE)
  for (const each of node.seen) expect(`${each.path}?${each.query.toString()} ${each.body.toString('hex')}`).not.toContain(held)

  // The key and the label are the page's own: another site has no feed of that label, and a label never made has none either.
  const other = await newSite('swarm-feed-other')
  expect(await callOnce(other.site, other.view, 'feedUpdate', ['my-site', OTHER_REFERENCE])).toEqual({ ok: false, code: 'invalid' })
  const again = await visit(app, chrome, `${site.origin}/`)
  expect(await callOnce(site, again, 'feedUpdate', ['never-made', OTHER_REFERENCE])).toEqual({ ok: false, code: 'invalid' })
  expect(await callOnce(site, again, 'feedUpdate', ['my-site', 'not a reference'])).toEqual({ ok: false, code: 'invalid' })
  expect(node.posts('/soc')).toHaveLength(2)

  const counts = await reading()
  expect(gained(start, counts, 'feedCreates')).toEqual({ done: 1, again: 1, invalid: 1 })
  expect(gained(start, counts, 'feedUpdates')).toEqual({ done: 2, invalid: 3 })
  expect(gained(start, counts, 'keys')).toEqual({ sealed: 1 })
  expect(gained(start, counts, 'indexes')).toEqual({ kept: 2 })
  expect(JSON.stringify(counts)).not.toContain(feed.owner)
  expect(JSON.stringify(counts)).not.toContain(held)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:swarm-code-feed-points-at-what-was-checked] points a feed with no question at the folder the page uploaded here, asks about any other reference on a sheet that says it was not uploaded from this computer, and sends nothing on Not now', async () => {
  const start = await reading()
  const { site, view } = await newSite('swarm-feed-target')
  const cid = await keepFolder(site, view, GOOD)
  const feed = ((await callOnce(site, view, 'feedCreate', ['my-site'])) as { value: Made }).value
  const uploaded = await callAnswering(site, view, 'upload', [cid], 'Publish')
  const reference = (uploaded.outcome as { value: { reference: string } }).value.reference
  expect(reference).toMatch(REFERENCE)

  // The folder the page uploaded here was read, checked and said yes to, so pointing the feed at it asks nothing.
  expect(await callOnce(site, view, 'feedUpdate', ['my-site', reference])).toEqual({ ok: true, value: { owner: feed.owner, index: 0 } })
  expect(await questionGone(app)).toBe(true)
  expect(await updateAt(feed.owner, feed.topic, 0n)).toEqual({ reference })

  // A reference that was not uploaded from this computer is asked about first, and Not now sends nothing.
  const posted = node.posts('/soc').length
  const declined = await callAnswering(site, view, 'feedUpdate', ['my-site', OTHER_REFERENCE], 'Not now')
  expect(declined.said.title).toBe('Point this feed at something not uploaded here?')
  expect(declined.said.warning).toBe(true)
  expect(declined.said.buttons).toEqual(['Not now', 'Point the feed'])
  expect(declined.said.facts.join('\n')).toContain(`${OTHER_REFERENCE.slice(0, 8)}...${OTHER_REFERENCE.slice(-4)}`)
  expect(`${declined.said.message} ${declined.said.facts.join(' ')}`).toMatch(/not upload(ed)? from this computer/i)
  expect(declined.outcome).toEqual({ ok: false, code: 'denied' })
  expect(node.posts('/soc')).toHaveLength(posted)
  expect(await updateAt(feed.owner, feed.topic, 1n)).toBeUndefined()

  // A yes points the feed at it, at the index that was waiting, and the same reference is not asked about again.
  const pointed = await callAnswering(site, view, 'feedUpdate', ['my-site', OTHER_REFERENCE], 'Point the feed')
  expect(pointed.outcome).toEqual({ ok: true, value: { owner: feed.owner, index: 1 } })
  expect(await updateAt(feed.owner, feed.topic, 1n)).toEqual({ reference: OTHER_REFERENCE })
  expect(await callOnce(site, view, 'feedUpdate', ['my-site', OTHER_REFERENCE])).toEqual({ ok: true, value: { owner: feed.owner, index: 2 } })
  expect(await questionGone(app)).toBe(true)

  const counts = await reading()
  expect(gained(start, counts, 'feedUpdates')).toEqual({ done: 3, declined: 1 })
  expect(gained(start, counts, 'sheet')).toEqual({ asked: 1, publish: 1, 'target-asked': 2 })
  expect(JSON.stringify(counts)).not.toContain(OTHER_REFERENCE)
  expect(JSON.stringify(counts)).not.toContain(reference)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:swarm-code-feed-writes-are-bounded] makes no more feeds than a site may have and writes no more to them in a day than it may spend of one batch, and stamps nothing past either', async () => {
  const start = await reading()
  const { site, view } = await newSite('swarm-feed-bound')
  const cid = await keepFolder(site, view, GOOD)
  const uploaded = await callAnswering(site, view, 'upload', [cid], 'Publish')
  const reference = (uploaded.outcome as { value: { reference: string } }).value.reference
  const manifests = node.posts('/feeds').length
  const updates = node.posts('/soc').length

  // The most feeds a site may have are made, and the next label is refused with no key and no manifest.
  const labels = Array.from({ length: MAX_FEEDS_PER_CALLER + 1 }, (_, i) => `feed-${String(i)}`)
  const made = await runCode(site, view, CODE, labels.map((label) => ({ fn: 'feedCreate', args: [label] })))
  expect(made.steps.map((step) => step.ok)).toEqual([...Array.from({ length: MAX_FEEDS_PER_CALLER }, () => true), false])
  expect(made.steps.at(-1)).toEqual({ ok: false, code: 'unavailable' })
  expect(node.posts('/feeds')).toHaveLength(manifests + MAX_FEEDS_PER_CALLER)

  // What is left of the day's writes is spent on updates, and the one after it stamps nothing.
  const room = MAX_FEED_WRITES_PER_DAY - MAX_FEEDS_PER_CALLER
  const written = await runCode(site, view, CODE, Array.from({ length: room + 1 }, () => ({ fn: 'feedUpdate', args: ['feed-0', reference] })))
  expect(written.steps.slice(0, room).every((step) => step.ok)).toBe(true)
  expect(written.steps.at(-1)).toEqual({ ok: false, code: 'unavailable' })
  expect(node.posts('/soc')).toHaveLength(updates + room)

  const counts = await reading()
  expect(gained(start, counts, 'feedCreates')).toEqual({ done: MAX_FEEDS_PER_CALLER, bounded: 1 })
  expect(gained(start, counts, 'feedUpdates')).toEqual({ done: room, bounded: 1 })
  expect(gained(start, counts, 'sheet')).toEqual({ asked: 1, publish: 1 })
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

/** A site registered and granted again on a shell started anew, at the origin it had before. */
async function reopen (shell: { app: ElectronApplication, chrome: Page }, site: AppServer, id: string): Promise<Page> {
  await registerBareSite(shell.app, site.origin, id)
  for (const { code, groups } of GRANTS) await grantCode(shell.app, site.origin, code, groups)
  return await visit(shell.app, shell.chrome, `${site.origin}/`)
}

it('[app:swarm-code-feed-signed-by-the-browser] keeps the sealed key and the next index across a restart, and the key is in the profile only sealed', async () => {
  const first = await launchShell({ env: world.env })
  let profile = ''
  let site: AppServer | undefined
  let owner = ''
  let topic = ''
  let key = ''
  try {
    expect(await verifierListening(first.app)).toBe(true)
    const opened = await openSite(first.app, first.chrome, 'swarm-restart', GRANTS)
    site = opened.site
    servers.push(site)
    const made = await callOnce(site, opened.view, 'feedCreate', ['kept'])
    expect(made).toMatchObject({ ok: true, value: { sealed: true } })
    expect((await callAnswering(site, opened.view, 'feedUpdate', ['kept', OTHER_REFERENCE], 'Point the feed', first.app)).outcome).toMatchObject({ ok: true })
    owner = (made as { value: Made }).value.owner
    topic = (made as { value: Made }).value.topic
    key = await keyHeld(first.app, site.origin, 'kept')
    expect(key).toMatch(REFERENCE)
  } finally {
    profile = await closeKeeping(first)
  }
  expect(await updateAt(owner, topic, 0n)).toEqual({ reference: OTHER_REFERENCE })

  // The file the keys are kept in holds the key sealed: not as hex, not as the bytes' base64.
  const file = readFileSync(join(profile, 'swarm-feed-keys.json'), 'utf8')
  expect(file).not.toContain(key)
  expect(file).not.toContain(Buffer.from(key, 'hex').toString('base64'))

  const second = await launchShell({ reuseProfile: profile, env: world.env })
  try {
    expect(await verifierListening(second.app)).toBe(true)
    const view = await reopen(second, site as AppServer, 'swarm-restart')
    const before = await reading(second.app)
    // The same key, so the same owner, and the index after the one written before the restart; nothing was asked of the network to find it.
    expect(await callOnce(site as AppServer, view, 'feedCreate', ['kept'])).toMatchObject({ ok: true, value: { owner, topic } })
    expect((await callAnswering(site as AppServer, view, 'feedUpdate', ['kept', 'ab'.repeat(32)], 'Point the feed', second.app)).outcome).toEqual({ ok: true, value: { owner, index: 1 } })
    expect(await updateAt(owner, topic, 1n)).toEqual({ reference: 'ab'.repeat(32) })
    expect(gained(before, await reading(second.app), 'indexes')).toEqual({ kept: 1 })
    expect(node.seen.filter((each) => each.path.startsWith('/chunks/') || each.path.startsWith('/feeds/')).filter((each) => each.method === 'GET')).toEqual([])
  } finally {
    await closeElectron(second.app)
  }
}, QA_TEST_TIMEOUT_MS * 2)

const listen = async (server: Server): Promise<number> => {
  await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) })
  return (server.address() as AddressInfo).port
}

it('[app:swarm-node-upload-routes-are-closed-to-pages] gives a page no way to the node\'s upload routes: its request to the port the Swarm node holds is cancelled before it connects', async () => {
  const pageServer = createServer((_request, response) => { response.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><title>publish fixture</title><body>page</body>') })
  const seen: string[] = []
  const standIn = createServer((request, response) => { seen.push(`${request.method ?? ''} ${request.url ?? ''}`); response.writeHead(200, { 'access-control-allow-origin': '*', 'content-type': 'application/json' }).end('{}') })
  const control = createServer((_request, response) => { response.writeHead(200, { 'access-control-allow-origin': '*', 'content-type': 'text/plain' }).end('ok') })
  const shell = await launchShell()
  try {
    const pagePort = await listen(pageServer)
    const controlPort = await listen(control)
    const settings = await openSettings(shell.app, shell.chrome, '/web3')
    const servers = settings.locator('#row-web3-servers .value')
    let listed = ''
    await waitFor(async () => { listed = (await servers.textContent().catch(() => '')) ?? ''; return /Swarm node, on this computer: http:\/\/127\.0\.0\.1:\d+/.test(listed) }, 15_000)
    const nodePort = Number(/Swarm node, on this computer: http:\/\/127\.0\.0\.1:(\d+)/.exec(listed)?.[1])
    expect(Number.isInteger(nodePort)).toBe(true)
    await new Promise<void>((resolve, reject) => { standIn.once('error', reject); standIn.listen(nodePort, '127.0.0.1', resolve) })

    await clickAddressBarRetrying(shell.chrome, `http://127.0.0.1:${String(pagePort)}/`)
    expect((await waitForTab(shell.chrome, { title: 'publish fixture' })).ok).toBe(true)
    const view = findViewShowing(shell.app, shell.chrome, `http://127.0.0.1:${String(pagePort)}/`)
    if (view === undefined) throw new Error('no view shows the fixture page')
    const attempt = async (url: string, method: string): Promise<'answered' | 'failed'> => await view.evaluate(async ([target, verb]: [string, string]) => {
      try {
        await fetch(target, { method: verb, mode: 'no-cors', cache: 'no-store', ...(verb === 'POST' ? { body: 'x' } : {}) })
        return 'answered'
      } catch {
        return 'failed'
      }
    }, [url, method])
    const owner = 'ab'.repeat(20)
    const id = 'cd'.repeat(32)
    const toControl = await attempt(`http://127.0.0.1:${String(controlPort)}/page`, 'GET')
    const routes = {
      bzz: await attempt(`http://127.0.0.1:${String(nodePort)}/bzz`, 'POST'),
      soc: await attempt(`http://127.0.0.1:${String(nodePort)}/soc/${owner}/${id}?sig=${'00'.repeat(65)}`, 'POST'),
      feeds: await attempt(`http://127.0.0.1:${String(nodePort)}/feeds/${owner}/${id}?type=sequence`, 'POST'),
      byName: await attempt(`http://localhost:${String(nodePort)}/bzz`, 'POST')
    }
    await new Promise((resolve) => setTimeout(resolve, 500))
    expect(toControl).toBe('answered')
    expect(routes).toEqual({ bzz: 'failed', soc: 'failed', feeds: 'failed', byName: 'failed' })
    expect(seen).toEqual([])
  } finally {
    await closeElectron(shell.app)
    for (const server of [pageServer, control, standIn]) server.close()
  }
}, QA_TEST_TIMEOUT_MS)
