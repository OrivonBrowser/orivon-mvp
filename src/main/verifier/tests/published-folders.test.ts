import { describe, expect, it } from 'vitest'
import type { IpfsForgetOp, IpfsProvided } from '../../../protocols/verifier-host/keep-protocol.js'
import type { HostReplies } from '../../../protocols/verifier-host/protocol.js'
import type { Profile } from '../../route/site-partition.js'
import { createPublishedFolders } from '../published-folders.js'

const A = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const B = 'bafkreigh2akiscaildcqabsyg3dfr6chu3fgpregiymsck7e7aqa4s52zy'
const C = 'bafkreibm6jg3ux5qumhcn2b3flc3tyu6dmlb4xa7u5bf44yegnrjhc4yeq'
const ORIGIN = 'https://a.example'

interface World {
  ready: boolean
  /** What each (principal, profile) keeps. */
  kept: Record<string, string[]>
  provided: Record<string, IpfsProvided[]>
  failing: Set<string>
  asked: string[]
}

function folders (world: World, profiles: ReadonlyArray<Profile | undefined> = [undefined, 'direct', 'nym']): ReturnType<typeof createPublishedFolders> {
  return createPublishedFolders({
    principalsOf: (origin) => origin === ORIGIN ? [ORIGIN, 'code:integration'] : [],
    profiles,
    pins: async (principal, profile) => {
      const key = `${principal}|${String(profile)}`
      world.asked.push(`pins ${key}`)
      if (world.failing.has(key)) throw new Error('the host stopped')
      return { ok: true, pins: (world.kept[key] ?? []).map((cid) => ({ cid })) } as HostReplies['ipfs-pins']
    },
    publish: async (principal, profile, op: IpfsForgetOp) => {
      const key = `${principal}|${String(profile)}`
      world.asked.push(`${op.op} ${key}`)
      return { ok: true, published: { op: 'provided', provided: world.provided[key] ?? [], reachable: true } } as HostReplies['ipfs-publish']
    },
    nodeReady: () => world.ready
  })
}

const world = (): World => ({ ready: true, kept: {}, provided: {}, failing: new Set(), asked: [] })

describe('the folders a site announced, read for the panel', () => {
  it('asks nothing while the node is not running', async () => {
    const w = world()
    w.ready = false
    expect(await folders(w)(ORIGIN)).toBeUndefined()
    expect(w.asked).toEqual([])
  })

  it('lists the folders the site keeps and announces, in any profile, and leaves out what is kept and never announced', async () => {
    const w = world()
    w.kept[`${ORIGIN}|undefined`] = [A, B]
    w.provided[`${ORIGIN}|undefined`] = [{ cid: A, announced: 1 }]
    w.kept[`${ORIGIN}|nym`] = [C]
    w.provided[`${ORIGIN}|nym`] = [{ cid: C, announced: null }]
    expect(await folders(w)(ORIGIN)).toEqual([{ cid: A, announced: 'yes' }, { cid: C, announced: 'pending' }])
  })

  it('says yes when one profile has a peer take the record and another does not', async () => {
    const w = world()
    w.kept[`${ORIGIN}|direct`] = [A]
    w.provided[`${ORIGIN}|direct`] = [{ cid: A, announced: null }]
    w.kept[`${ORIGIN}|nym`] = [A]
    w.provided[`${ORIGIN}|nym`] = [{ cid: A, announced: 5 }]
    expect(await folders(w)(ORIGIN)).toEqual([{ cid: A, announced: 'yes' }])
  })

  it('does not list an announced root the partition no longer keeps', async () => {
    const w = world()
    w.provided[`${ORIGIN}|direct`] = [{ cid: A, announced: 1 }]
    expect(await folders(w)(ORIGIN)).toEqual([])
  })

  it('leaves out a partition that cannot be asked and lists the rest, and is undefined when none could be', async () => {
    const w = world()
    w.kept[`${ORIGIN}|nym`] = [A]
    w.provided[`${ORIGIN}|nym`] = [{ cid: A, announced: 1 }]
    w.failing.add(`${ORIGIN}|direct`)
    expect(await folders(w)(ORIGIN)).toEqual([{ cid: A, announced: 'yes' }])
    for (const principal of [ORIGIN, 'code:integration']) for (const profile of ['undefined', 'direct', 'nym']) w.failing.add(`${principal}|${profile}`)
    expect(await folders(w)(ORIGIN)).toBeUndefined()
  })

  it('asks nothing for an origin that keeps nothing in the node', async () => {
    const w = world()
    expect(await folders(w)('https://nobody.example')).toBeUndefined()
    expect(w.asked).toEqual([])
  })
})
