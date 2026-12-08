import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { SESSION_ONLY_STORAGE } from '../../../../../../main/keyring/seed-store.js'
import { createFakeKeyring } from '../../../../../../main/passwords/dev-password-storage.js'
import { createCredentialVault } from '../../../../../../main/standards/model-providers/credential-vault.js'
import { createConnectLedger } from '../../../../../../main/route/public-read/connection-watch.js'
import type { OwnNodePlace } from '../../../../../../main/sessions/own-node-place.js'
import { SwarmPublishStats } from '../../../../publisher/stats.js'
import { createOwnNode, TOKEN_ID } from '../service.js'
import type { OwnNodeDeps } from '../service.js'
import type { NodeFetch, Roads } from '../node-fetch.js'
import type { ReadRoad } from '../../../../../../main/route/public-read/proxy-road.js'
import { createOwnNodeStore } from '../store.js'
import { CHECK_WORDS, KEEP_WORDS, NODE_WORDS, STATE_WORDS, TOKEN_FORM_WORDS } from '../../../../publisher/own-node/words.js'

const LAN = 'http://192.168.1.20:1633'
const OTHER = 'http://192.168.1.21:1633'
const TOKEN = 'tok-9f2c7a1e5b3d'
const HEALTH = { status: 'ok', version: '2.5.0', apiVersion: '7.2.0' }
const json = (value: unknown, status = 200): Response => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } })

/** Where the answers of a node reached by its name are said to have connected, and the road their requests leave by. */
interface Connects { road: ReadRoad, reports: string | undefined }
interface Answers { health?: () => Response, readiness?: () => Response, any?: () => Response | Error }
interface Sent { readonly url: string, readonly authorization: string | null }

/** A Bee node that answers on every address, wants `wants` as its token when it is set, and records what it was sent. */
function world (): { roads: Roads, sent: Sent[], wants: { token?: string }, answer: Answers, connects: Connects } {
  const sent: Sent[] = []
  const wants: { token?: string } = {}
  const answer: Answers = {}
  const connects: Connects = { road: 'unjudged', reports: '93.184.216.34' }
  const ledger = createConnectLedger({ waitMs: 20 })
  const fetch: NodeFetch = async (url, init = {}) => {
    const authorization = new Headers(init.headers).get('authorization')
    sent.push({ url, authorization })
    ledger.reached(url, connects.reports)
    const forced = answer.any?.()
    if (forced instanceof Error) throw forced
    if (forced !== undefined) return forced
    if (wants.token !== undefined && authorization !== `Bearer ${wants.token}`) return new Response('{}', { status: 401 })
    const path = new URL(url).pathname
    if (path === '/health') return answer.health?.() ?? json(HEALTH)
    if (path === '/stamps') return json({ stamps: [] })
    if (path === '/readiness') return answer.readiness?.() ?? json({ status: 'ok' })
    return new Response('{}', { status: 404 })
  }
  const roads: Roads = { local: fetch, route: fetch, fence: () => ({ resolveHost: async () => ['93.184.216.34'] }), connections: { ledger, road: async () => connects.road } }
  return { roads, sent, wants, answer, connects }
}

let dir: string
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'orivon-own-node-')) })
afterEach(() => { rmSync(dir, { recursive: true, force: true }) })

function make (options: { file?: boolean, sealed?: boolean } = {}): { node: ReturnType<typeof createOwnNode>, lines: string[], stats: SwarmPublishStats, places: Array<OwnNodePlace | undefined>, w: ReturnType<typeof world>, deps: OwnNodeDeps, vaultPath: string, storePath: string } {
  const w = world()
  const lines: string[] = []
  const places: Array<OwnNodePlace | undefined> = []
  const vaultPath = join(dir, 'swarm-own-node-token.json')
  const storePath = join(dir, 'swarm-own-node.json')
  const vault = createCredentialVault({ path: vaultPath, storage: options.sealed === false ? SESSION_ONLY_STORAGE : createFakeKeyring() })
  const store = createOwnNodeStore(options.file === false ? undefined : storePath)
  const stats = new SwarmPublishStats((line) => { lines.push(line) }, () => store.read().chosen)
  const deps: OwnNodeDeps = { store, vault, roads: w.roads, uploadRoads: w.roads, stats, placed: (place) => { places.push(place) } }
  return { node: createOwnNode(deps), lines, stats, places, w, deps, vaultPath, storePath }
}

describe('naming a node', () => {
  it('keeps the address of a node that answers as a Bee node, and does not choose it', async () => {
    const { node, places } = make()
    const reply = await node.check({ url: `${LAN}/` })
    expect(reply).toMatchObject({ ok: true, words: STATE_WORDS.kept })
    expect(reply.view).toMatchObject({ named: true, url: LAN, shown: LAN, road: 'local', chosen: 'builtin', tokenKept: false, words: STATE_WORDS.kept })
    expect(node.handle()?.shown).toBe(LAN)
    expect(node.chosen()).toBe('builtin')
    expect(places.at(-1)).toEqual({ host: '192.168.1.20', port: 1633 })
  })

  it('keeps nothing for a node that does not answer as one, says so in words, and leaves what was kept as it was', async () => {
    const { node, w } = make()
    await node.check({ url: LAN })
    w.answer.health = () => new Response('<html>not a node</html>', { status: 200 })
    const reply = await node.check({ url: OTHER })
    expect(reply).toMatchObject({ ok: false, words: CHECK_WORDS['not-a-node'] })
    expect(reply.view.url).toBe(LAN)
    expect(node.handle()?.shown).toBe(LAN)
  })

  it('refuses an address the rule refuses, in the rule\'s words, and asks nothing', async () => {
    const { node, w } = make()
    const reply = await node.check({ url: 'http://bee.example.com' })
    expect(reply.ok).toBe(false)
    expect(reply.words).toMatch(/https/)
    expect(w.sent).toEqual([])
    expect((await node.view()).named).toBe(false)
    expect((await node.check({ url: 42 })).ok).toBe(false)
    expect((await node.check({})).ok).toBe(false)
  })

  it('counts every check by its outcome, and the last one', async () => {
    const { node, stats, w } = make()
    await node.check({ url: 'nonsense' })
    w.answer.health = () => new Response('{}', { status: 500 })
    await node.check({ url: LAN })
    delete w.answer.health
    await node.check({ url: LAN })
    expect(stats.reading().ownNode).toMatchObject({ lastCheck: 'ok', checks: { address: 1, 'not-a-node': 1, ok: 1, unreachable: 0, token: 0, inside: 0 } })
  })

  it('serves a node on the internet over https by the person\'s route, and has no place on this computer for it', async () => {
    const { node, places } = make()
    const reply = await node.check({ url: 'https://bee.example.com' })
    expect(reply.view).toMatchObject({ named: true, road: 'route' })
    expect(places.at(-1)).toBeUndefined()
  })
})

describe('the token', () => {
  it('is kept in the vault and not in the setting, the view, a reply, the report or a log line', async () => {
    const { node, lines, stats, w, storePath, vaultPath } = make()
    w.wants.token = TOKEN
    const reply = await node.check({ url: LAN, token: `Bearer ${TOKEN}` })
    expect(reply.ok).toBe(true)
    expect(reply.view).toMatchObject({ tokenKept: true })
    await node.choose('own')
    expect(JSON.stringify(reply)).not.toContain(TOKEN)
    expect(JSON.stringify(await node.view())).not.toContain(TOKEN)
    expect(JSON.stringify(stats.reading())).not.toContain(TOKEN)
    expect(lines.join('\n')).not.toContain(TOKEN)
    expect(readFileSync(storePath, 'utf8')).not.toContain(TOKEN)
    expect(readdirSync(dir).map((name) => readFileSync(join(dir, name), 'utf8')).join('\n')).not.toContain(TOKEN)
    expect(readFileSync(vaultPath, 'utf8')).not.toContain(TOKEN)
  })

  it('reaches the node as the header of a request and nowhere else: not in a URL, not in a body', async () => {
    const { node, w } = make()
    w.wants.token = TOKEN
    await node.check({ url: LAN, token: TOKEN })
    const handle = node.handle()
    expect((await handle?.node.stamps(new AbortController().signal))?.ok).toBe(true)
    expect(await handle?.ready()).toBeUndefined()
    expect(w.sent.length).toBeGreaterThan(3)
    for (const each of w.sent) {
      expect(each.url).not.toContain(TOKEN)
      expect(each.authorization).toBe(`Bearer ${TOKEN}`)
    }
  })

  it('asks for the token in words when the node wants one that was not given or is wrong', async () => {
    const { node, w, stats } = make()
    w.wants.token = TOKEN
    expect(await node.check({ url: LAN })).toMatchObject({ ok: false, words: CHECK_WORDS.token })
    expect(await node.check({ url: LAN, token: 'tok-wrong0000' })).toMatchObject({ ok: false, words: CHECK_WORDS.token })
    expect((await node.view()).named).toBe(false)
    expect(stats.reading().ownNode.checks).toMatchObject({ token: 2 })
  })

  it.each(['has a space', 'tok\r\nX-Evil: 1', '<script>', 'ok\u0000', 'é'.repeat(4), 'a'.repeat(1025)])('refuses %j as no token, before anything is asked', async (typed) => {
    const { node, w } = make()
    const reply = await node.check({ url: LAN, token: typed })
    expect(reply).toMatchObject({ ok: false, words: TOKEN_FORM_WORDS })
    expect(w.sent).toEqual([])
  })

  it('is kept for the same address when the box is left empty, and dropped when the address is another node\'s', async () => {
    const { node, w } = make()
    w.wants.token = TOKEN
    await node.check({ url: LAN, token: TOKEN })
    expect((await node.check({ url: LAN })).view.tokenKept).toBe(true)
    w.sent.length = 0
    delete w.wants.token
    const other = await node.check({ url: OTHER })
    expect(other.ok).toBe(true)
    expect(other.view.tokenKept).toBe(false)
    expect(w.sent.every((each) => each.authorization === null)).toBe(true)
  })

  it('never goes to a node that is not the one it was typed for: a node chosen for another address is not given it', async () => {
    const { node, w } = make()
    w.wants.token = TOKEN
    await node.check({ url: LAN, token: TOKEN })
    w.sent.length = 0
    delete w.wants.token
    await node.check({ url: OTHER })
    await node.handle()?.node.stamps(new AbortController().signal)
    expect(w.sent.filter((each) => each.url.startsWith(OTHER)).every((each) => each.authorization === null)).toBe(true)
  })

  it('is told to be kept for this run only when the system keyring cannot hold it', async () => {
    const { node, w } = make({ sealed: false })
    w.wants.token = TOKEN
    const reply = await node.check({ url: LAN, token: TOKEN })
    expect(reply.view).toMatchObject({ tokenKept: true, tokenLasts: false })
  })

  it('is removed with the node', async () => {
    const { node, deps, w } = make()
    w.wants.token = TOKEN
    await node.check({ url: LAN, token: TOKEN })
    expect(deps.vault.has(TOKEN_ID)).toBe(true)
    const reply = await node.forget()
    expect(reply.view).toMatchObject({ named: false, tokenKept: false, chosen: 'builtin' })
    expect(deps.vault.has(TOKEN_ID)).toBe(false)
  })
})

describe('which node publishes', () => {
  it('is the person\'s choice alone, kept across a restart', async () => {
    const first = make()
    await first.node.check({ url: LAN })
    expect((await first.node.choose('own')).ok).toBe(true)
    const again = createOwnNode({ ...first.deps, store: createOwnNodeStore(first.storePath) })
    expect(again.chosen()).toBe('own')
    expect(again.handle()?.shown).toBe(LAN)
    expect((await again.view()).words).toBe(STATE_WORDS.keptUnchecked)
  })

  it('cannot be theirs while none is named', async () => {
    const { node } = make()
    const reply = await node.choose('own')
    expect(reply).toMatchObject({ ok: false, words: KEEP_WORDS.nothing })
    expect(node.chosen()).toBe('builtin')
  })

  it('goes back to Orivon\'s own when the node is forgotten', async () => {
    const { node, places } = make()
    await node.check({ url: LAN })
    await node.choose('own')
    await node.forget()
    expect(node.chosen()).toBe('builtin')
    expect(node.handle()).toBeUndefined()
    expect(places.at(-1)).toBeUndefined()
  })

  it('leaves no file behind in a private session', async () => {
    const { node } = make({ file: false })
    await node.check({ url: LAN })
    await node.choose('own')
    expect(node.chosen()).toBe('own')
    expect(readdirSync(dir).filter((name) => name.startsWith('swarm-own-node.json'))).toEqual([])
  })

  it('reads a file it cannot make sense of as no node', () => {
    const { storePath } = make()
    for (const text of ['', 'not json', '[]', '{"version":9,"chosen":"own","url":"http://192.168.1.20:1633"}']) {
      rmSync(storePath, { force: true })
      writeFileSync(storePath, text)
      expect(createOwnNodeStore(storePath).read()).toEqual({ chosen: 'builtin', url: undefined })
    }
  })

  it('does not trust an address in the file that the rule would refuse', async () => {
    const { storePath, deps } = make()
    writeFileSync(storePath, JSON.stringify({ version: 1, chosen: 'own', url: 'http://user:pw@192.168.1.20:1633' }))
    const node = createOwnNode({ ...deps, store: createOwnNodeStore(storePath) })
    expect(node.handle()).toBeUndefined()
    expect((await node.view()).named).toBe(false)
  })
})

describe('whether the node is ready', () => {
  async function ready (answer: () => Response | Error): Promise<string | undefined> {
    const { node, w } = make()
    await node.check({ url: LAN })
    w.answer.any = answer
    return await node.handle()?.ready()
  }

  it('is yes for a 200', async () => {
    expect(await ready(() => json({ status: 'ok' }))).toBeUndefined()
  })

  it.each([[400], [503], [425]])('says it is not ready yet for a %i', async (status) => {
    expect(await ready(() => json({ status: 'nok' }, status))).toBe(NODE_WORDS.notReady)
  })

  it.each([[401], [403]])('asks for the token for a %i', async (status) => {
    expect(await ready(() => new Response('{}', { status }))).toBe(NODE_WORDS.token)
  })

  it('says it cannot be reached for a failure to connect, and for an answer that is not a node\'s', async () => {
    expect(await ready(() => new Error('connect ECONNREFUSED'))).toBe(NODE_WORDS.unreachable)
    expect(await ready(() => new Response('gone', { status: 404 }))).toBe(NODE_WORDS.unreachable)
  })
})


describe('a node named by a name that connects somewhere else than the lookup said', () => {
  const NAMED = 'https://bee.example.com'

  async function named (): Promise<ReturnType<typeof make>> {
    const made = make()
    expect((await made.node.check({ url: NAMED })).ok).toBe(true)
    made.w.sent.length = 0
    return made
  }

  it('is not kept when the answer to the check came from this computer, says so in words, and counts the check and the cancelled answer by kind', async () => {
    const { node, stats, w } = make()
    w.connects.road = 'server'
    w.connects.reports = '127.0.0.1'
    const reply = await node.check({ url: NAMED })
    expect(reply).toMatchObject({ ok: false, words: CHECK_WORDS.inside })
    expect(reply.view.named).toBe(false)
    expect(stats.reading().ownNode).toMatchObject({ lastCheck: 'inside', checks: { inside: 1 }, cancelled: { 'connected-inside': 1, unobserved: 0, proxy: 0 } })
  })

  it('is not kept when the browser could not say where the check connected, and says that apart', async () => {
    const { node, stats, w } = make()
    w.connects.road = 'server'
    w.connects.reports = undefined
    expect(await node.check({ url: NAMED })).toMatchObject({ ok: false, words: CHECK_WORDS.unjudged })
    expect(stats.reading().ownNode).toMatchObject({ lastCheck: 'unjudged', cancelled: { unobserved: 1 } })
  })

  it('is kept through a tunnel, whatever address the front reports', async () => {
    const { node, w } = make()
    w.connects.road = 'unjudged'
    w.connects.reports = '127.0.0.1'
    expect((await node.check({ url: NAMED })).ok).toBe(true)
  })

  it('says in words, for a request made after it was kept, that the name connected inside, and sends no token to anywhere it did not ask', async () => {
    const { node, w, stats } = await named()
    w.connects.road = 'server'
    w.connects.reports = '192.168.1.20'
    expect(await node.handle()?.ready()).toBe(NODE_WORDS.connectedInside)
    expect(stats.reading().ownNode.cancelled).toMatchObject({ 'connected-inside': 1 })
  })

  it('says in words that where the name connected could not be told, and that a proxy inside stopped the request', async () => {
    const { node, w, stats } = await named()
    w.connects.road = 'server'
    w.connects.reports = undefined
    expect(await node.handle()?.ready()).toBe(NODE_WORDS.unobserved)
    w.connects.road = 'inside-proxy'
    w.sent.length = 0
    expect(await node.handle()?.ready()).toBe(NODE_WORDS.proxy)
    expect(w.sent).toEqual([])
    expect(stats.reading().ownNode.cancelled).toMatchObject({ unobserved: 1, proxy: 1 })
  })

  it('tells a call through the node that its storage could not be listed, without the answer of an address it did not trust', async () => {
    const { node, w } = await named()
    w.connects.road = 'server'
    w.connects.reports = '10.0.0.5'
    expect(await node.handle()?.node.stamps(new AbortController().signal)).toEqual({ ok: false })
    expect(await node.handle()?.node.upload({ tar: new Uint8Array(512), batchId: 'ab'.repeat(32), index: false, error: false, signal: new AbortController().signal })).toEqual({ ok: false, because: 'unreachable' })
  })

  it('puts nothing of where it connected in the log, the report or a reply', async () => {
    const { node, lines, stats, w } = make()
    w.connects.road = 'server'
    w.connects.reports = '192.168.77.8'
    const reply = await node.check({ url: NAMED })
    const text = [JSON.stringify(reply), JSON.stringify(stats.reading()), lines.join('\n')].join('\n')
    expect(text).not.toMatch(/192\.168\.77|bee\.example/)
    expect(lines.filter((line) => line.includes('cancelled'))).toEqual(['[swarm-publish] own node cancelled: connected-inside'])
  })
})
