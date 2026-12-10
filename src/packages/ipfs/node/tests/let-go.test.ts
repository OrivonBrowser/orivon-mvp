import { describe, expect, it } from 'vitest'
import { lacksWords } from '../../../../protocols/verifier-host/keep-words.js'
import { createSiteForget } from '../forget.js'
import { siteLetGo, withdrawnUnder } from '../let-go.js'
import type { PublishOps } from '../publish.js'
import { memoryList } from './memory-list.test-helpers.js'

// What the page lets go of when the browser says a space was retired and an id was ended by a Delete: the announces under the space, and the names and keys under the id.

const SPACE = 'a'.repeat(43)
const SITE_A = 'c'.repeat(43)
const SITE_B = 'd'.repeat(43)
const ROOT = 'bafkreibm6jg3ux5qumhcn2b3flc3tyu6dmlb4xa7u5bf44yegnrjhc4yeq'
const OTHER_ROOT = 'bafkreigh2akiscaildcqabsyg3dfr6chu3fgpregiymsck7e7aqa4s52zy'

type Run = PublishOps['run']
type Request = Parameters<Run>[0]
type Reply = Awaited<ReturnType<Run>>

/** A node that announces and keeps keys, answering the page's own asks and nothing else: what it holds is in `announced` (by space) and `keys` (by site id). */
function fakeNode (options: { readonly down?: () => boolean, readonly failDelete?: string } = {}) {
  const announced = new Map<string, string[]>()
  const keys = new Map<string, string[]>()
  const asked: string[] = []
  const run: Run = async (request: Request): Promise<Reply> => {
    asked.push(`${request.op.op}${request.siteId === undefined ? '' : ` ${request.siteId}`}`)
    if (options.down?.() === true) return { ok: false, failure: 'unavailable', reason: 'the node does not answer' } as Reply
    const op = request.op
    if (op.op === 'provided') return { ok: true, published: { op: 'provided', reachable: true, provided: (announced.get(request.space ?? '') ?? []).map((cid) => ({ cid, announced: 1 })) } } as Reply
    if (op.op === 'unprovide') {
      const held = announced.get(request.space ?? '') ?? []
      if (!held.includes(op.cid)) return { ok: false, failure: 'not-found', reason: 'not announced' } as Reply
      announced.set(request.space ?? '', held.filter((cid) => cid !== op.cid))
      return { ok: true, published: { op: 'unprovide', cid: op.cid } } as Reply
    }
    if (op.op === 'keys') return { ok: true, published: { op: 'keys', keys: (keys.get(request.siteId ?? '') ?? []).map((label) => ({ label, name: 'k51', cid: null, sequence: null, published: null })) } } as Reply
    if (op.op === 'key-delete') {
      if (op.label === options.failDelete) return { ok: false, failure: 'limit', reason: 'the node refused' } as Reply
      keys.set(request.siteId ?? '', (keys.get(request.siteId ?? '') ?? []).filter((label) => label !== op.label))
      return { ok: true, published: { op: 'key-delete', label: op.label } } as Reply
    }
    return { ok: false, failure: 'refused', reason: 'not asked here' } as Reply
  }
  return { publishOps: { run } as Pick<PublishOps, 'run'>, announced, keys, asked }
}

describe('the announces the page withdraws under a space the browser retired', () => {
  it('withdraws every root announced under the space and no other space\'s, and says so', async () => {
    const node = fakeNode()
    node.announced.set(SPACE, [ROOT, OTHER_ROOT])
    node.announced.set('b'.repeat(43), [ROOT])
    expect(await withdrawnUnder(node.publishOps, SPACE)).toBe(true)
    expect(node.announced.get(SPACE)).toEqual([])
    expect(node.announced.get('b'.repeat(43))).toEqual([ROOT])
  })

  it('asks the node nothing more when the space announces nothing', async () => {
    const node = fakeNode()
    expect(await withdrawnUnder(node.publishOps, SPACE)).toBe(true)
    expect(node.asked).toEqual(['provided'])
  })

  it('is false, and leaves the space to be let go of again, when the node cannot be asked', async () => {
    const node = fakeNode({ down: () => true })
    expect(await withdrawnUnder(node.publishOps, SPACE)).toBe(false)
  })

  it('takes a node that was not started to publish, or that refuses the space, for one that announces nothing there', async () => {
    const lacks: Run = async () => ({ ok: false, failure: 'unavailable', reason: lacksWords('provide') }) as Reply
    const refuses: Run = async () => ({ ok: false, failure: 'refused', reason: 'not a space it keeps in' }) as Reply
    expect(await withdrawnUnder({ run: lacks }, SPACE)).toBe(true)
    expect(await withdrawnUnder({ run: refuses }, SPACE)).toBe(true)
  })

  it('is false when a root could not be withdrawn, and true when the node says it does not announce it', async () => {
    const stuck: Run = async (request) => request.op.op === 'provided'
      ? { ok: true, published: { op: 'provided', reachable: true, provided: [{ cid: ROOT, announced: 1 }] } } as Reply
      : { ok: false, failure: 'limit', reason: 'the node refused' } as Reply
    expect(await withdrawnUnder({ run: stuck }, SPACE)).toBe(false)
    const gone: Run = async (request) => request.op.op === 'provided'
      ? { ok: true, published: { op: 'provided', reachable: true, provided: [{ cid: ROOT, announced: 1 }] } } as Reply
      : { ok: false, failure: 'not-found', reason: 'not announced' } as Reply
    expect(await withdrawnUnder({ run: gone }, SPACE)).toBe(true)
  })
})

describe('what the page lets go of for an id a Delete ended', () => {
  it('forgets the names the id kept and deletes every key the node made for it, and the keys of another id stay', async () => {
    const node = fakeNode()
    node.keys.set(SITE_A, ['blog', 'docs'])
    node.keys.set(SITE_B, ['blog'])
    const forgotten: string[] = []
    expect(await siteLetGo({ publishOps: node.publishOps, forgetNames: async (id) => { forgotten.push(id) } }, SITE_A, SPACE)).toBe(true)
    expect(forgotten).toEqual([SITE_A])
    expect(node.keys.get(SITE_A)).toEqual([])
    expect(node.keys.get(SITE_B)).toEqual(['blog'])
  })

  it('lets go of the names even when the node cannot be asked, and says false so the id stays pending', async () => {
    const node = fakeNode({ down: () => true })
    const forgotten: string[] = []
    expect(await siteLetGo({ publishOps: node.publishOps, forgetNames: async (id) => { forgotten.push(id) } }, SITE_A, SPACE)).toBe(false)
    expect(forgotten).toEqual([SITE_A])
  })

  it('says false when the node kept a key, and has deleted the others', async () => {
    const node = fakeNode({ failDelete: 'docs' })
    node.keys.set(SITE_A, ['blog', 'docs'])
    expect(await siteLetGo({ publishOps: node.publishOps, forgetNames: async () => {} }, SITE_A, SPACE)).toBe(false)
    expect(node.keys.get(SITE_A)).toEqual(['docs'])
  })

  it('takes a key the node says it does not have for deleted, and a space it refuses for one that holds none', async () => {
    const refuses: Run = async () => ({ ok: false, failure: 'refused', reason: 'not a scope it keeps in' }) as Reply
    expect(await siteLetGo({ publishOps: { run: refuses }, forgetNames: async () => {} }, SITE_A, SPACE)).toBe(true)
  })

  it('tells how many ended ids are still pending as it writes and reads them, and none when the list cannot be read', async () => {
    const written = memoryList()
    const counts: number[] = []
    const forget = createSiteForget({ pending: written, letGo: async () => false, counted: (pending) => { counts.push(pending) } })
    expect(await forget.record([SITE_A, SITE_B], [SPACE])).toBe(true)
    await forget.retry()
    expect(counts.at(-1)).toBe(2)
    const letting = createSiteForget({ pending: written, letGo: async () => true, counted: (pending) => { counts.push(pending) } })
    await letting.retry()
    expect(counts.at(-1)).toBe(0)
    expect(written.stored).toEqual([])
    const before = counts.length
    written.breakReads = true
    await letting.retry()
    expect(counts).toHaveLength(before)
  })

  it('keeps an id written down while the node cannot be asked, and lets go of it at the next start from what was written', async () => {
    const written = memoryList()
    let reachable = false
    const node = fakeNode({ down: () => !reachable })
    node.keys.set(SITE_A, ['blog'])
    const letGo = async (id: string, space: string | undefined): Promise<boolean> => await siteLetGo({ publishOps: node.publishOps, forgetNames: async () => {} }, id, space)
    const first = createSiteForget({ pending: written, letGo })
    expect(await first.record([SITE_A], [SPACE])).toBe(true)
    await first.retry()
    expect(await written.read()).toEqual([SITE_A])
    expect(node.keys.get(SITE_A)).toEqual(['blog'])
    // The page starts again over the same storage, and the node answers.
    reachable = true
    const second = createSiteForget({ pending: written, letGo })
    await second.retry()
    expect(await written.read()).toEqual([])
    expect(node.keys.get(SITE_A)).toEqual([])
  })
})
