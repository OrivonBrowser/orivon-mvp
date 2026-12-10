// What the node's page answers of the publish and address groups, against the end-to-end suite's fixture node over real loopback HTTP: the keys and names a site makes are under its id and nothing else's, a Clear of
// its data leaves them, a Delete that ends the id takes them, the node is sent the call's id as it is (so keys made before the page answered stay in reach), and the checks the page keeps (announcing on, a way to be
// reached, an id to keep names under) end a call before the node is asked.
import { createIPNSRecord, marshalIPNSRecord } from 'ipns'
import { generateKeyPair } from '@libp2p/crypto/keys'
import { base36 } from 'multiformats/bases/base36'
import { CID } from 'multiformats/cid'
import { afterEach, describe, expect, it } from 'vitest'
import { createFixtureNetwork, startFixtureGateway } from '../../../../../test/apps/ipfs-gateway/gateway.mjs'
import type { IntegrationCallContext } from '../../../../contracts/index.js'
import { codePartition } from '../../../../main/verifier/code-partitions.js'
import { siteIdOf } from '../../../../main/verifier/site-ids.js'
import { KEYS_HEADER } from '../../../../protocols/ipfs-node/protocol.js'
import { NO_WAY_WORDS, PAUSED_WORDS } from '../../../../protocols/verifier-host/keep-words.js'
import { keyScopeOf } from '../../../../protocols/verifier-host/partition-key.js'
import { createAnnounced } from '../announce.js'
import type { AnnounceDeps } from '../announce.js'
import { createForget, createSiteForget, siteForgetHandler } from '../forget.js'
import { failUnsent, PinTurns } from '../keep.js'
import type { Keeps, Send } from '../keep.js'
import { createPublishOps } from '../publish.js'
import { createSiteNames } from '../site-names.js'
import { memoryList } from './memory-list.test-helpers.js'

const SPACE_A = 'a'.repeat(43)
const SPACE_B = 'b'.repeat(43)
const SITE_A = 'c'.repeat(43)
const SITE_B = 'd'.repeat(43)
const ROOT = 'bafkreibm6jg3ux5qumhcn2b3flc3tyu6dmlb4xa7u5bf44yegnrjhc4yeq'
const FEATURES = 'ipns,sealed-keys,ipns-put,ipns-put-once,ipns-put-background,addresses,provide'
const nodes: Array<{ close: () => Promise<void> }> = []
afterEach(async () => { for (const node of nodes.splice(0)) await node.close() })

async function rig () {
  const node = await startFixtureGateway({}, { features: FEATURES, network: createFixtureNetwork(), reachable: true })
  nodes.push(node)
  const sent: Array<{ readonly path: string, readonly keys: string | undefined }> = []
  const send: Send = async (url, init) => {
    sent.push({ path: new URL(url).pathname, keys: new Headers(init.headers).get(KEYS_HEADER) ?? undefined })
    return await fetch(url, init)
  }
  const deps = { endpoint: node.url, send, readBack: { mount: async () => { throw new Error('no read-back here') } }, pinTurns: new PinTurns() }
  const store = memoryList()
  const names = createSiteNames({ node: deps, store, on: () => true })
  return { deps, ops: createPublishOps(deps), names, store, sent }
}

async function signed (sequence: number): Promise<{ readonly name: string, readonly record: Uint8Array }> {
  const key = await generateKeyPair('Ed25519')
  return { name: CID.createV1(0x72, key.publicKey.toMultihash()).toString(base36), record: marshalIPNSRecord(await createIPNSRecord(key, `/ipfs/${ROOT}`, BigInt(sequence), 48 * 60 * 60 * 1000)) }
}

/** The names `site` keeps, as the page lists them. */
async function keptBy (book: ReturnType<typeof createSiteNames>, site: string): Promise<readonly string[]> {
  const reply = await book.kept(site)
  return reply.ok && reply.published.op === 'name-kept' ? reply.published.kept.map((entry) => entry.name) : ['failed']
}

describe('the keys the page lets go of when it holds no space for the Delete', () => {
  it('lists and deletes the keys under an id with no space at all, as a page that started again after the Delete asks', async () => {
    const { ops } = await rig()
    expect((await ops.run({ space: SPACE_A, siteId: SITE_A, op: { op: 'key-create', label: 'blog' } })).ok).toBe(true)
    expect((await ops.run({ space: SPACE_B, siteId: SITE_B, op: { op: 'key-create', label: 'blog' } })).ok).toBe(true)
    const listed = await ops.run({ space: undefined, siteId: SITE_A, op: { op: 'keys' } })
    expect(listed.ok && listed.published.op === 'keys' ? listed.published.keys.map((key) => key.label) : ['failed']).toEqual(['blog'])
    expect((await ops.run({ space: undefined, siteId: SITE_A, op: { op: 'key-delete', label: 'blog' } })).ok).toBe(true)
    const after = await ops.run({ space: undefined, siteId: SITE_A, op: { op: 'keys' } })
    expect(after.ok && after.published.op === 'keys' ? after.published.keys : ['failed']).toEqual([])
    const other = await ops.run({ space: undefined, siteId: SITE_B, op: { op: 'keys' } })
    expect(other.ok && other.published.op === 'keys' ? other.published.keys.map((key) => key.label) : ['failed']).toEqual(['blog'])
  })
})

describe('the keys a site makes', () => {
  it('are made under the id the call carries, as the node holds the keys of sites that made them before', async () => {
    const { ops, sent } = await rig()
    // The id of a site is the browser's own construction, handed over as it is: the value a key was made under before the page answered. Both constructions, the id a call carries now and the scope the host's own
    // publish door derives from the site's partition (`keyScopeOf` over `codePartition`, which is what it sent the node as the keys header), come to the one literal, so a key made before is still in reach.
    const SALT = '11'.repeat(32)
    const GOLDEN = 'iWMosO8mMDceFNELG0JULIu4zkDErp5AbLqLZAAjfj8'
    expect(siteIdOf(SALT, 'https://site.example', 0)).toBe(GOLDEN)
    expect(keyScopeOf(SALT, codePartition('https://site.example', 0))).toBe(GOLDEN)
    const id = GOLDEN
    const made = await ops.run({ space: SPACE_A, siteId: id, op: { op: 'key-create', label: 'blog' } })
    expect(made.ok).toBe(true)
    expect(sent.filter((each) => each.path === '/orivon/ipns/keys').map((each) => each.keys)).toEqual([id])
  })

  it('are a site\'s own: another id never lists them, and a Clear (a new space, the same id) leaves them', async () => {
    const { ops } = await rig()
    expect((await ops.run({ space: SPACE_A, siteId: SITE_A, op: { op: 'key-create', label: 'blog' } })).ok).toBe(true)
    const own = await ops.run({ space: SPACE_A, siteId: SITE_A, op: { op: 'keys' } })
    expect(own.ok && own.published.op === 'keys' ? own.published.keys.map((key) => key.label) : []).toEqual(['blog'])
    const other = await ops.run({ space: SPACE_B, siteId: SITE_B, op: { op: 'keys' } })
    expect(other.ok && other.published.op === 'keys' ? other.published.keys : ['seen']).toEqual([])
    const cleared = await ops.run({ space: SPACE_B, siteId: SITE_A, op: { op: 'keys' } })
    expect(cleared.ok && cleared.published.op === 'keys' ? cleared.published.keys.map((key) => key.label) : []).toEqual(['blog'])
  })

  it('are refused for a call that carries no id', async () => {
    const { ops, sent } = await rig()
    const refused = await ops.run({ space: SPACE_A, op: { op: 'key-create', label: 'blog' } })
    expect(!refused.ok && refused.failure).toBe('refused')
    expect(sent.filter((each) => each.path.startsWith('/orivon/ipns'))).toEqual([])
  })
})

describe('the names a site keeps', () => {
  it('say nothing of a name in what the page logs when the node does not take its record', async () => {
    const { names, store, deps } = await rig()
    const mine = await signed(1)
    await names.put(SITE_A, mine.name, mine.record, 3600)
    const lines: string[] = []
    const refusing: Send = async (url, init) => new URL(url).pathname === '/orivon/ipns/put' ? new Response('no', { status: 500 }) : await deps.send(url, init)
    const again = createSiteNames({ node: { ...deps, send: refusing }, store, on: () => true, log: (line) => { lines.push(line) } })
    again.nodeReady()
    await again.settled()
    expect(lines.filter((line) => line.includes('500'))).toHaveLength(1)
    expect(lines.join('\n')).not.toContain(mine.name)
  })

  it('are listed for the site that put them and for no other id; a Clear keeps them, a restart finds them', async () => {
    const { names, store, deps } = await rig()
    const mine = await signed(1)
    const put = await names.put(SITE_A, mine.name, mine.record, 3600)
    expect(put.ok && put.published.op === 'name-put' && put.published.verdict).toBe('ok')
    const listOf = async (site: string, book = names): Promise<string[]> => {
      const reply = await book.kept(site)
      return reply.ok && reply.published.op === 'name-kept' ? reply.published.kept.map((entry) => entry.name) : ['failed']
    }
    expect(await listOf(SITE_A)).toEqual([mine.name])
    expect(await listOf(SITE_B)).toEqual([])
    const unkept = await names.unkeep(SITE_B, mine.name)
    expect(unkept.ok && unkept.published.op === 'name-unkeep' && unkept.published.kept).toBe(false)
    expect(await listOf(SITE_A)).toEqual([mine.name])
    // A page that starts again over the same storage keeps what it answered for.
    const again = createSiteNames({ node: deps, store, on: () => true })
    expect(await listOf(SITE_A, again)).toEqual([mine.name])
  })

  it('go with the id a Delete ends, with the keys the node made for it, and a Clear ends neither', async () => {
    const { names, ops, deps } = await rig()
    const record = await signed(1)
    await names.put(SITE_A, record.name, record.record, 3600)
    await ops.run({ space: SPACE_A, siteId: SITE_A, op: { op: 'key-create', label: 'blog' } })
    const pending = memoryList()
    const keysOf = async (): Promise<readonly string[]> => {
      const reply = await ops.run({ space: SPACE_A, siteId: SITE_A, op: { op: 'keys' } })
      return reply.ok && reply.published.op === 'keys' ? reply.published.keys.map((key) => key.label) : ['failed']
    }
    const sites = createSiteForget({
      pending,
      letGo: async (id, space) => {
        await names.forget(id)
        const listed = await ops.run({ space, siteId: id, op: { op: 'keys' } })
        if (!listed.ok || listed.published.op !== 'keys') return false
        for (const { label } of listed.published.keys) await ops.run({ space, siteId: id, op: { op: 'key-delete', label } })
        return true
      }
    })
    const spaces = createForget({ keeps: { pins: async () => ({ ok: true, pins: [] }), pin: async () => ({ ok: true, pin: { cid: ROOT } }) } as unknown as Pick<Keeps, 'pins' | 'pin'>, reader: { forget: () => {}, forgetAll: () => {} }, pending: memoryList(), emptyStore: async () => {} })
    const onForget = siteForgetHandler(spaces, sites)
    // A Clear: every space is retired, and no id is told.
    await onForget([], true, [])
    expect(await keysOf()).toEqual(['blog'])
    expect((await keptBy(names, SITE_A))).toHaveLength(1)
    // A Delete of the site A ends its id: its names and its keys are let go of, the other site's are not.
    const other = await signed(1)
    await names.put(SITE_B, other.name, other.record, 3600)
    await onForget([SPACE_A], false, [SITE_A])
    // What is let go of runs in the background once the ids are written down: this waits for it.
    await sites.retry()
    expect(await keysOf()).toEqual([])
    expect((await keptBy(names, SITE_A))).toEqual([])
    expect((await keptBy(names, SITE_B))).toHaveLength(1)
    expect(await pending.read()).toEqual([])
    expect(deps.endpoint).toMatch(/^http/u)
  })
})

describe('the checks the page keeps', () => {
  function answered (over: Partial<AnnounceDeps> = {}) {
    const calls: string[] = []
    const deps: AnnounceDeps = {
      node: { run: async (request) => { calls.push(request.op.op); return { ok: false, failure: 'unavailable', reason: 'no node here' } }, addresses: async () => ({ ok: false, failure: 'unavailable', reason: 'no node here' }) },
      names: {} as AnnounceDeps['names'],
      keeps: { pins: async () => ({ ok: true, pins: [{ cid: ROOT }] }) },
      announcing: () => true,
      relaySet: () => false,
      portOpens: () => true,
      denied: () => false,
      recheck: async () => {},
      mapping: () => ({ state: 'off' }),
      settled: () => true,
      yes: async () => {},
      changed: () => {},
      refusal: (reason) => new Error(`refusal: ${reason}`),
      limit: (reason) => new Error(`limit: ${reason}`),
      unavailable: (words) => new Error(`unavailable: ${words}`),
      unsent: (words) => new Error(`unsent: ${words}`),
      ...over
    }
    const context = { partition: SPACE_A, siteId: SITE_A, deadlineAt: Infinity, signal: new AbortController().signal } as unknown as IntegrationCallContext
    return { fns: createAnnounced(deps).IPFS_0_3, calls, context }
  }

  it('end every call with announcing off, before the node is asked', async () => {
    const { fns, calls, context } = answered({ announcing: () => false })
    // Nothing was sent, so each call ends `unsent`: a write is answered `unavailable` in the page's words and no other provider is handed it.
    await expect(fns['provide']?.(context, ROOT)).rejects.toThrow(`unsent: ${PAUSED_WORDS}`)
    await expect(fns['keyCreate']?.(context, 'blog')).rejects.toThrow(`unsent: ${PAUSED_WORDS}`)
    await expect(fns['keys']?.(context)).rejects.toThrow(`unsent: ${PAUSED_WORDS}`)
    expect(calls).toEqual([])
  })

  it('end an announce that has no way to be reached before the node is asked, and a name made with no id', async () => {
    const { fns, calls, context } = answered({ portOpens: () => false })
    await expect(fns['provide']?.(context, ROOT)).rejects.toThrow(`unsent: ${NO_WAY_WORDS}`)
    expect(calls).toEqual([])
    const noId = { ...context, siteId: undefined } as unknown as IntegrationCallContext
    await expect(answered().fns['keyCreate']?.(noId, 'blog')).rejects.toThrow('refusal')
  })

  it('announce only a folder the caller keeps, and say yes before the node is asked', async () => {
    const order: string[] = []
    const { fns, context } = answered({ keeps: { pins: async () => ({ ok: true, pins: [] }) }, yes: async () => { order.push('yes') } })
    await expect(fns['provide']?.(context, ROOT)).rejects.toThrow('refusal')
    expect(order).toEqual([])
    const kept = answered({ yes: async () => { order.push('yes') } })
    await expect(kept.fns['provide']?.(kept.context, ROOT)).rejects.toThrow('unavailable')
    expect(order).toEqual(['yes'])
    expect(kept.calls).toEqual(['provide'])
  })

  it('tell a node\'s refusal after the person\'s yes as `unavailable`, not `unsent`: the yes asks the router for a port and starts the node before the node is asked', async () => {
    const down = { run: async () => failUnsent('unavailable', 'the node is not running'), addresses: async () => failUnsent('unavailable', 'the node is not running') } as unknown as AnnounceDeps['node']
    const provide = answered({ node: down })
    await expect(provide.fns['provide']?.(provide.context, ROOT)).rejects.toThrow('unavailable')
    // The same reply to a call that asked for no yes is a write that sent nothing.
    const key = answered({ node: down })
    await expect(key.fns['keyCreate']?.(key.context, 'blog')).rejects.toThrow('unsent')
    // A name for a folder not announced yet asks for the yes before the node is asked, so its refusal is told `unavailable`; one for a folder that is announced asked for none.
    const run = (announced: boolean) => async (request: { readonly op: { readonly op: string } }) => request.op.op === 'keys'
      ? { ok: true, published: { op: 'keys', keys: [{ label: 'blog', name: 'k', cid: null, sequence: null, published: null }] } }
      : request.op.op === 'provided'
        ? { ok: true, published: { op: 'provided', provided: announced ? [{ cid: ROOT, announced: 1 }] : [], reachable: true, punch: null } }
        : failUnsent('unavailable', 'the node is not running')
    const fresh = answered({ node: { run: run(false), addresses: down.addresses } as unknown as AnnounceDeps['node'] })
    await expect(fresh.fns['namePublish']?.(fresh.context, 'blog', ROOT)).rejects.toThrow('unavailable')
    const held = answered({ node: { run: run(true), addresses: down.addresses } as unknown as AnnounceDeps['node'] })
    await expect(held.fns['namePublish']?.(held.context, 'blog', ROOT)).rejects.toThrow('unsent')
  })

  it('refuse text that is no content id and a label that is no label before the node is asked, as they refuse a folder the caller never kept', async () => {
    const { fns, calls, context } = answered()
    for (const fn of ['provide', 'unprovide']) await expect(fns[fn]?.(context, 'not a content id')).rejects.toThrow('refusal')
    await expect(fns['keyCreate']?.(context, 'not a label!')).rejects.toThrow('refusal')
    await expect(fns['namePublish']?.(context, 'not a label!', ROOT)).rejects.toThrow('refusal')
    await expect(fns['namePublish']?.(context, 'blog', 'not a content id')).rejects.toThrow('refusal')
    expect(calls).toEqual([])
  })

  it('name a folder only with a key the caller made and a folder it keeps in its own space: any other is as unknown as one never made', async () => {
    const asked: string[] = []
    const node: AnnounceDeps['node'] = {
      run: async (request) => { asked.push(request.op.op); return (request.op.op === 'keys' ? { ok: true, published: { op: 'keys', keys: [{ label: 'blog', name: 'k51own', cid: null, sequence: null, published: null }] } } : { ok: false, failure: 'unavailable', reason: 'no node here' }) as never },
      addresses: async () => ({ ok: false, failure: 'unavailable', reason: 'no node here' })
    }
    const own = answered({ node })
    await expect(own.fns['namePublish']?.(own.context, 'someone-elses', ROOT)).rejects.toThrow('refusal')
    expect(asked).toEqual(['keys'])
    const noFolder = answered({ node, keeps: { pins: async () => ({ ok: true, pins: [] }) } })
    await expect(noFolder.fns['namePublish']?.(noFolder.context, 'blog', ROOT)).rejects.toThrow('refusal')
    expect(asked).toEqual(['keys', 'keys'])
  })

  it('stop announcing nothing for a folder the caller never announced, and list the folders of its own space and no other', async () => {
    const never = answered({ node: { run: async () => ({ ok: false, failure: 'not-found', reason: '' }) as never, addresses: async () => ({ ok: false, failure: 'unavailable', reason: '' }) } })
    expect(await never.fns['unprovide']?.(never.context, ROOT)).toBe(false)
    const spaces = answered({ portOpens: () => false, keeps: { pins: async (space) => ({ ok: true, pins: space === SPACE_A ? [{ cid: ROOT }] : [] }) } })
    expect(await spaces.fns['published']?.(spaces.context)).toMatchObject({ sites: [{ cid: ROOT, announced: 'no' }] })
    expect(await spaces.fns['published']?.({ ...spaces.context, partition: SPACE_B } as IntegrationCallContext)).toMatchObject({ sites: [] })
  })

  /** A router the person's grant stands behind: asked again, it answers as the grant stands now, as the page's router does. */
  function grant (held: boolean) {
    const router = { held, denied: false, asked: 0 }
    return { router, deps: { denied: () => router.denied, recheck: async () => { router.asked += 1; router.denied = !router.held } } satisfies Partial<AnnounceDeps> }
  }
  /** A node that has the caller's key `blog` and announces nothing yet, and says what it was asked. */
  const unannounced = (asked: string[]): AnnounceDeps['node'] => ({
    run: async (request) => {
      asked.push(request.op.op)
      if (request.op.op === 'keys') return { ok: true, published: { op: 'keys', keys: [{ label: 'blog', name: 'k51own', cid: null, sequence: null, published: null }] } } as never
      if (request.op.op === 'provided') return { ok: true, published: { op: 'provided', provided: [], reachable: false, punch: null } } as never
      return { ok: false, failure: 'unavailable', reason: 'no node here' } as never
    },
    addresses: async () => ({ ok: false, failure: 'unavailable', reason: 'no node here' })
  })

  it('refuse provide and namePublish `unsent` with no way to be reached once the person has taken the router\'s grant back, and send the node nothing', async () => {
    const withdrawn = grant(false)
    const provide = answered({ ...withdrawn.deps })
    await expect(provide.fns['provide']?.(provide.context, ROOT)).rejects.toThrow(`unsent: ${NO_WAY_WORDS}`)
    expect(provide.calls).toEqual([])
    expect(withdrawn.router.asked).toBe(1)
    const asked: string[] = []
    const name = answered({ ...withdrawn.deps, node: unannounced(asked) })
    await expect(name.fns['namePublish']?.(name.context, 'blog', ROOT)).rejects.toThrow(`unsent: ${NO_WAY_WORDS}`)
    // The node was read (its keys, what it announces) and written nothing: no announce, no name.
    expect(asked).toEqual(['keys', 'provided'])
    expect(withdrawn.router.asked).toBe(2)
    // A key needs no way to be reached.
    const key = answered({ ...withdrawn.deps })
    await expect(key.fns['keyCreate']?.(key.context, 'blog')).rejects.toThrow('unavailable')
    expect(key.calls).toEqual(['key-create'])
    expect(withdrawn.router.asked).toBe(2)
  })

  it('let the next call through once the grant is given back: the router is asked again at each announce, and what it answers is read', async () => {
    const back = grant(false)
    const first = answered({ ...back.deps })
    await expect(first.fns['provide']?.(first.context, ROOT)).rejects.toThrow(`unsent: ${NO_WAY_WORDS}`)
    back.router.held = true
    const next = answered({ ...back.deps })
    await expect(next.fns['provide']?.(next.context, ROOT)).rejects.toThrow('unavailable: ')
    expect(next.calls).toEqual(['provide'])
    expect(back.router.asked).toBe(2)
    expect(back.router.denied).toBe(false)
  })

  it('let a call a deadline or a cancel ended while the router was asked again make no yes: no grace is opened and no node is started for it', async () => {
    const ended = new AbortController()
    const said: string[] = []
    const asked: string[] = []
    const cancelled = answered({ node: unannounced(asked), recheck: async () => { ended.abort() }, yes: async () => { said.push('yes') } })
    const context = { ...cancelled.context, signal: ended.signal } as IntegrationCallContext
    await expect(cancelled.fns['namePublish']?.(context, 'blog', ROOT)).rejects.toThrow('unavailable: ')
    expect(said).toEqual([])
    expect(asked).toEqual(['keys', 'provided'])
    const provided = new AbortController()
    const folder = answered({ recheck: async () => { provided.abort() }, yes: async () => { said.push('yes') } })
    await expect(folder.fns['provide']?.({ ...folder.context, signal: provided.signal } as IntegrationCallContext, ROOT)).rejects.toThrow('unavailable: ')
    expect(said).toEqual([])
    expect(folder.calls).toEqual([])
  })

  it('ask no router when a relay is named: the relay is the way, whatever the grant says', async () => {
    const withdrawn = grant(false)
    const relayed = answered({ relaySet: () => true, ...withdrawn.deps })
    await expect(relayed.fns['provide']?.(relayed.context, ROOT)).rejects.toThrow('unavailable: ')
    expect(relayed.calls).toEqual(['provide'])
    const asked: string[] = []
    const name = answered({ relaySet: () => true, ...withdrawn.deps, node: unannounced(asked) })
    await expect(name.fns['namePublish']?.(name.context, 'blog', ROOT)).rejects.toThrow('unavailable: ')
    expect(asked).toEqual(['keys', 'provided', 'name-publish'])
    expect(withdrawn.router.asked).toBe(0)
  })

  it('ask no router for a call refused for another reason, nor for a name of a folder already announced, nor when the person\'s choice leaves no router to ask', async () => {
    const held = grant(true)
    const bad = answered({ ...held.deps })
    for (const fn of ['provide']) await expect(bad.fns[fn]?.(bad.context, 'not a content id')).rejects.toThrow('refusal')
    await expect(bad.fns['namePublish']?.(bad.context, 'not a label!', ROOT)).rejects.toThrow('refusal')
    await expect(bad.fns['namePublish']?.(bad.context, 'blog', 'not a content id')).rejects.toThrow('refusal')
    const notKept = answered({ ...held.deps, keeps: { pins: async () => ({ ok: true, pins: [] }) } })
    await expect(notKept.fns['provide']?.(notKept.context, ROOT)).rejects.toThrow('refusal')
    const paused = answered({ ...held.deps, announcing: () => false })
    await expect(paused.fns['provide']?.(paused.context, ROOT)).rejects.toThrow(`unsent: ${PAUSED_WORDS}`)
    const off = answered({ ...held.deps, portOpens: () => false })
    await expect(off.fns['provide']?.(off.context, ROOT)).rejects.toThrow(`unsent: ${NO_WAY_WORDS}`)
    const asked: string[] = []
    const announcedAlready: AnnounceDeps['node'] = {
      run: async (request) => {
        asked.push(request.op.op)
        if (request.op.op === 'keys') return { ok: true, published: { op: 'keys', keys: [{ label: 'blog', name: 'k51own', cid: null, sequence: null, published: null }] } } as never
        if (request.op.op === 'provided') return { ok: true, published: { op: 'provided', provided: [{ cid: ROOT, announced: 1 }], reachable: true, punch: null } } as never
        return { ok: false, failure: 'unavailable', reason: 'no node here' } as never
      },
      addresses: async () => ({ ok: false, failure: 'unavailable', reason: 'no node here' })
    }
    const named = answered({ ...held.deps, node: announcedAlready })
    await expect(named.fns['namePublish']?.(named.context, 'blog', ROOT)).rejects.toThrow('unavailable: ')
    expect(asked).toEqual(['keys', 'provided', 'name-publish'])
    expect(held.router.asked).toBe(0)
  })

  it('ask no router to say what is published: a read leaves the router and the node alone, and a grant taken back is read as no way', async () => {
    const withdrawn = grant(false)
    // The last ask was refused: no relay, and the router's port is no way.
    withdrawn.router.denied = true
    const listed = answered({ ...withdrawn.deps })
    expect(await listed.fns['published']?.(listed.context)).toMatchObject({ relay: 'none', reachable: false, reach: 'unreachable', reason: 'no-port-mapping', sites: [{ cid: ROOT, announced: 'no' }] })
    expect(withdrawn.router.asked).toBe(0)
    expect(listed.calls).toEqual([])
  })

  /** A node that announces the folder and holds a key only for the first site's space and id: what it is asked for any other it answers empty. */
  const nodeOfSiteA: AnnounceDeps['node'] = {
    run: async (request) => {
      const own = request.space === SPACE_A
      if (request.op.op === 'provided') return { ok: true, published: { op: 'provided', provided: own ? [{ cid: ROOT, announced: 1 }] : [], reachable: true } } as never
      if (request.op.op === 'keys') return { ok: true, published: { op: 'keys', keys: request.siteId === SITE_A ? [{ label: 'blog', name: 'k51own', cid: ROOT, sequence: 1, published: 1 }] : [] } } as never
      return { ok: false, failure: 'unavailable', reason: 'no node here' } as never
    },
    addresses: async () => ({ ok: false, failure: 'unavailable', reason: 'no node here' })
  }
  const keepsOfSiteA: AnnounceDeps['keeps'] = { pins: async (space) => ({ ok: true, pins: space === SPACE_A ? [{ cid: ROOT }] : [] }) }

  it('list only what the caller announced: another site\'s id and space are told none of the folders or names of the first', async () => {
    const first = answered({ node: nodeOfSiteA, keeps: keepsOfSiteA })
    expect(await first.fns['published']?.(first.context)).toMatchObject({ sites: [{ cid: ROOT, announced: 'yes', names: ['k51own'] }] })
    const other = { ...first.context, partition: SPACE_B, siteId: SITE_B } as IntegrationCallContext
    const seen = await first.fns['published']?.(other) as { sites: unknown[] }
    expect(seen.sites).toEqual([])
    expect(JSON.stringify(seen)).not.toMatch(/bafkrei|k51own/)
  })

  it('never tell a site of a pinning service: every folder it lists reads the one state of a page that holds no service, and no word of one is in the answer', async () => {
    const first = answered({ node: nodeOfSiteA, keeps: keepsOfSiteA })
    const listed = await first.fns['published']?.(first.context) as { sites: Array<Record<string, unknown>> }
    expect(listed.sites).toHaveLength(1)
    for (const site of listed.sites) {
      expect(Object.keys(site).sort()).toEqual(['announced', 'cid', 'held', 'names', 'pin'])
      expect(site['pin']).toEqual({ state: 'none' })
    }
    expect(JSON.stringify(listed)).not.toMatch(/service|token|pins\./i)
  })
})
