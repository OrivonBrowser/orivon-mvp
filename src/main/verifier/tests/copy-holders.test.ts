import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { HostReplies } from '../../../protocols/verifier-host/protocol.js'
import { PROFILES } from '../../route/site-partition.js'
import type { Profile } from '../../route/site-partition.js'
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

/** What the node holds: the cids each (principal, partition) pins, the partitions it fails on, and every question it was asked. */
class World {
  readonly kept = new Map<string, Set<string>>()
  readonly throwing = new Set<string>()
  readonly refusing = new Set<string>()
  readonly unavailable = new Set<string>()
  readonly asked: string[] = []
  clock = 0
  readonly parts = new CodePartitions(join(folder(), 'verifier'), () => 'a'.repeat(64))

  readonly key = (principal: string, profile: Profile | undefined): string => `${principal}|${profile ?? 'shared'}`

  keeps (principal: string, profile: Profile | undefined, ...cids: string[]): void {
    this.parts.noteKept(principal)
    this.kept.set(this.key(principal, profile), new Set([...(this.kept.get(this.key(principal, profile)) ?? []), ...cids]))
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

  holders (): ReturnType<typeof createCopyHolders> {
    return createCopyHolders({ partitions: () => this.parts, profiles: EVERY, pins: this.pins, now: () => this.clock })
  }
}

describe('which folders another caller still keeps', () => {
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
  })

  it('says it cannot tell when the host answers that a partition cannot be listed', async () => {
    const down = new World()
    down.keeps(A, undefined, X)
    down.keeps(B, undefined, Y)
    down.unavailable.add(down.key(B, undefined))
    expect(await down.holders()({ principal: A, partitions: [undefined] }, [X])).toBeUndefined()
  })

  it('says it cannot tell when the time it is given runs out before every partition was asked', async () => {
    const w = new World()
    w.keeps(A, undefined, X)
    w.keeps(B, undefined, Y)
    const holders = createCopyHolders({ partitions: () => w.parts, profiles: EVERY, pins: async (principal, profile) => { w.clock += 40_000; return await w.pins(principal, profile) }, now: () => w.clock })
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
