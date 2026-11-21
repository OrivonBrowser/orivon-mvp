import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { startFixturePinningService } from '../../../../test/apps/pinning-service/service.mjs'
import type { IpfsForgetOp } from '../../../protocols/verifier-host/keep-protocol.js'
import type { HostReplies } from '../../../protocols/verifier-host/protocol.js'
import { createFakeKeyring } from '../../passwords/dev-password-storage.js'
import { createPinningConnection } from '../../../packages/ipfs/main/pinning/pinning-connection.js'
import { createPinningService, stillHeldWords } from '../../../packages/ipfs/main/pinning/pinning-service.js'
import { PinningStats } from '../../../packages/ipfs/main/pinning/pinning-stats.js'
import { createCredentialVault } from '../../standards/model-providers/credential-vault.js'
import { PROFILES } from '../../route/site-partition.js'
import type { Profile } from '../../route/site-partition.js'
import { createCodeFilesForgetter, createProfileFilesForgetter } from '../code-files-forget.js'
import { CodePartitions } from '../code-partitions.js'
import { createCopyHolders } from '../copy-holders.js'

const A = 'https://a.example'
const B = 'https://b.example'
const C = 'https://c.example'
const X = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const Y = 'bafkreigh2akiscaildcqabsyg3dfr6chu3fgpregiymsck7e7aqa4s52zy'
const EVERY: readonly (Profile | undefined)[] = [undefined, ...PROFILES]
const dirs: string[] = []

afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }) })

function folder (): string {
  const dir = mkdtempSync(join(tmpdir(), 'orivon-copy-holders-'))
  dirs.push(dir)
  return dir
}

/** What the node holds: the cids each (principal, partition) pins and announces, the partitions it fails on, and every question it was asked. */
class World {
  readonly kept = new Map<string, Set<string>>()
  readonly provided = new Map<string, Set<string>>()
  readonly throwing = new Set<string>()
  readonly refusing = new Set<string>()
  readonly unavailable = new Set<string>()
  readonly strange = new Set<string>()
  readonly asked: string[] = []
  announcing = true
  clock = 0
  readonly parts = new CodePartitions(join(folder(), 'verifier'), () => 'a'.repeat(64))

  readonly key = (principal: string, profile: Profile | undefined): string => `${principal}|${profile ?? 'shared'}`

  keeps (principal: string, profile: Profile | undefined, ...cids: string[]): void {
    this.parts.noteKept(principal)
    this.kept.set(this.key(principal, profile), new Set([...(this.kept.get(this.key(principal, profile)) ?? []), ...cids]))
  }

  announces (principal: string, profile: Profile | undefined, ...cids: string[]): void {
    this.parts.noteAnnounced(principal)
    this.provided.set(this.key(principal, profile), new Set(cids))
  }

  readonly pins = async (principal: string, profile: Profile | undefined): Promise<HostReplies['ipfs-pins']> => {
    const key = this.key(principal, profile)
    this.asked.push(`pins ${key}`)
    if (this.throwing.has(key)) throw new Error('the verifier host stopped')
    if (this.refusing.has(key)) return { ok: false, failure: 'refused', reason: 'that partition is not one the host keeps in' }
    if (this.unavailable.has(key)) return { ok: false, failure: 'unavailable', reason: 'the verifier host is not listening' }
    return { ok: true, pins: [...(this.kept.get(key) ?? [])].map((cid) => ({ cid })) }
  }

  readonly unpin = async (principal: string, profile: Profile | undefined, cid: string): Promise<HostReplies['ipfs-pin']> => {
    if (this.kept.get(this.key(principal, profile))?.delete(cid) !== true) return { ok: false, failure: 'not-found', reason: 'no such pin' }
    return { ok: true, pin: { cid } }
  }

  readonly publish = async (principal: string, profile: Profile | undefined, op: IpfsForgetOp): Promise<HostReplies['ipfs-publish']> => {
    const key = this.key(principal, profile)
    this.asked.push(`${op.op} ${key}`)
    if (this.throwing.has(`publish ${key}`)) return { ok: false, failure: 'unavailable', reason: 'the node does not publish' }
    if (this.strange.has(key)) return { ok: true, published: { op: 'unprovide', cid: X } }
    if (op.op === 'provided') return { ok: true, published: { op: 'provided', provided: [...(this.provided.get(key) ?? [])].map((cid) => ({ cid, announced: 1 })), reachable: true } }
    if (op.op === 'unprovide') { this.provided.get(key)?.delete(op.cid); return { ok: true, published: { op: 'unprovide', cid: op.cid } } }
    return { ok: false, failure: 'refused', reason: 'not asked here' }
  }

  holders (): ReturnType<typeof createCopyHolders> {
    return createCopyHolders({ partitions: () => this.parts, profiles: EVERY, pins: this.pins, publish: this.publish, announcing: () => this.announcing, now: () => this.clock })
  }
}

describe('which folders another caller still keeps or announces', () => {
  it('names a folder another site pins, and none of the ones only the asking caller holds', async () => {
    const w = new World()
    w.keeps(A, undefined, X, Y)
    w.keeps(B, undefined, X)
    expect(await w.holders()({ principal: A, partitions: [undefined] }, [X, Y])).toEqual(new Set([X]))
  })

  it('does not count what the asking caller holds itself, in the partition it asks from, and asks the node nothing about it', async () => {
    const w = new World()
    w.keeps(A, undefined, X)
    expect(await w.holders()({ principal: A, partitions: [undefined] }, [X])).toEqual(new Set())
    expect(w.asked).not.toContain('pins https://a.example|shared')
  })

  it('counts the same site in another partition as another caller, since that partition still keeps the folder', async () => {
    const w = new World()
    w.keeps(A, undefined, X)
    w.keeps(A, 'nym', X)
    expect(await w.holders()({ principal: A, partitions: [undefined] }, [X])).toEqual(new Set([X]))
    expect(await w.holders()({ principal: A, partitions: ['nym'] }, [X])).toEqual(new Set([X]))
    expect(await w.holders()({ principal: A, partitions: ['direct'] }, [X])).toEqual(new Set([X]))
  })

  it('does not count the partitions the asking caller is letting go of together, so a site deleted whole is not another caller of itself', async () => {
    const w = new World()
    w.keeps(A, undefined, X)
    w.keeps(A, 'nym', X)
    expect(await w.holders()({ principal: A, partitions: [undefined, 'nym'] }, [X])).toEqual(new Set())
    w.keeps(A, 'direct', X)
    expect(await w.holders()({ principal: A, partitions: [undefined, 'nym'] }, [X])).toEqual(new Set([X]))
  })

  it('counts a folder another site announces though its pin is gone, while the node announces', async () => {
    const w = new World()
    w.keeps(A, undefined, X)
    w.keeps(B, undefined)
    w.announces(B, undefined, X)
    expect(await w.holders()({ principal: A, partitions: [undefined] }, [X])).toEqual(new Set([X]))
    w.announcing = false
    expect(await w.holders()({ principal: A, partitions: [undefined] }, [X])).toEqual(new Set())
  })

  it('asks what a site announces only for a site that asked the node to announce', async () => {
    const w = new World()
    w.keeps(A, undefined, X)
    w.keeps(B, undefined, Y)
    await w.holders()({ principal: A, partitions: [undefined] }, [X])
    expect(w.asked.some((line) => line.startsWith('provided'))).toBe(false)
  })

  it('takes a partition the host refuses for one that holds nothing, and goes on to the next', async () => {
    const w = new World()
    w.keeps(A, undefined, X)
    w.keeps(B, undefined, X)
    w.keeps(C, 'nym', X)
    w.refusing.add(w.key(B, undefined))
    expect(await w.holders()({ principal: A, partitions: [undefined] }, [X])).toEqual(new Set([X]))
  })

  it('says it cannot tell when a partition cannot be asked, whatever the other partitions held', async () => {
    const w = new World()
    w.keeps(A, undefined, X)
    w.keeps(B, 'nym', Y)
    w.throwing.add(w.key(B, 'direct'))
    expect(await w.holders()({ principal: A, partitions: [undefined] }, [X])).toBeUndefined()
    const failing = new World()
    failing.keeps(A, undefined, X)
    failing.keeps(B, undefined)
    failing.announces(B, undefined)
    failing.throwing.add(`publish ${failing.key(B, undefined)}`)
    expect(await failing.holders()({ principal: A, partitions: [undefined] }, [X])).toBeUndefined()
  })

  it('says it cannot tell when the host answers that a partition cannot be listed, or answers a list of another kind', async () => {
    const down = new World()
    down.keeps(A, undefined, X)
    down.keeps(B, undefined, Y)
    down.unavailable.add(down.key(B, undefined))
    expect(await down.holders()({ principal: A, partitions: [undefined] }, [X])).toBeUndefined()
    const odd = new World()
    odd.keeps(A, undefined, X)
    odd.keeps(B, undefined)
    odd.announces(B, undefined, Y)
    odd.strange.add(odd.key(B, undefined))
    expect(await odd.holders()({ principal: A, partitions: [undefined] }, [X])).toBeUndefined()
  })

  it('says it cannot tell when the time it is given runs out before every partition was asked', async () => {
    const w = new World()
    w.keeps(A, undefined, X)
    w.keeps(B, undefined, Y)
    const holders = createCopyHolders({ partitions: () => w.parts, profiles: EVERY, pins: async (principal, profile) => { w.clock += 40_000; return await w.pins(principal, profile) }, publish: w.publish, announcing: () => false, now: () => w.clock })
    expect(await holders({ principal: A, partitions: [undefined] }, [X])).toBeUndefined()
  })

  it('stops asking once every folder was found held, and asks no one when no other site ever kept anything', async () => {
    const w = new World()
    w.keeps(A, undefined, X)
    w.keeps(B, undefined, X)
    w.keeps(C, undefined, X)
    expect(await w.holders()({ principal: A, partitions: [undefined] }, [X])).toEqual(new Set([X]))
    expect(w.asked.some((line) => line.includes(C))).toBe(false)
    const alone = new World()
    alone.keeps(A, undefined, X)
    expect(await alone.holders()({ principal: A, partitions: EVERY }, [X])).toEqual(new Set())
    expect(alone.asked).toEqual([])
  })
})

type Service = Awaited<ReturnType<typeof startFixturePinningService>>

/** A pinning service on a loopback port, the browser's service for it, and the stats it counts in. */
async function pinningService (): Promise<{ service: Service, pinning: ReturnType<typeof createPinningService>, stats: PinningStats }> {
  const service = await startFixturePinningService({ network: { blocks: new Map() }, polls: 0 })
  const connection = createPinningConnection({ vault: createCredentialVault({ path: join(folder(), 'c.json'), storage: createFakeKeyring() }) })
  await connection.put({ url: service.url, local: true, token: service.token })
  const stats = new PinningStats(() => {}, () => true)
  return { service, pinning: createPinningService({ connection, fetchFor: () => fetch, stats, now: () => Date.now(), cacheMs: 0 }), stats }
}

describe('a Delete lets go of a folder at the pinning service only when no other site keeps it', () => {
  const services: Service[] = []
  afterEach(async () => { for (const service of services.splice(0)) await service.close() })

  async function setup (): Promise<{ w: World, service: Service, stats: PinningStats, forget: (principal: string) => Promise<void>, forgetIn: (principal: string, profile: Profile) => Promise<void> }> {
    const w = new World()
    const made = await pinningService()
    services.push(made.service)
    await made.pinning.keep(X, [])
    made.service.requests.length = 0
    const deps = {
      partitions: () => w.parts,
      pins: w.pins,
      unpin: w.unpin,
      release: async (cids: readonly string[], others: Parameters<typeof made.pinning.releaseMany>[2]) => stillHeldWords(await made.pinning.releaseMany(cids, undefined, others)),
      othersHolding: w.holders()
    }
    return { w, service: made.service, stats: made.stats, forget: createCodeFilesForgetter({ ...deps, profiles: EVERY }), forgetIn: createProfileFilesForgetter(deps) }
  }

  it('asks the service to release nothing for the first site that deletes, and the folder for the second', async () => {
    const { w, service, stats, forget } = await setup()
    w.keeps(A, undefined, X)
    w.keeps(B, undefined, X)
    await forget(A)
    expect(service.requests).toEqual([])
    expect(service.held().map((pin) => pin.cid)).toEqual([X])
    expect(stats.reading().releases).toMatchObject({ 'kept-for-another': 1, released: 0 })
    await forget(B)
    expect(service.requests.filter((request) => request.method === 'DELETE')).toHaveLength(1)
    expect(service.held()).toEqual([])
    expect(stats.reading().releases).toMatchObject({ 'kept-for-another': 1, released: 1 })
  })

  it('lets a site that never kept the folder delete without the service being asked about it', async () => {
    const { w, service, forget } = await setup()
    w.keeps(A, undefined, X)
    w.keeps(B, undefined, X)
    w.keeps(C, undefined)
    await forget(C)
    expect(service.requests).toEqual([])
    expect(service.held().map((pin) => pin.cid)).toEqual([X])
    expect(w.kept.get(w.key(A, undefined))?.has(X)).toBe(true)
  })

  it('lets go of the folder when the one site kept it in two partitions and is deleted whole, since it is not another site to itself', async () => {
    const { w, service, forget } = await setup()
    w.keeps(A, undefined, X)
    w.keeps(A, 'nym', X)
    await forget(A)
    expect(service.requests.filter((request) => request.method === 'DELETE')).toHaveLength(1)
    expect(service.held()).toEqual([])
  })

  it('keeps the copy when a site loses the storage of one profile and still keeps the folder in another partition, and lets go of it with the last', async () => {
    const { w, service, stats, forgetIn } = await setup()
    w.keeps(A, 'direct', X)
    w.keeps(A, 'nym', X)
    await forgetIn(A, 'nym')
    expect(service.requests).toEqual([])
    expect(service.held().map((pin) => pin.cid)).toEqual([X])
    expect(stats.reading().releases).toMatchObject({ 'kept-for-another': 1 })
    await forgetIn(A, 'direct')
    expect(service.held()).toEqual([])
  })

  it('keeps the copy and says the service may still hold it when it cannot be told whether another site keeps the folder', async () => {
    const { w, service, forget } = await setup()
    w.keeps(A, undefined, X)
    w.keeps(B, undefined, Y)
    w.throwing.add(w.key(B, 'direct'))
    await expect(forget(A)).rejects.toThrow(/could not be checked whether another site still keeps it/)
    expect(service.requests).toEqual([])
    expect(service.held().map((pin) => pin.cid)).toEqual([X])
  })

  it('still lets go of the pins in the node, whatever the service is told', async () => {
    const { w, forget } = await setup()
    w.keeps(A, undefined, X)
    w.keeps(B, undefined, X)
    await forget(A)
    expect(w.kept.get(w.key(A, undefined))?.size).toBe(0)
    expect(w.kept.get(w.key(B, undefined))?.has(X)).toBe(true)
  })
})
