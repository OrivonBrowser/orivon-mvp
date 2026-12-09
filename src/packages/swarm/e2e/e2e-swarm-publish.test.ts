// Publishing a site to Swarm from a real page in the real shell against a stand-in for the Swarm node that records every request, and keeping a feed that points at a reference. A page
// granted `publish` of SWARM_0_4 hands the Swarm node's page a folder as one archive in pieces and asks it to upload: the browser's gate asks the person first, the package's own check
// of the files refuses a folder with a secret in it (the page is told which files to leave out), and only then are the files sent, under a batch of the node's, as a collection that holds
// exactly the folder's files. Nothing reaches the node before the person says yes, on a Not now, for a folder with a secret in it, for an archive another site began, or with no storage to
// publish onto. An upload that outlasts the call is rejoined by `uploadStatus`. A feed is made and updated through SWARM_0_2 with a key the browser holds, and the chunk the node is handed
// verifies as the reader checks it.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/swarm/e2e/e2e-swarm-publish.test.ts
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { FAKE_SECRETS } from '../../../main/publish-scan/tests/fixtures.test-helpers.js'
import { MAX_FEED_WRITES_PER_DAY, MAX_FEEDS_PER_CALLER } from '../publisher/feed-limits.js'
import type { SwarmPublishingReading } from '../../../main/diagnostics/publishing-stated.js'
import { verifySoc, feedUpdateAddress } from '../../../protocols/swarm/chunk.js'
import { assertNoElectronSurvivors, closeElectron } from '../../../../test/support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, questionGone, readQuestion, stubNativeDialogs, waitQuestion } from '../../../../test/support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../../../../test/support/qa-helpers.js'
import { waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { skewFixtureNodeClock } from '../../../../test/support/swarm-fixture.js'
import { openPackagePage } from '../../../../test/support/package-gui-support.js'
import { grantCode, openSite, runCode, useAnswers, verifierListening } from '../../../../test/integrations/code-support.js'
import type { AppServer, StepOutcome } from '../../../../test/integrations/code-support.js'
import { registerBareSite } from '../../../../test/integrations/use-support.js'
import { BATCH, closeKeeping, filesOfTar, GRANTS_NEW as GRANTS, ROOMY, stageArchive, stageFolder, startPageWorld } from '../../../../test/integrations/swarm-publish-support.js'
import type { PublishNode, World } from '../../../../test/integrations/swarm-publish-support.js'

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

/** One call of a page's handle (`code`'s), with nothing in front of the person; a refusal's words come back too. */
async function callOnce (site: AppServer, view: Page, fn: string, args: unknown[] = [], code = FEEDS): Promise<StepOutcome> {
  return (await runCode(site, view, code, [{ fn, args }], { words: code === UPLOADS })).steps[0] as StepOutcome
}

/** Calls `fn` and answers the sheet it raises with the button labelled `label`; returns what the sheet said and what the page was told. */
async function callAnswering (site: AppServer, view: Page, fn: string, args: unknown[], label: string, code = FEEDS, shell: ElectronApplication = app): Promise<{ said: Awaited<ReturnType<typeof readQuestion>>, outcome: StepOutcome }> {
  const pending = callOnce(site, view, fn, args, code)
  const panel = await waitQuestion(shell)
  const said = await readQuestion(panel)
  await answerQuestion(shell, label)
  return { said, outcome: await pending }
}

/** An upload of the staged folder `id`, with the person's yes given on the gate's sheet. */
async function uploadAllowed (site: AppServer, view: Page, id: string): Promise<StepOutcome> {
  return (await callAnswering(site, view, 'upload', [id], 'Allow', UPLOADS)).outcome
}

async function newSite (id: string): Promise<{ site: AppServer, view: Page }> {
  const opened = await openSite(app, chrome, id, GRANTS)
  servers.push(opened.site)
  // The Swarm package's page starts with the browser: a code it answers is asked again until it does.
  expect(await useAnswers(opened.site, opened.view, UPLOADS, ['publish'], 60_000)).toBe(true)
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
  // A call of the page that writes and fails reads `timeout` to the site, as the router tells any write that may have left, with the page's own words.
  expect(junk).toMatchObject({ ok: false, code: 'timeout' })
  expect(refusedWords(junk)).toMatch(/archive/)
  expect(node.posts('/bzz')).toHaveLength(1)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:swarm-code-publish-needs-storage] answers `timeout` with the page\'s words that say what to do and sends nothing when the node holds no storage, shows a feed\'s maker the notice, and lists the batches without their ids', async () => {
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
    expect(none).toMatchObject({ ok: false, code: 'timeout' })
    expect(refusedWords(none)).toMatch(/No storage to publish on: open the Swarm package, use a node of your own/)
    expect(await questionGone(app)).toBe(true)
    // The old code's feed maker keeps the browser's notice.
    const made = callOnce(site, view, 'feedCreate', ['no-storage'])
    const notice = await readQuestion(await waitQuestion(app))
    expect(notice.title).toBe('Publishing to Swarm is not ready')
    expect(notice.message).toMatch(/holds no storage to publish onto\. Open the Swarm package in Integrations/)
    await answerQuestion(app, 'OK')
    expect(await made).toMatchObject({ ok: false, code: 'unavailable' })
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
  const settings = await openPackagePage(app, chrome, 'orivon.swarm')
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

it('[app:swarm-code-feed-points-at-what-was-checked] asks about every reference on a sheet that says it was not uploaded from this computer, and sends nothing on Not now', async () => {
  const start = await reading()
  const { site, view } = await newSite('swarm-feed-target')
  const feed = ((await callOnce(site, view, 'feedCreate', ['my-site'])) as { value: Made }).value

  // A reference is asked about first, and Not now sends nothing.
  const posted = node.posts('/soc').length
  const declined = await callAnswering(site, view, 'feedUpdate', ['my-site', OTHER_REFERENCE], 'Not now')
  expect(declined.said.title).toBe('Point this feed at something not uploaded here?')
  expect(declined.said.warning).toBe(true)
  expect(declined.said.buttons).toEqual(['Not now', 'Point the feed'])
  expect(declined.said.facts.join('\n')).toContain(`${OTHER_REFERENCE.slice(0, 8)}...${OTHER_REFERENCE.slice(-4)}`)
  expect(`${declined.said.message} ${declined.said.facts.join(' ')}`).toMatch(/not upload(ed)? from this computer/i)
  expect(declined.outcome).toMatchObject({ ok: false, code: 'denied' })
  expect(node.posts('/soc')).toHaveLength(posted)
  expect(await updateAt(feed.owner, feed.topic, 0n)).toBeUndefined()

  // A yes points the feed at it, at the index that was waiting, and the same reference is not asked about again.
  const pointed = await callAnswering(site, view, 'feedUpdate', ['my-site', OTHER_REFERENCE], 'Point the feed')
  expect(pointed.outcome).toEqual({ ok: true, value: { owner: feed.owner, index: 0 } })
  expect(await updateAt(feed.owner, feed.topic, 0n)).toEqual({ reference: OTHER_REFERENCE })
  expect(await callOnce(site, view, 'feedUpdate', ['my-site', OTHER_REFERENCE])).toEqual({ ok: true, value: { owner: feed.owner, index: 1 } })
  expect(await questionGone(app)).toBe(true)

  const counts = await reading()
  expect(gained(start, counts, 'feedUpdates')).toEqual({ done: 2, declined: 1 })
  expect(gained(start, counts, 'sheet')).toEqual({ 'target-asked': 2 })
  expect(JSON.stringify(counts)).not.toContain(OTHER_REFERENCE)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:swarm-code-feed-writes-are-bounded] makes no more feeds than a site may have and writes no more to them in a day than it may spend of one batch, and stamps nothing past either', async () => {
  const start = await reading()
  const { site, view } = await newSite('swarm-feed-bound')
  const manifests = node.posts('/feeds').length
  const updates = node.posts('/soc').length

  // The most feeds a site may have are made, and the next label is refused with no key and no manifest.
  const labels = Array.from({ length: MAX_FEEDS_PER_CALLER + 1 }, (_, i) => `feed-${String(i)}`)
  const made = await runCode(site, view, FEEDS, labels.map((label) => ({ fn: 'feedCreate', args: [label] })))
  expect(made.steps.map((step) => step.ok)).toEqual([...Array.from({ length: MAX_FEEDS_PER_CALLER }, () => true), false])
  expect(made.steps.at(-1)).toEqual({ ok: false, code: 'unavailable' })
  expect(node.posts('/feeds')).toHaveLength(manifests + MAX_FEEDS_PER_CALLER)

  // What is left of the day's writes is spent on updates (the reference is asked about once), and the one after it stamps nothing.
  const room = MAX_FEED_WRITES_PER_DAY - MAX_FEEDS_PER_CALLER
  await callAnswering(site, view, 'feedUpdate', ['feed-0', OTHER_REFERENCE], 'Point the feed')
  const written = await runCode(site, view, FEEDS, Array.from({ length: room }, () => ({ fn: 'feedUpdate', args: ['feed-0', OTHER_REFERENCE] })))
  expect(written.steps.slice(0, room - 1).every((step) => step.ok)).toBe(true)
  expect(written.steps.at(-1)).toEqual({ ok: false, code: 'unavailable' })
  expect(node.posts('/soc')).toHaveLength(updates + room)

  const counts = await reading()
  expect(gained(start, counts, 'feedCreates')).toEqual({ done: MAX_FEEDS_PER_CALLER, bounded: 1 })
  expect(gained(start, counts, 'feedUpdates')).toEqual({ done: room, bounded: 1 })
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
    expect((await callAnswering(site, opened.view, 'feedUpdate', ['kept', OTHER_REFERENCE], 'Point the feed', FEEDS, first.app)).outcome).toMatchObject({ ok: true })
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
    expect((await callAnswering(site as AppServer, view, 'feedUpdate', ['kept', 'ab'.repeat(32)], 'Point the feed', FEEDS, second.app)).outcome).toEqual({ ok: true, value: { owner, index: 1 } })
    expect(await updateAt(owner, topic, 1n)).toEqual({ reference: 'ab'.repeat(32) })
    expect(gained(before, await reading(second.app), 'indexes')).toEqual({ kept: 1 })
    expect(node.seen.filter((each) => each.path.startsWith('/chunks/') || each.path.startsWith('/feeds/')).filter((each) => each.method === 'GET')).toEqual([])
  } finally {
    await closeElectron(second.app)
  }
}, QA_TEST_TIMEOUT_MS * 2)
