// Publishing through a Swarm node the person runs, from a real page in the real shell against a stand-in for a Bee API that keeps what it is given and records every request with its headers.
// The person names the node on the Swarm package page and the Swarm node's page keeps it (its address and choice in the page's own storage, its token sealed by the page's secrets): the page
// asks the node whether it is a Bee node before it keeps the address, a server that answers as something else is refused in words, and a node in restricted mode is asked for its token,
// which reaches that node only as a header. An address the page holds no grant for is asked about at its first dial, and a No sends nothing. With the person's node chosen, a staged
// folder is uploaded to it after the gate's yes, under their batch, and read back from it; the browser's own node is not asked for any of it, nothing is sent to the node while it is not
// chosen, and a page cannot reach the person's node.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/swarm/e2e/e2e-swarm-own-node.test.ts
import { createServer } from 'node:http'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { buildSite } from '../../../../test/apps/swarm-gateway/encode.mjs'
import { swarmCounts } from './swarm-report-support.js'
import type { SwarmCountsReading } from './swarm-report-support.js'
import { assertNoElectronSurvivors, closeElectron, profileDirOf } from '../../../../test/support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, questionGone, readQuestion, stubNativeDialogs, waitQuestion } from '../../../../test/support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../../../../test/support/qa-helpers.js'
import { clickAddressBarRetrying } from '../../../../test/support/e2e-helpers.js'
import { findViewShowing, waitForTab } from '../../../../test/support/smoke-helpers.mjs'
import { openSite, runCode, useAnswersOnce, verifierListening } from '../../../../test/integrations/code-support.js'
import type { AppServer, StepOutcome } from '../../../../test/integrations/code-support.js'
import { closeKeeping, filesOfTar, GRANTS_NEW as GRANTS, stageFolder, startPageWorld } from '../../../../test/integrations/swarm-publish-support.js'
import type { World } from '../../../../test/integrations/swarm-publish-support.js'
import { choose, nameNode, nameNodeAsking, openOwnNodeRow, OWN_BATCH, OWN_TOKEN, startImpostor, startOwnBee } from '../../../../test/integrations/swarm-own-node-support.js'
import type { Impostor, OwnBee } from '../../../../test/integrations/swarm-own-node-support.js'
import { inNodePage, openSwarmPage } from './swarm-node-page.test-helpers.js'

const FEEDS = 'SWARM_0_2'
const UPLOADS = 'SWARM_0_4'
const GOOD = { 'index.html': '<!doctype html><title>garden</title><body>tomatoes in May</body>', 'style.css': 'body { color: #123 }' }
const REFERENCE = /^[0-9a-f]{64}$/

let app: ElectronApplication
let chrome: Page
let world: World
let bee: OwnBee
let impostor: Impostor
const servers: AppServer[] = []

beforeAll(async () => {
  world = await startPageWorld()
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

async function reading (expected?: Parameters<typeof swarmCounts>[2]): Promise<SwarmCountsReading> {
  return await swarmCounts(app, chrome, expected)
}

/** What the Swarm node's page keeps in its own storage: the setting of the node named, and everything else it holds there as one text, to read a token's absence from. */
async function pageStorage (target: ElectronApplication = app): Promise<{ own: string | null, all: string } | undefined> {
  return await inNodePage<{ own: string | null, all: string }>(target, "({ own: localStorage.getItem('own-node'), all: JSON.stringify(Object.fromEntries(Object.entries(localStorage))) })")
}

/** The page's whole storage as text: its local storage and every record of its databases, so a secret kept in either is found. */
async function everythingThePageKeeps (target: ElectronApplication = app): Promise<string> {
  const text = await inNodePage<string>(target, `(async () => {
    const out = [JSON.stringify(Object.fromEntries(Object.entries(localStorage)))]
    for (const { name } of await indexedDB.databases()) {
      const db = await new Promise((resolve, reject) => { const open = indexedDB.open(name); open.onsuccess = () => resolve(open.result); open.onerror = () => reject(open.error) })
      for (const store of Array.from(db.objectStoreNames)) {
        const rows = await new Promise((resolve, reject) => { const get = db.transaction(store).objectStore(store).getAll(); get.onsuccess = () => resolve(get.result); get.onerror = () => reject(get.error) })
        out.push(JSON.stringify(rows, (_key, value) => value instanceof Uint8Array || value instanceof ArrayBuffer ? Array.from(new Uint8Array(value)).join(',') : value))
      }
      db.close()
    }
    return out.join('\\n')
  })()`)
  return text ?? ''
}

/** One call of a page's handle, with nothing in front of the person; a refusal's words come back too. */
async function callOnce (site: AppServer, view: Page, fn: string, args: unknown[] = [], code = UPLOADS): Promise<StepOutcome> {
  return (await runCode(site, view, code, [{ fn, args }], { words: code === UPLOADS })).steps[0] as StepOutcome
}

/** Calls `fn` and answers the sheet it raises with the button labelled `label`; returns what the sheet said and what the page was told. */
async function callAnswering (site: AppServer, view: Page, fn: string, args: unknown[], label: string, code = UPLOADS): Promise<{ said: Awaited<ReturnType<typeof readQuestion>>, outcome: StepOutcome }> {
  const pending = callOnce(site, view, fn, args, code)
  const said = await readQuestion(await waitQuestion(app))
  await answerQuestion(app, label)
  return { said, outcome: await pending }
}

/** An upload of the staged folder `id`, with the person's yes given on the gate's sheet. */
async function uploadAllowed (site: AppServer, view: Page, id: string): Promise<StepOutcome> {
  return (await callAnswering(site, view, 'upload', [id], 'Allow')).outcome
}

async function newSite (id: string): Promise<{ site: AppServer, view: Page }> {
  const opened = await openSite(app, chrome, id, GRANTS)
  servers.push(opened.site)
  expect(await useAnswersOnce(opened.site, opened.view, UPLOADS, ['publish'])).toBe(true)
  return opened
}

const textOf = async (page: Page, selector: string): Promise<string> => (await page.locator(selector).first().textContent()) ?? ''
const pressed = async (page: Page, selector: string): Promise<boolean> => (await page.locator(selector).getAttribute('aria-pressed')) === 'true'
const refusedWords = (outcome: StepOutcome): string => outcome.ok ? '' : outcome.message ?? ''

it('[app:swarm-own-node-named-in-settings] checks that what answers at the address is a Swarm node before keeping it, refuses something else in words, asks a node in restricted mode for its token, asks the person at the first dial of an address and sends nothing on a No, and keeps the token sealed in the page', async () => {
  const settings = await openOwnNodeRow(app, chrome)
  expect(await textOf(settings, '#own-node-state')).toMatch(/No node of yours is named/)
  expect(await pressed(settings, '#own-node-use-builtin')).toBe(true)
  expect(await settings.locator('#own-node-use-own').isDisabled()).toBe(true)

  // Something answers, but it is a page of html: the person is asked about its address first, and then nothing is kept and the person is told so.
  const asked = await nameNodeAsking(app, settings, impostor.origin)
  expect(asked.said).toMatchObject({ origin: 'swarm.orivon.eth', message: `⚠ Connect to 127.0.0.1 on port ${new URL(impostor.origin).port}`, buttons: ['Deny', 'Allow'], warning: true, risks: ['High'] })
  expect(asked.said.detail).toContain('It is asking now, while it runs. Allowing adds this one address and nothing else.')
  expect(asked.words).toMatch(/not as a Swarm node/)
  expect(await textOf(settings, '#own-node-state')).toMatch(/No node of yours is named/)
  expect(impostor.seen).toEqual(['GET /health'])

  // Nothing answers at that address.
  const silent = createServer()
  const silentPort = await new Promise<number>((resolve, reject) => { silent.once('error', reject); silent.listen(0, '127.0.0.1', () => { resolve((silent.address() as AddressInfo).port) }) })
  await new Promise<void>((resolve) => { silent.close(() => { resolve() }) })
  expect((await nameNodeAsking(app, settings, `http://127.0.0.1:${String(silentPort)}`)).words).toMatch(/Nothing answered/)

  // An address the rule refuses is refused as written, with no request and no question.
  const before = bee.seen.length
  expect(await nameNode(settings, 'http://bee.example.com')).toMatch(/https/)
  expect(await nameNode(settings, `${bee.origin}/key-9f2c7a1e`)).toMatch(/without a path/)
  expect(bee.seen.length).toBe(before)
  expect(await questionGone(app)).toBe(true)

  // The person says No to an address the page holds nothing for: nothing reaches it, nothing is kept, and the same address is not asked about again in this run.
  const refused = await startOwnBee()
  try {
    const denied = await nameNodeAsking(app, settings, refused.origin, '', 'Deny')
    expect(denied.words).not.toMatch(/answered as a Swarm node/)
    expect(await textOf(settings, '#own-node-state')).toMatch(/No node of yours is named/)
    expect(await nameNode(settings, refused.origin)).not.toMatch(/answered as a Swarm node/)
    expect(await questionGone(app)).toBe(true)
    expect(refused.seen).toEqual([])
  } finally {
    await refused.close()
  }

  // A node in restricted mode asks for a token: without one, and with a wrong one, nothing is kept.
  expect((await nameNodeAsking(app, settings, bee.origin)).words).toMatch(/asked for a token/)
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

  // The token reached the node as the header of a request and nowhere else: not in a path, a query or a body, and not to the other server the person pointed the page at.
  const withToken = bee.seen.filter((each) => each.headers.authorization === `Bearer ${OWN_TOKEN}`)
  expect(withToken.map((each) => each.path)).toEqual(['/health', '/stamps'])
  for (const each of bee.seen) expect(`${each.path}?${each.query.toString()} ${each.body.toString('utf8')}`).not.toContain(OWN_TOKEN)
  expect(impostor.authorizations).toEqual([undefined])
  // A failed check of another address leaves the node kept before as it was, and the token is not carried to the other address.
  expect(await nameNode(settings, impostor.origin)).toMatch(/not as a Swarm node/)
  expect(impostor.authorizations).toEqual([undefined, undefined])
  expect(await textOf(settings, '#own-node-state')).toMatch(/answered as a Swarm node/)

  // The page keeps the address in its own storage and the token only sealed; the profile holds neither file of an earlier version.
  const storage = await pageStorage()
  expect(storage?.own).toContain(bee.origin)
  expect(await everythingThePageKeeps()).not.toContain(OWN_TOKEN)
  const profile = profileDirOf(app) ?? ''
  expect(existsSync(join(profile, 'swarm-own-node.json'))).toBe(false)
  expect(existsSync(join(profile, 'swarm-own-node-token.json'))).toBe(false)

  // The report counts the checks by how they ended (a silent address, and the one the person said No to, twice, are unreachable) and says which node publishes, and holds no address or token.
  const counts = await reading({ ownNode: { chosen: 'builtin', lastCheck: 'not-a-node', checks: { ok: 1, 'not-a-node': 2, unreachable: 3, address: 2, token: 2 } } })
  expect(counts.ownNode).toMatchObject({ chosen: 'builtin', lastCheck: 'not-a-node', checks: { ok: 1, 'not-a-node': 2, unreachable: 3, address: 2, token: 2 } })
  expect(counts.sectionText).not.toMatch(new RegExp(`${OWN_TOKEN}|127\\.0\\.0\\.1|${bee.port}`))
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:swarm-own-node-publishes] uploads a staged folder through the node the person chose, under their batch, after the gate\'s yes, reads it back, and sends nothing to that node while the browser\'s own node is chosen; the browser\'s own node is asked for none of it, and a feed is never made on a node the person did not choose', async () => {
  const settings = await openOwnNodeRow(app, chrome)
  await choose(settings, 'own')
  const start = await reading()
  expect(start.ownNode.chosen).toBe('own')
  const ownBzz = bee.posts('/bzz').length

  const { site, view } = await newSite('swarm-own-node')
  const staged = await stageFolder(site, view, GOOD)
  expect(bee.posts('/bzz'), 'staging sends no node anything').toHaveLength(ownBzz)

  // The gate asks in words of the standard before the Swarm node's page is asked to upload; neither node has heard anything.
  const asking = callOnce(site, view, 'upload', [staged.id])
  const said = await readQuestion(await waitQuestion(app))
  expect(said.title).toBe('Allow this?')
  expect(said.facts[0]).toBe('Standard: Swarm')
  expect(`${said.message} ${said.detail}`).toMatch(/Publish files to Swarm[\s\S]*cannot be taken back/)
  expect(bee.posts('/bzz')).toHaveLength(ownBzz)
  expect(world.node.posts('/bzz')).toHaveLength(0)
  await answerQuestion(app, 'Allow')

  const done = await asking
  expect(done).toMatchObject({ ok: true, value: { verdict: 'ok', reference: expect.stringMatching(REFERENCE), files: 2 } })
  const uploads = bee.posts('/bzz')
  expect(uploads).toHaveLength(ownBzz + 1)
  const sent = uploads.at(-1)
  expect(sent?.headers['swarm-postage-batch-id']).toBe(OWN_BATCH)
  expect(sent?.headers['swarm-collection']).toBe('true')
  expect(sent?.headers.authorization).toBe(`Bearer ${OWN_TOKEN}`)
  expect(filesOfTar(sent?.body ?? new Uint8Array())).toEqual(GOOD)
  // The reference is that of a manifest an independent encoder makes of exactly the folder, and the page read the files back from the node to know it.
  const reference = (done as { value: { reference: string } }).value.reference
  expect(reference).toBe(buildSite(GOOD, new Map()))
  expect(bee.gets('/chunks/').length).toBeGreaterThan(0)
  expect(world.node.posts('/bzz')).toHaveLength(0)
  const uploaded = await reading({ ownNode: { uploads: { done: 1 }, readBacks: { verified: 1 } } })
  expect(uploaded.ownNode.uploads).toMatchObject({ done: 1 })
  expect(uploaded.ownNode.readBacks).toMatchObject({ verified: 1 })

  // The Swarm package page says it went through their node, with no reference or content id.
  const listing = await openSwarmPage(app, chrome)
  await listing.waitForSelector('#storage-uploads li')
  const row = await textOf(listing, '#storage-uploads')
  expect(row).toMatch(/Published to Swarm through your own node/)
  expect(row).not.toContain(staged.id)
  expect(row).not.toContain(reference)

  // A feed is made on the node the person chose, after the person's yes at the gate, which asks at every creation: with their node chosen its manifest goes to their node, under their batch, and the browser's own node is sent nothing.
  // An address of its own: the question is drawn in the tab the call came from and waits for a tab that is not in front, so the call is made from the page in the tab that is.
  const feeding = await visit(app, chrome, `${site.origin}/?feeding`)
  expect((await callAnswering(site, feeding, 'feedCreate', ['my-site'], 'Allow', FEEDS)).outcome).toMatchObject({ ok: true })
  expect(bee.posts('/feeds')).toHaveLength(1)
  expect(world.node.posts('/feeds')).toHaveLength(0)

  // With the browser's own node chosen the same site's folder goes there and not to the person's node, which is sent nothing.
  await choose(await openOwnNodeRow(app, chrome), 'builtin')
  const again = await visit(app, chrome, `${site.origin}/?again`)
  const second = await stageFolder(site, again, { 'index.html': '<!doctype html><title>second</title>' })
  expect(await uploadAllowed(site, again, second.id)).toMatchObject({ ok: true, value: { verdict: 'ok' } })
  expect(world.node.posts('/bzz')).toHaveLength(1)
  expect(bee.posts('/bzz')).toHaveLength(ownBzz + 1)
  // A feed the person's node already holds is the same feed from either node, so a new label is made, and it goes to the browser's own node alone.
  expect((await callAnswering(site, again, 'feedCreate', ['my-other-site'], 'Allow', FEEDS)).outcome).toMatchObject({ ok: true })
  expect(world.node.posts('/feeds')).toHaveLength(1)
  expect(bee.posts('/feeds')).toHaveLength(1)

  const counts = await reading({ ownNode: { uploads: { done: 1 } } })
  expect(counts.ownNode).toMatchObject({ uploads: { done: 1 } })
  expect(counts.sectionText).not.toMatch(new RegExp(`${OWN_TOKEN}|${bee.port}|bafy|bafk|${reference}`))
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:swarm-own-node-answers-are-not-believed] tells the page the upload failed, and Settings why, when the node holds something other than what it was given, sends nothing while the node says it is not ready, and says in words when it refuses the token', async () => {
  const settings = await openOwnNodeRow(app, chrome)
  await choose(settings, 'own')
  const { site, view } = await newSite('swarm-own-node-lies')
  const folder = await stageFolder(site, view, { 'index.html': '<!doctype html><title>second</title>' })
  const start = await reading()

  // The node answers with the reference of another folder it really holds: the page reads the folder back, finds the file it sent is not in it, and does not pass the reference on.
  bee.lie = buildSite(GOOD, bee.chunks) as string
  try {
    const lied = await uploadAllowed(site, view, folder.id)
    expect(lied).toMatchObject({ ok: false, code: 'timeout' })
    expect(refusedWords(lied)).not.toContain(bee.lie)
  } finally {
    bee.lie = undefined
  }
  const after = await reading({ ownNode: { uploads: { failed: (start.ownNode.uploads['failed'] ?? 0) + 1 }, readBacks: { mismatch: (start.ownNode.readBacks['mismatch'] ?? 0) + 1 } } })
  expect(after.ownNode.uploads['failed']).toBe((start.ownNode.uploads['failed'] ?? 0) + 1)
  expect(after.ownNode.readBacks['mismatch']).toBe((start.ownNode.readBacks['mismatch'] ?? 0) + 1)

  // A node that is not ready is not sent anything. A staged folder is one upload and an id that began is never begun again, so each leg stages a folder of its own, and the gate asks the person for each call.
  const waiting = await stageFolder(site, view, { 'index.html': '<!doctype html><title>third</title>' })
  bee.ready = false
  const sentBefore = bee.posts('/bzz').length
  try {
    // Refused before anything is sent, so the site reads `unavailable`.
    expect(await uploadAllowed(site, view, waiting.id)).toMatchObject({ ok: false, code: 'unavailable' })
  } finally {
    bee.ready = true
  }
  expect(bee.posts('/bzz')).toHaveLength(sentBefore)

  // With a token the node does not accept the page is told so in words about the token, and nothing else is tried.
  const sealed = await stageFolder(site, view, { 'index.html': '<!doctype html><title>fourth</title>' })
  const token = bee.token
  bee.token = 'a-token-the-browser-was-not-given'
  try {
    const refused = await uploadAllowed(site, view, sealed.id)
    expect(refused).toMatchObject({ ok: false, code: 'unavailable' })
    expect(refusedWords(refused)).toMatch(/token/i)
  } finally {
    bee.token = token
  }
  expect(bee.posts('/bzz')).toHaveLength(sentBefore)
  expect(world.node.posts('/bzz')).toHaveLength(1)

  // The folder the node got wrong is not listed as published, and no reference of the node's is shown.
  const listing = await openSwarmPage(app, chrome)
  await listing.waitForSelector('#storage-uploads li')
  const rows = await listing.locator('#storage-uploads li').allTextContents()
  // The two folders of the test before, one through the person's node and one through the browser's, are the only ones listed as published.
  expect(rows.filter((each) => /Published/.test(each))).toHaveLength(2)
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
    const settings = await openOwnNodeRow(second.app, second.chrome)
    expect(await textOf(settings, '#own-node-state')).toMatch(/has not been asked since Orivon started/)
    expect(await settings.locator('#own-node-address').inputValue()).toBe(bee.origin)
    expect(await pressed(settings, '#own-node-use-own')).toBe(true)
    expect(await textOf(settings, '#row-swarm-own-node')).toMatch(/A token is kept for this node/)
    expect(bee.seen.length).toBe(before)

    // The token kept before reaches the node again with the box left empty.
    expect(await nameNode(settings, bee.origin)).toMatch(/answered as a Swarm node/)
    expect(bee.seen.slice(before).map((each) => each.headers.authorization)).toEqual([`Bearer ${OWN_TOKEN}`, `Bearer ${OWN_TOKEN}`])
    expect(existsSync(join(profile, 'swarm-own-node.json'))).toBe(false)
    expect(existsSync(join(profile, 'swarm-own-node-token.json'))).toBe(false)

    // Forgetting returns to the browser's own node and takes the token with it.
    await settings.locator('#own-node-forget').click()
    await settings.waitForFunction(() => /No node of yours is named/.test(document.querySelector('#own-node-state')?.textContent ?? ''))
    expect(await pressed(settings, '#own-node-use-builtin')).toBe(true)
    expect((await pageStorage(second.app))?.own ?? '').not.toContain(bee.origin)
    expect(await everythingThePageKeeps(second.app)).not.toContain(OWN_TOKEN)
    expect(await nameNode(settings, bee.origin)).toMatch(/asked for a token/)
  } finally {
    await closeElectron(second.app)
  }
}, QA_TEST_TIMEOUT_MS * 2)
