// Publishing through a Swarm node the person runs, from a real page in the real shell against a stand-in for a Bee API that keeps what it is given and
// records every request with its headers. The person names the node on the Swarm package page, and the browser asks it whether it is a Bee node before
// it keeps the address: a server that answers as something else is refused in words, and a node in restricted mode is asked for its token, which is sealed
// and reaches the node only as a header. With the person's node chosen, a kept site is scanned, the sheet names their node, Publish uploads there under
// their batch and the upload is read back, and a feed made and updated through it is signed by the key the browser holds. The browser's own node is not
// asked for any of it, and a page cannot reach the person's node.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/swarm/e2e/e2e-swarm-own-node.test.ts
import { createServer } from 'node:http'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { buildSite } from '../../../../test/apps/swarm-gateway/encode.mjs'
import type { SwarmPublishingReading } from '../../../main/diagnostics/publishing-stated.js'
import { feedUpdateAddress, verifySoc } from '../../../protocols/swarm/chunk.js'
import { assertNoElectronSurvivors, closeElectron, profileDirOf } from '../../../../test/support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, questionGone, readQuestion, stubNativeDialogs, waitQuestion } from '../../../../test/support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../../../../test/support/qa-helpers.js'
import { clickAddressBarRetrying } from '../../../../test/support/e2e-helpers.js'
import { findViewShowing, waitFor, waitForTab } from '../../../../test/support/smoke-helpers.mjs'
import { openPackagePage } from '../../../../test/support/package-gui-support.js'
import { openSite, runCode, verifierListening } from '../../../../test/integrations/code-support.js'
import type { AppServer, StepOutcome } from '../../../../test/integrations/code-support.js'
import { BATCH, closeKeeping, GRANTS, keepFolder, startWorld } from '../../../../test/integrations/swarm-publish-support.js'
import type { World } from '../../../../test/integrations/swarm-publish-support.js'
import { bytesOfTar, choose, nameNode, OWN_BATCH, OWN_TOKEN, startImpostor, startOwnBee } from '../../../../test/integrations/swarm-own-node-support.js'
import type { Impostor, OwnBee } from '../../../../test/integrations/swarm-own-node-support.js'

const CODE = 'SWARM_0_2'
const GOOD = { 'index.html': '<!doctype html><title>garden</title><body>tomatoes in May</body>', 'style.css': 'body { color: #123 }' }
const REFERENCE = /^[0-9a-f]{64}$/
const NEXT_REFERENCE = 'ab'.repeat(32)

let app: ElectronApplication
let chrome: Page
let world: World
let bee: OwnBee
let impostor: Impostor
const servers: AppServer[] = []

beforeAll(async () => {
  world = await startWorld()
  bee = await startOwnBee({ token: OWN_TOKEN })
  impostor = await startImpostor()
  const launched = await launchShell({ env: world.env })
  app = launched.app
  chrome = launched.chrome
  await stubNativeDialogs(app)
  expect(await verifierListening(app)).toBe(true)
}, 120_000)

afterAll(async () => {
  await app.close().catch(() => {})
  await Promise.all(servers.map(async (server) => { await server.close() }))
  await Promise.all([world.close(), bee.close(), impostor.close()])
  expect(await assertNoElectronSurvivors()).toEqual([])
})

async function reading (target: ElectronApplication = app): Promise<SwarmPublishingReading> {
  return await target.evaluate(() => globalThis.__orivonDevSwarmPublisher?.stats.reading()) as SwarmPublishingReading
}

async function keyHeld (caller: string, label: string): Promise<string> {
  return await app.evaluate(async (_electron, [who, name]) => {
    const found = await globalThis.__orivonDevSwarmPublisher?.feeds.find(who as string, name as string)
    return found?.state === 'ok' ? Buffer.from(found.record.key).toString('hex') : ''
  }, [caller, label])
}

const stepOf = (run: { steps: readonly StepOutcome[] }): StepOutcome => run.steps[0] as StepOutcome

async function callOnce (site: AppServer, view: Page, fn: string, args: unknown[] = []): Promise<StepOutcome> {
  return stepOf(await runCode(site, view, CODE, [{ fn, args }]))
}

async function callAnswering (site: AppServer, view: Page, fn: string, args: unknown[], label: string): Promise<{ said: Awaited<ReturnType<typeof readQuestion>>, outcome: StepOutcome }> {
  const pending = callOnce(site, view, fn, args)
  const said = await readQuestion(await waitQuestion(app))
  await answerQuestion(app, label)
  return { said, outcome: await pending }
}

async function newSite (id: string): Promise<{ site: AppServer, view: Page }> {
  const opened = await openSite(app, chrome, id, GRANTS)
  servers.push(opened.site)
  return opened
}

const textOf = async (page: Page, selector: string): Promise<string> => (await page.locator(selector).first().textContent()) ?? ''
const pressed = async (page: Page, selector: string): Promise<boolean> => (await page.locator(selector).getAttribute('aria-pressed')) === 'true'

it('[app:swarm-own-node-named-in-settings] checks that what answers at the address is a Swarm node before keeping it, refuses something else in words, asks a node in restricted mode for its token, and keeps the token sealed', async () => {
  const settings = await openPackagePage(app, chrome, 'orivon.swarm')
  await settings.waitForSelector('#own-node-state')
  expect(await textOf(settings, '#own-node-state')).toMatch(/No node of yours is named/)
  expect(await pressed(settings, '#own-node-use-builtin')).toBe(true)
  expect(await settings.locator('#own-node-use-own').isDisabled()).toBe(true)

  // Something answers, but it is a page of html: nothing is kept, and the person is told so.
  expect(await nameNode(settings, impostor.origin)).toMatch(/not as a Swarm node/)
  expect(await textOf(settings, '#own-node-state')).toMatch(/No node of yours is named/)
  expect(impostor.seen).toEqual(['GET /health'])

  // Nothing answers at that address.
  const silent = createServer()
  const silentPort = await new Promise<number>((resolve, reject) => { silent.once('error', reject); silent.listen(0, '127.0.0.1', () => { resolve((silent.address() as AddressInfo).port) }) })
  await new Promise<void>((resolve) => { silent.close(() => { resolve() }) })
  expect(await nameNode(settings, `http://127.0.0.1:${String(silentPort)}`)).toMatch(/Nothing answered/)

  // An address the rule refuses is refused as written, with no request.
  const before = bee.seen.length
  expect(await nameNode(settings, 'http://bee.example.com')).toMatch(/https/)
  expect(await nameNode(settings, `${bee.origin}/key-9f2c7a1e`)).toMatch(/without a path/)
  expect(bee.seen.length).toBe(before)

  // A node in restricted mode asks for a token: without one, and with a wrong one, nothing is kept.
  expect(await nameNode(settings, bee.origin)).toMatch(/asked for a token/)
  expect(await nameNode(settings, bee.origin, 'tok-wrong0000000')).toMatch(/asked for a token/)
  expect(await textOf(settings, '#own-node-state')).toMatch(/No node of yours is named/)
  expect(bee.seen.every((each) => each.path === '/health' || each.path === '/stamps')).toBe(true)

  // With the right token the node is kept; the token box is empty again and says one is kept.
  const kept = await nameNode(settings, bee.origin, OWN_TOKEN)
  expect(kept).toMatch(/answered as a Swarm node/)
  expect(await textOf(settings, '#own-node-state')).toMatch(/answered as a Swarm node/)
  // The sentence is on the row once: the message under the buttons does not repeat the state line.
  expect(((await textOf(settings, '#row-swarm-own-node')).match(/answered as a Swarm node/g) ?? []).length).toBe(1)
  expect(await settings.locator('#own-node-message').count()).toBe(0)
  expect(await settings.locator('#own-node-token').inputValue()).toBe('')
  expect(await settings.locator('#own-node-address').inputValue()).toBe(bee.origin)
  expect(await textOf(settings, '#row-swarm-own-node')).toMatch(/A token is kept for this node/)
  expect(await settings.locator('#own-node-use-own').isDisabled()).toBe(false)
  expect(await pressed(settings, '#own-node-use-builtin')).toBe(true)
  expect(await settings.locator('#row-swarm-own-node').innerHTML()).not.toContain(OWN_TOKEN)

  // The token reached the node as the header of a request and nowhere else; the browser's own files hold it only sealed.
  const withToken = bee.seen.filter((each) => each.headers.authorization === `Bearer ${OWN_TOKEN}`)
  expect(withToken.map((each) => each.path)).toEqual(['/health', '/stamps'])
  for (const each of bee.seen) expect(`${each.path}?${each.query.toString()} ${each.body.toString('utf8')}`).not.toContain(OWN_TOKEN)
  const profile = profileDirOf(app) ?? ''
  expect(readFileSync(join(profile, 'swarm-own-node.json'), 'utf8')).toContain(bee.origin)
  expect(readFileSync(join(profile, 'swarm-own-node.json'), 'utf8')).not.toContain(OWN_TOKEN)
  expect(readFileSync(join(profile, 'swarm-own-node-token.json'), 'utf8')).not.toContain(OWN_TOKEN)

  // The report counts the checks by how they ended and says which node publishes, and holds no address or token.
  const counts = await reading()
  expect(counts.ownNode).toMatchObject({ chosen: 'builtin', lastCheck: 'ok', checks: { ok: 1, 'not-a-node': 1, unreachable: 1, address: 2, token: 2 } })
  expect(JSON.stringify(counts)).not.toMatch(new RegExp(`${OWN_TOKEN}|127\\.0\\.0\\.1|${bee.port}`))
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

/** The update chunk the node was handed for update `index` of (owner, topic), checked as a reader would, and the reference it carries. */
async function updateAt (chunks: Map<string, Uint8Array>, owner: string, topic: string, index: bigint): Promise<{ reference: string } | undefined> {
  const address = feedUpdateAddress(owner, topic, index)
  const chunk = chunks.get(address)
  const verified = chunk === undefined ? undefined : await verifySoc(address, chunk)
  if (verified === undefined || verified.owner !== owner) return undefined
  return { reference: Buffer.from(verified.wrapped.subarray(16, 48)).toString('hex') }
}

type Made = { owner: string, topic: string, manifest: string, sealed: boolean }

it('[app:swarm-own-node-publishes] uploads a kept site through the node the person chose, under their batch, after a sheet that names that node, reads it back, and signs the feed updates with the browser\'s key; the browser\'s own node is asked for none of it, and the same feed is updated from either', async () => {
  const settings = await openPackagePage(app, chrome, 'orivon.swarm')
  await settings.waitForSelector('#own-node-state')
  await choose(settings, 'own')
  const start = await reading()
  expect(start.ownNode.chosen).toBe('own')
  const ownBzz = bee.posts('/bzz').length

  const { site, view } = await newSite('swarm-own-node')
  const cid = await keepFolder(site, view, GOOD)
  const asking = callOnce(site, view, 'upload', [cid])
  const said = await readQuestion(await waitQuestion(app))
  expect(said.title).toBe('Publish this site to Swarm?')
  expect(said.message).toContain(`through your own Swarm node at ${bee.origin}`)
  expect(said.message).toMatch(/storage on your node/)
  expect(said.facts.some((fact) => /cannot be taken back/.test(fact))).toBe(true)
  expect(bee.posts('/bzz')).toHaveLength(ownBzz)
  await answerQuestion(app, 'Publish')

  const done = await asking
  expect(done).toMatchObject({ ok: true, value: { verdict: 'ok', reference: expect.stringMatching(REFERENCE), files: 2 } })
  const uploads = bee.posts('/bzz')
  expect(uploads).toHaveLength(ownBzz + 1)
  const sent = uploads.at(-1)
  expect(sent?.headers['swarm-postage-batch-id']).toBe(OWN_BATCH)
  expect(sent?.headers['swarm-collection']).toBe('true')
  expect(sent?.headers.authorization).toBe(`Bearer ${OWN_TOKEN}`)
  expect(Object.fromEntries(Object.entries(bytesOfTar(sent?.body ?? new Uint8Array())).map(([path, bytes]) => [path, Buffer.from(bytes).toString('utf8')]))).toEqual(GOOD)
  // The reference is that of a manifest an independent encoder makes of exactly the folder, and the browser read the files back from the node to know it.
  expect((done as { value: { reference: string } }).value.reference).toBe(buildSite(GOOD, new Map()))
  expect(bee.gets('/chunks/').length).toBeGreaterThan(0)
  expect(world.node.posts('/bzz')).toHaveLength(0)
  const uploaded = await reading()
  expect(uploaded.ownNode.uploads).toMatchObject({ done: 1 })
  expect(uploaded.ownNode.readBacks).toMatchObject({ verified: 1 })

  // Settings says it went through their node, with no reference or content id.
  const listing = await openPackagePage(app, chrome, 'orivon.swarm')
  await listing.waitForSelector('#storage-uploads li')
  const row = await textOf(listing, '#storage-uploads')
  expect(row).toMatch(/Published to Swarm through your own node/)
  expect(row).not.toContain(cid)
  expect(row).not.toContain((done as { value: { reference: string } }).value.reference)

  // A feed is made on their node, under their batch, and each update is signed by the key the browser holds, at the address a reader looks for it.
  const feeding = await visit(app, chrome, `${site.origin}/`)
  const made = await callOnce(site, feeding, 'feedCreate', ['my-site'])
  expect(made).toMatchObject({ ok: true, value: { owner: expect.stringMatching(/^[0-9a-f]{40}$/), topic: expect.stringMatching(REFERENCE), sealed: true } })
  const feed = (made as { value: Made }).value
  expect(bee.posts('/feeds').at(-1)?.path).toBe(`/feeds/${feed.owner}/${feed.topic}`)
  expect(bee.posts('/feeds').at(-1)?.headers['swarm-postage-batch-id']).toBe(OWN_BATCH)
  // The first update points at the folder the page just uploaded, which needs no question; the second at a reference it did not upload, which asks.
  const uploadedReference = (done as { value: { reference: string } }).value.reference
  expect(await callOnce(site, feeding, 'feedUpdate', ['my-site', uploadedReference])).toEqual({ ok: true, value: { owner: feed.owner, index: 0 } })
  expect(await updateAt(bee.chunks, feed.owner, feed.topic, 0n)).toEqual({ reference: uploadedReference })
  const socs = bee.posts('/soc')
  expect(socs).toHaveLength(1)
  expect(socs[0]?.path.startsWith(`/soc/${feed.owner}/`)).toBe(true)
  expect(socs[0]?.headers['swarm-postage-batch-id']).toBe(OWN_BATCH)
  const held = await keyHeld(site.origin, 'my-site')
  expect(held).toMatch(REFERENCE)
  for (const each of bee.seen) expect(`${each.path}?${each.query.toString()} ${each.body.toString('hex')}`).not.toContain(held)
  expect(world.node.posts('/feeds')).toHaveLength(0)
  expect(world.node.posts('/soc')).toHaveLength(0)

  // The same feed is updated from either node: the key and the label make it, not the node.
  await choose(await openPackagePage(app, chrome, 'orivon.swarm'), 'builtin')
  // An address no other tab shows, so the page found is the one in front: a sheet for a tab behind waits for its tab.
  const again = await visit(app, chrome, `${site.origin}/?again`)
  expect(await callOnce(site, again, 'feedCreate', ['my-site'])).toEqual({ ok: true, value: feed })
  const pointed = await callAnswering(site, again, 'feedUpdate', ['my-site', NEXT_REFERENCE], 'Point the feed')
  expect(pointed.said.title).toBe('Point this feed at something not uploaded here?')
  expect(pointed.outcome).toEqual({ ok: true, value: { owner: feed.owner, index: 1 } })
  expect(world.node.posts('/soc')).toHaveLength(1)
  expect(world.node.posts('/soc')[0]?.path.startsWith(`/soc/${feed.owner}/`)).toBe(true)
  expect(world.node.posts('/soc')[0]?.headers['swarm-postage-batch-id']).toBe(BATCH)
  expect(await updateAt(world.node.chunks, feed.owner, feed.topic, 1n)).toEqual({ reference: NEXT_REFERENCE })
  expect(bee.posts('/soc')).toHaveLength(1)

  const counts = await reading()
  expect(counts.ownNode).toMatchObject({ uploads: { done: 1 }, feedCreates: { done: 1 }, feedUpdates: { done: 1 } })
  expect(counts.feedUpdates).toMatchObject({ done: 2 })
  expect(JSON.stringify(counts)).not.toMatch(new RegExp(`${feed.owner}|${held}|${OWN_TOKEN}|${bee.port}|bafy|bafk`))
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:swarm-own-node-answers-are-not-believed] tells the page the upload failed, and Settings why, when the node holds something other than what it was given, sends nothing while the node says it is not ready, and says in words when it refuses the token', async () => {
  const settings = await openPackagePage(app, chrome, 'orivon.swarm')
  await settings.waitForSelector('#own-node-state')
  await choose(settings, 'own')
  const { site, view } = await newSite('swarm-own-node-lies')
  const cid = await keepFolder(site, view, { 'index.html': '<!doctype html><title>second</title>' })
  const start = await reading()

  // The node answers with the reference of another folder it really holds: the browser reads the folder back, finds the file it sent is not in it, and does not pass the reference on.
  bee.lie = buildSite(GOOD, bee.chunks) as string
  try {
    const lied = await callAnswering(site, view, 'upload', [cid], 'Publish')
    expect(lied.outcome).toEqual({ ok: false, code: 'unavailable' })
  } finally {
    bee.lie = undefined
  }
  const after = await reading()
  expect(after.ownNode.uploads['failed']).toBe((start.ownNode.uploads['failed'] ?? 0) + 1)
  expect(after.ownNode.readBacks['mismatch']).toBe((start.ownNode.readBacks['mismatch'] ?? 0) + 1)

  // A node that is not ready is not sent anything.
  bee.ready = false
  const sentBefore = bee.posts('/bzz').length
  try {
    expect(await callOnce(site, view, 'upload', [cid])).toEqual({ ok: false, code: 'unavailable' })
  } finally {
    bee.ready = true
  }
  expect(bee.posts('/bzz')).toHaveLength(sentBefore)

  // With no token the node would refuse: the page is told it is unavailable, in words about the node, and nothing else is tried.
  const token = bee.token
  bee.token = 'a-token-the-browser-was-not-given'
  try {
    const refused = callOnce(site, view, 'batches')
    expect(await refused).toEqual({ ok: false, code: 'unavailable' })
  } finally {
    bee.token = token
  }
  expect(world.node.posts('/bzz')).toHaveLength(0)

  // The folder the node got wrong is not listed as published, and no reference of the node's is shown.
  const listing = await openPackagePage(app, chrome, 'orivon.swarm')
  await listing.waitForSelector('#storage-uploads li')
  const rows = await listing.locator('#storage-uploads li').allTextContents()
  expect(rows.filter((each) => /Published/.test(each))).toHaveLength(1)
  expect(rows.join('\n')).not.toContain('ee'.repeat(32))
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

const listen = async (server: Server): Promise<number> => {
  await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) })
  return (server.address() as AddressInfo).port
}

it('[app:swarm-own-node-closed-to-pages] gives a page no way to the node the person named: its request to the node\'s port is cancelled before it connects, by any spelling of this computer', async () => {
  const pageServer = createServer((_request, response) => { response.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><title>own node fixture</title><body>page</body>') })
  const control = createServer((_request, response) => { response.writeHead(200, { 'access-control-allow-origin': '*', 'content-type': 'text/plain' }).end('ok') })
  try {
    const pagePort = await listen(pageServer)
    const controlPort = await listen(control)
    await clickAddressBarRetrying(chrome, `http://127.0.0.1:${String(pagePort)}/`)
    expect((await waitForTab(chrome, { title: 'own node fixture' })).ok).toBe(true)
    const view = findViewShowing(app, chrome, `http://127.0.0.1:${String(pagePort)}/`)
    if (view === undefined) throw new Error('no view shows the fixture page')
    const attempt = async (url: string, method: string, headers: Record<string, string> = {}): Promise<'answered' | 'failed'> => await view.evaluate(async ([target, verb, extra]: [string, string, Record<string, string>]) => {
      try {
        await fetch(target, { method: verb, mode: 'no-cors', cache: 'no-store', headers: extra, ...(verb === 'POST' ? { body: 'x' } : {}) })
        return 'answered'
      } catch {
        return 'failed'
      }
    }, [url, method, headers])
    const seenBefore = bee.seen.length
    const toControl = await attempt(`http://127.0.0.1:${String(controlPort)}/page`, 'GET')
    const routes = {
      health: await attempt(`${bee.origin}/health`, 'GET'),
      bzz: await attempt(`${bee.origin}/bzz`, 'POST'),
      stamps: await attempt(`${bee.origin}/stamps`, 'GET', { authorization: `Bearer ${OWN_TOKEN}` }),
      byName: await attempt(`http://localhost:${String(bee.port)}/health`, 'GET'),
      byMapped: await attempt(`http://[::ffff:7f00:1]:${String(bee.port)}/health`, 'GET')
    }
    await new Promise((resolve) => setTimeout(resolve, 500))
    expect(toControl).toBe('answered')
    expect(routes).toEqual({ health: 'failed', bzz: 'failed', stamps: 'failed', byName: 'failed', byMapped: 'failed' })
    expect(bee.seen.length).toBe(seenBefore)
  } finally {
    pageServer.close()
    control.close()
  }
}, QA_TEST_TIMEOUT_MS)

it('[app:swarm-own-node-named-in-settings] keeps the node, the choice and the sealed token across a restart, asks nothing of the node until the person does, and forgets all of it when told to', async () => {
  const profile = await closeKeeping({ app, chrome })
  const second = await launchShell({ reuseProfile: profile, env: world.env })
  try {
    expect(await verifierListening(second.app)).toBe(true)
    const before = bee.seen.length
    const settings = await openPackagePage(second.app, second.chrome, 'orivon.swarm')
    await settings.waitForSelector('#own-node-state')
    expect(await textOf(settings, '#own-node-state')).toMatch(/has not been asked since Orivon started/)
    expect(await settings.locator('#own-node-address').inputValue()).toBe(bee.origin)
    expect(await pressed(settings, '#own-node-use-own')).toBe(true)
    expect(await textOf(settings, '#row-swarm-own-node')).toMatch(/A token is kept for this node/)
    expect(bee.seen.length).toBe(before)

    // The token kept before reaches the node again with the box left empty.
    expect(await nameNode(settings, bee.origin)).toMatch(/answered as a Swarm node/)
    expect(bee.seen.slice(before).map((each) => each.headers.authorization)).toEqual([`Bearer ${OWN_TOKEN}`, `Bearer ${OWN_TOKEN}`])

    // Forgetting returns to the browser's own node and takes the token with it.
    await settings.locator('#own-node-forget').click()
    await settings.waitForFunction(() => /No node of yours is named/.test(document.querySelector('#own-node-state')?.textContent ?? ''))
    expect(await pressed(settings, '#own-node-use-builtin')).toBe(true)
    expect(readFileSync(join(profile, 'swarm-own-node.json'), 'utf8')).not.toContain(bee.origin)
    expect(await nameNode(settings, bee.origin)).toMatch(/asked for a token/)
  } finally {
    await closeElectron(second.app)
  }
}, QA_TEST_TIMEOUT_MS * 2)
