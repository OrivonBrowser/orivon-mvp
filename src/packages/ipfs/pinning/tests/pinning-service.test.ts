import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { startFixturePinningService } from '../../../../../../test/apps/pinning-service/service.mjs'
import { buildDag } from '../../../../../protocols/ipfs/tests/dag.test-helpers.js'
import { createFakeKeyring } from '../../../../../main/passwords/dev-password-storage.js'
import { createCredentialVault } from '../../../../../main/standards/model-providers/credential-vault.js'
import { createPinningConnection } from '../pinning-connection.js'
import { createPinningService, stillHeldWords } from '../pinning-service.js'
import { PinningStats } from '../pinning-stats.js'

type Service = Awaited<ReturnType<typeof startFixturePinningService>>
const ORIGIN = '/ip4/93.184.216.34/tcp/4821/p2p/12D3KooWT1YgJCM1X5ddHQBWwPU3uv51jpH4QBMkgzzgjxDy9xja/p2p-circuit/p2p/12D3KooWRBhwfeP2Y4TCx1SvPqJGdfPpDGPZy1BnrrHKYCbPAYuR'

let service: Service
let network: { blocks: Map<string, Uint8Array> }
let lines: string[]
let stats: PinningStats

beforeEach(() => {
  network = { blocks: new Map() }
  lines = []
  stats = new PinningStats((line) => { lines.push(line) }, () => true)
})
afterEach(async () => { await service.close() })

/** A pinning service on a loopback port and a pinning service of the browser connected to it. */
async function connect (options: { polls?: number, gateway?: boolean, token?: string, cacheMs?: number } = {}): Promise<ReturnType<typeof createPinningService>> {
  service = await startFixturePinningService({ network, polls: options.polls ?? 1 })
  const connection = createPinningConnection({ vault: createCredentialVault({ path: join(mkdtempSync(join(tmpdir(), 'orivon-pinning-')), 'c.json'), storage: createFakeKeyring() }) })
  await connection.put({ url: service.url, local: true, ...(options.gateway === true && { gateway: service.url }), token: options.token ?? service.token })
  return createPinningService({ connection, fetchFor: () => fetch, stats, now: () => Date.now(), cacheMs: options.cacheMs ?? 0 })
}

/** A folder of the site, announced on the network the service fetches from. */
async function announced (files: Record<string, string> = { 'index.html': '<title>garden</title>' }): Promise<{ cid: string, root: Uint8Array }> {
  const dag = await buildDag(files)
  const cid = dag.root.toString()
  for (const [block, bytes] of dag.blocks) network.blocks.set(block, bytes)
  return { cid, root: dag.blocks.get(cid) ?? new Uint8Array() }
}

describe('keeping a folder at the service', () => {
  it('asks once, with the hint of where to fetch it, and reads it queued, pinning and then pinned', async () => {
    const pins = await connect({ polls: 1 })
    const { cid } = await announced()
    expect(await pins.keep(cid, [ORIGIN])).toBe('asked')
    expect(service.held()).toEqual([expect.objectContaining({ cid, origins: [ORIGIN] })])
    const seen: string[] = []
    for (let read = 0; read < 4; read += 1) seen.push((await pins.states([cid])).get(cid)?.state ?? 'missing')
    expect(seen).toEqual(['pinning', 'pinned', 'pinned', 'pinned'])
    expect(lines).toContain('[ipfs-pinning] keep: asked')
  })

  it('never puts the token anywhere but the Authorization header', async () => {
    const pins = await connect()
    const { cid } = await announced()
    await pins.keep(cid, [ORIGIN])
    await pins.states([cid])
    await pins.release(cid)
    expect(service.requests.length).toBeGreaterThan(3)
    for (const request of service.requests) {
      expect(request.authorized).toBe(true)
      expect(`${request.path}${request.query}${request.body}`).not.toContain(service.token)
    }
    expect(JSON.stringify(stats.reading())).not.toContain(service.token)
    expect(lines.join('\n')).not.toContain(service.token)
    expect(lines.join('\n')).not.toContain(cid)
  })

  it('does not ask a second time for a folder it holds, and replaces a failed request', async () => {
    const pins = await connect({ polls: 3 })
    const { cid } = await announced()
    expect(await pins.keep(cid, [])).toBe('asked')
    expect(await pins.keep(cid, [])).toBe('already-held')
    expect(service.requests.filter((request) => request.method === 'POST')).toHaveLength(1)
    service.behave('fail')
    expect((await pins.states([cid])).get(cid)).toEqual({ state: 'failed', reason: 'no provider of the content could be reached' })
    service.behave('normal')
    expect(await pins.keep(cid, [])).toBe('asked')
    expect(service.requests.filter((request) => request.method === 'POST')).toHaveLength(2)
    expect(service.held()).toHaveLength(1)
  })

  it('is told by outcome when the service cannot do it, and nothing is thrown', async () => {
    const pins = await connect()
    const { cid } = await announced()
    service.behave('funds')
    expect(await pins.keep(cid, [])).toBe('funds')
    service.behave('unauthorized-all')
    expect(await pins.keep(cid, [])).toBe('token')
    service.behave('broken')
    expect(await pins.keep(cid, [])).toBe('shape')
    expect(lines.filter((line) => line.startsWith('[ipfs-pinning] keep:'))).toEqual(['[ipfs-pinning] keep: funds', '[ipfs-pinning] keep: token', '[ipfs-pinning] keep: shape'])
  })

  it('shows a folder the service refused as failed, with its reason in words, until it is asked again', async () => {
    const pins = await connect({ polls: 3 })
    const { cid } = await announced()
    service.behave('funds')
    expect(await pins.keep(cid, [])).toBe('funds')
    expect((await pins.states([cid])).get(cid)).toEqual({ state: 'failed', reason: 'the service says the account has no funds left' })
    service.behave('normal')
    expect(await pins.keep(cid, [])).toBe('asked')
    expect((await pins.states([cid])).get(cid)?.state).toBe('queued')
  })

  it('answers no-service when none is set', async () => {
    service = await startFixturePinningService()
    const connection = createPinningConnection({ vault: createCredentialVault({ path: join(mkdtempSync(join(tmpdir(), 'orivon-pinning-')), 'c.json'), storage: createFakeKeyring() }) })
    const pins = createPinningService({ connection, fetchFor: () => fetch, stats, now: () => Date.now() })
    const { cid } = await announced()
    expect(await pins.keep(cid, [])).toBe('no-service')
    expect(await pins.name()).toBeUndefined()
    expect((await pins.states([cid])).get(cid)).toEqual({ state: 'none' })
    expect(service.requests).toEqual([])
  })
})

describe('what the browser says the service holds', () => {
  it('never shows pinned for a folder the service says it holds under another content id', async () => {
    const pins = await connect({ polls: 0 })
    const { cid } = await announced()
    await pins.keep(cid, [])
    service.behave('lie')
    for (let read = 0; read < 3; read += 1) {
      const reading = (await pins.states([cid])).get(cid)
      expect(reading?.state).toBe('unknown')
      expect(reading?.reason).toContain('different content id')
    }
  })

  it('shows what the service cannot be asked as unknown, in words, and not as a state of the folder', async () => {
    const pins = await connect()
    const { cid } = await announced()
    await pins.keep(cid, [])
    service.behave('unauthorized-all')
    expect((await pins.states([cid])).get(cid)).toEqual({ state: 'unknown', reason: 'the service did not accept the token' })
  })

  it('asks for the folders in batches, and again only when the last reading is old', async () => {
    const pins = await connect({ cacheMs: 60_000 })
    const { cid } = await announced()
    await pins.keep(cid, [])
    service.requests.length = 0
    await pins.states([cid])
    await pins.states([cid])
    expect(service.requests.filter((request) => request.method === 'GET')).toHaveLength(1)
    const many = await Promise.all(Array.from({ length: 40 }, async (_, index) => (await announced({ [`f${String(index)}.txt`]: String(index) })).cid))
    service.requests.length = 0
    const readings = await pins.states(many)
    expect(readings.size).toBe(40)
    expect(service.requests.filter((request) => request.method === 'GET')).toHaveLength(3)
  })
})

describe('the service\'s own gateway', () => {
  it('shows pinned only when the first block it serves is the one the content id names', async () => {
    const pins = await connect({ polls: 0, gateway: true })
    const { cid } = await announced()
    await pins.keep(cid, [])
    await pins.states([cid])
    expect((await pins.states([cid])).get(cid)).toEqual({ state: 'pinned' })
  })

  it('does not show pinned for a gateway that answers other bytes', async () => {
    const pins = await connect({ polls: 0, gateway: true })
    const { cid } = await announced()
    await pins.keep(cid, [])
    await pins.states([cid])
    service.behave('wrong-bytes')
    const reading = (await pins.states([cid])).get(cid)
    expect(reading?.state).toBe('failed')
    expect(reading?.reason).toContain('gateway')
  })

  it('waits at pinning when the gateway does not have the block yet', async () => {
    const pins = await connect({ polls: 0, gateway: true })
    const { cid } = await announced()
    await pins.keep(cid, [])
    await pins.states([cid])
    network.blocks.delete(cid)
    const reading = (await pins.states([cid])).get(cid)
    expect(reading?.state).toBe('pinning')
    expect(reading?.reason).toContain('gateway')
  })
})

describe('releasing a folder', () => {
  it('removes the pins of that folder alone, and the others stay', async () => {
    const pins = await connect({ polls: 0 })
    const one = await announced({ 'a.txt': 'one' })
    const two = await announced({ 'b.txt': 'two' })
    await pins.keep(one.cid, [])
    await pins.keep(two.cid, [])
    expect(await pins.release(one.cid)).toBe('released')
    expect(service.held().map((pin) => pin.cid)).toEqual([two.cid])
    expect(await pins.release(one.cid)).toBe('nothing-held')
    expect((await pins.states([one.cid])).get(one.cid)).toEqual({ state: 'none' })
  })

  it('lets go of the listed folders in one round, and leaves a pin the person made by hand', async () => {
    const pins = await connect({ polls: 0 })
    const folders = await Promise.all(['a', 'b', 'c'].map(async (name) => await announced({ [`${name}.txt`]: name })))
    for (const folder of folders) await pins.keep(folder.cid, [])
    const byHand = (await announced({ 'hand.txt': 'hand' })).cid
    service.pinByHand(byHand)
    service.requests.length = 0
    expect(await pins.releaseMany([folders[0]?.cid ?? '', folders[1]?.cid ?? ''])).toBe('released')
    expect(service.requests.filter((request) => request.method === 'GET')).toHaveLength(1)
    expect(service.held().map((pin) => pin.cid).sort()).toEqual([folders[2]?.cid ?? '', byHand].sort())
    expect(await pins.releaseMany([folders[0]?.cid ?? ''])).toBe('nothing-held')
    expect(lines.filter((line) => line.startsWith('[ipfs-pinning] release:')).slice(-2)).toEqual(['[ipfs-pinning] release: released', '[ipfs-pinning] release: nothing-held'])
  })

  it('reports a service that refuses to remove it, and still shows the folder as held', async () => {
    const pins = await connect({ polls: 0 })
    const { cid } = await announced()
    await pins.keep(cid, [])
    service.behave('unauthorized-all')
    expect(await pins.release(cid)).toBe('token')
    service.behave('normal')
    expect(service.held()).toHaveLength(1)
  })
})

describe('releasing a folder the person also pinned at the service themselves', () => {
  it('removes the pin the browser made and leaves the one the person made for the very same folder', async () => {
    const pins = await connect({ polls: 0 })
    const { cid } = await announced()
    await pins.keep(cid, [])
    service.pinByHand(cid, 'my backup')
    expect(service.held().map((pin) => pin.name)).toEqual([`Orivon ${cid.slice(0, 16)}`, 'my backup'])
    expect(await pins.release(cid)).toBe('released')
    expect(service.held().map((pin) => pin.name)).toEqual(['my backup'])
    expect(service.requests.filter((request) => request.method === 'DELETE').map((request) => request.path)).toHaveLength(1)
  })

  it('says nothing was held, and sends no delete, when every pin of the folder is the person\'s own', async () => {
    const pins = await connect({ polls: 0 })
    const { cid } = await announced()
    service.pinByHand(cid, 'my backup')
    service.pinByHand(cid, 'Orivon notes of mine')
    expect(await pins.release(cid)).toBe('nothing-held')
    expect(await pins.releaseMany([cid])).toBe('nothing-held')
    expect(service.requests.filter((request) => request.method === 'DELETE')).toEqual([])
    expect(service.held()).toHaveLength(2)
    expect(lines.filter((line) => line.startsWith('[ipfs-pinning] release:'))).toEqual(['[ipfs-pinning] release: nothing-held', '[ipfs-pinning] release: nothing-held'])
  })

  it('does not take a pin as the browser\'s for a name that starts alike but names another folder', async () => {
    const pins = await connect({ polls: 0 })
    const { cid } = await announced()
    const other = (await announced({ 'other.txt': 'another folder' })).cid
    service.pinByHand(cid, `Orivon ${other.slice(0, 16)}`)
    expect(await pins.release(cid)).toBe('nothing-held')
    expect(service.held()).toHaveLength(1)
  })

  it('lets go of the browser\'s pins of several folders in one round while a pin of the person for one of them stays', async () => {
    const pins = await connect({ polls: 0 })
    const first = (await announced({ 'a.txt': 'a' })).cid
    const second = (await announced({ 'b.txt': 'b' })).cid
    await pins.keep(first, [])
    await pins.keep(second, [])
    service.pinByHand(second, 'my backup')
    expect(await pins.releaseMany([first, second])).toBe('released')
    expect(service.held().map((pin) => [pin.cid, pin.name])).toEqual([[second, 'my backup']])
  })
})

describe('asking again for a folder after a pin of it failed', () => {
  it('replaces the failed pin the browser made, and leaves a failed pin the person made', async () => {
    const pins = await connect({ polls: 3 })
    const { cid } = await announced()
    service.pinByHand(cid, 'my backup', 'failed')
    expect(await pins.keep(cid, [])).toBe('asked')
    expect(service.held().map((pin) => pin.name)).toEqual(['my backup', `Orivon ${cid.slice(0, 16)}`])
    service.behave('fail')
    expect((await pins.states([cid])).get(cid)?.state).toBe('failed')
    service.behave('normal')
    expect(await pins.keep(cid, [])).toBe('asked')
    expect(service.held().map((pin) => pin.name)).toEqual(['my backup', `Orivon ${cid.slice(0, 16)}`])
    expect(service.requests.filter((request) => request.method === 'DELETE')).toHaveLength(1)
  })
})

describe('releasing a folder that another caller still keeps', () => {
  /** Reads the cids the fixture service holds, in order. */
  const heldCids = (): string[] => service.held().map((pin) => pin.cid)

  it('asks the service nothing, keeps the copy, and counts the folder as kept for another', async () => {
    const pins = await connect({ polls: 0 })
    const { cid } = await announced()
    await pins.keep(cid, [])
    service.requests.length = 0
    expect(await pins.releaseMany([cid], undefined, async () => new Set([cid]))).toBe('kept-for-another')
    expect(await pins.release(cid, undefined, async () => new Set([cid]))).toBe('kept-for-another')
    expect(service.requests).toEqual([])
    expect(heldCids()).toEqual([cid])
    expect(stats.reading().releases).toMatchObject({ 'kept-for-another': 2, released: 0 })
    expect(lines.filter((line) => line.startsWith('[ipfs-pinning] release:'))).toEqual(['[ipfs-pinning] release: kept-for-another', '[ipfs-pinning] release: kept-for-another'])
    expect(lines.join('\n')).not.toContain(cid)
  })

  it('lets go of the folders no other caller keeps and leaves the one another does, in one round', async () => {
    const pins = await connect({ polls: 0 })
    const shared = await announced({ 's.txt': 'shared' })
    const mine = await announced({ 'm.txt': 'mine' })
    await pins.keep(shared.cid, [])
    await pins.keep(mine.cid, [])
    service.requests.length = 0
    expect(await pins.releaseMany([shared.cid, mine.cid], undefined, async () => new Set([shared.cid]))).toBe('released')
    expect(heldCids()).toEqual([shared.cid])
    expect(service.requests.filter((request) => request.method === 'GET')).toHaveLength(1)
    expect(stats.reading().releases).toMatchObject({ 'kept-for-another': 1, released: 1 })
  })

  it('lets go of a folder once the other caller no longer keeps it', async () => {
    const pins = await connect({ polls: 0 })
    const { cid } = await announced()
    await pins.keep(cid, [])
    let others = new Set([cid])
    expect(await pins.release(cid, undefined, async () => others)).toBe('kept-for-another')
    others = new Set()
    expect(await pins.release(cid, undefined, async () => others)).toBe('released')
    expect(heldCids()).toEqual([])
  })

  it('is asked about the folders it was given and no others, and takes no spare for a folder it was not asked to release', async () => {
    const pins = await connect({ polls: 0 })
    const one = await announced({ 'a.txt': 'one' })
    const two = await announced({ 'b.txt': 'two' })
    await pins.keep(one.cid, [])
    await pins.keep(two.cid, [])
    const asked: string[][] = []
    expect(await pins.release(one.cid, undefined, async (cids) => { asked.push([...cids]); return new Set([two.cid]) })).toBe('released')
    expect(asked).toEqual([[one.cid]])
    expect(heldCids()).toEqual([two.cid])
    expect(stats.reading().releases).toMatchObject({ 'kept-for-another': 0 })
  })

  it('keeps every copy, asks the service nothing and says it may still hold one, when it cannot be told whether another caller keeps the folder', async () => {
    const pins = await connect({ polls: 0 })
    const { cid } = await announced()
    await pins.keep(cid, [])
    service.requests.length = 0
    expect(await pins.release(cid, undefined, async () => undefined)).toBe('unchecked')
    expect(await pins.release(cid, undefined, async () => { throw new Error('the node did not answer') })).toBe('unchecked')
    expect(service.requests).toEqual([])
    expect(heldCids()).toEqual([cid])
    expect(stats.reading().releases).toMatchObject({ unchecked: 2 })
    expect(stillHeldWords('unchecked')).toMatch(/may still hold a copy/)
    expect(stillHeldWords('kept-for-another')).toBeUndefined()
  })

  it('asks no one whether another caller keeps a folder when no service is set', async () => {
    service = await startFixturePinningService({ network })
    const connection = createPinningConnection({ vault: createCredentialVault({ path: join(mkdtempSync(join(tmpdir(), 'orivon-pinning-')), 'c.json'), storage: createFakeKeyring() }) })
    const pins = createPinningService({ connection, fetchFor: () => fetch, stats, now: () => Date.now(), cacheMs: 0 })
    let asked = 0
    expect(await pins.release('bafy', undefined, async () => { asked += 1; return new Set() })).toBe('no-service')
    expect(asked).toBe(0)
  })
})
