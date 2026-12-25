import { describe, expect, it } from 'vitest'
import { lacksWords } from '../../integration/keep-words.js'
import { createForget, createSiteForget, siteForgetHandler, takeEndedIds } from '../forget.js'
import type { Keeps } from '../keep.js'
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
    expect(await siteLetGo({ publishOps: node.publishOps, forgetNames: async (id) => { forgotten.push(id); return true } }, SITE_A, SPACE)).toBe(true)
    expect(forgotten).toEqual([SITE_A])
    expect(node.keys.get(SITE_A)).toEqual([])
    expect(node.keys.get(SITE_B)).toEqual(['blog'])
  })

  it('lets go of the names even when the node cannot be asked, and says false so the id stays pending', async () => {
    const node = fakeNode({ down: () => true })
    const forgotten: string[] = []
    expect(await siteLetGo({ publishOps: node.publishOps, forgetNames: async (id) => { forgotten.push(id); return true } }, SITE_A, SPACE)).toBe(false)
    expect(forgotten).toEqual([SITE_A])
  })

  it('says false when the node kept a key, and has deleted the others', async () => {
    const node = fakeNode({ failDelete: 'docs' })
    node.keys.set(SITE_A, ['blog', 'docs'])
    expect(await siteLetGo({ publishOps: node.publishOps, forgetNames: async () => true }, SITE_A, SPACE)).toBe(false)
    expect(node.keys.get(SITE_A)).toEqual(['docs'])
  })

  it('says false when the node did not let go of a name, and deletes the keys all the same', async () => {
    const node = fakeNode()
    node.keys.set(SITE_A, ['blog'])
    expect(await siteLetGo({ publishOps: node.publishOps, forgetNames: async () => false }, SITE_A, SPACE)).toBe(false)
    expect(node.keys.get(SITE_A)).toEqual([])
  })

  it('takes a key the node says it does not have for deleted, and a space it refuses for one that holds none', async () => {
    const refuses: Run = async () => ({ ok: false, failure: 'refused', reason: 'not a scope it keeps in' }) as Reply
    expect(await siteLetGo({ publishOps: { run: refuses }, forgetNames: async () => true }, SITE_A, SPACE)).toBe(true)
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
    const letGo = async (id: string, space: string | undefined): Promise<boolean> => await siteLetGo({ publishOps: node.publishOps, forgetNames: async () => true }, id, space)
    const first = createSiteForget({ pending: written, letGo })
    expect(await first.record([SITE_A], [SPACE])).toBe(true)
    await first.retry()
    expect(await written.read()).toEqual([`${SITE_A}|${SPACE}`])
    expect(node.keys.get(SITE_A)).toEqual(['blog'])
    // The page starts again over the same storage, and the node answers.
    reachable = true
    const second = createSiteForget({ pending: written, letGo })
    await second.retry()
    expect(await written.read()).toEqual([])
    expect(node.keys.get(SITE_A)).toEqual([])
  })
})

const INTEGRATION = 'e'.repeat(43)

/** The page's `onForget`, over a node that holds keys under the ids it names. */
function pageWith (node: ReturnType<typeof fakeNode>, pending = memoryList(), letGoSpaces: Array<string | undefined> = []) {
  const sites = createSiteForget({
    pending,
    letGo: async (id, space) => {
      letGoSpaces.push(space)
      return await siteLetGo({ publishOps: node.publishOps, forgetNames: async () => true }, id, space)
    }
  })
  const spaces = createForget({ keeps: { pins: async () => ({ ok: true, pins: [] }), pin: async () => ({ ok: true, pin: { cid: ROOT } }) } as unknown as Pick<Keeps, 'pins' | 'pin'>, reader: { forget: () => {}, forgetAll: () => {} }, pending: memoryList(), emptyStore: async () => {} })
  return { sites, onForget: siteForgetHandler(spaces, sites), pending }
}

describe('what the page lets go of for the id of an integration that was removed', () => {
  it('is told alone, with no stamp, and lets go of the names and every key under it as for a site, and no other id\'s', async () => {
    const node = fakeNode()
    node.keys.set(INTEGRATION, ['blog', 'docs'])
    node.keys.set(SITE_A, ['blog'])
    const spaces: Array<string | undefined> = []
    const page = pageWith(node, memoryList(), spaces)
    await page.onForget([], false, [INTEGRATION])
    await page.sites.retry()
    expect(node.keys.get(INTEGRATION)).toEqual([])
    expect(node.keys.get(SITE_A)).toEqual(['blog'])
    expect(await page.pending.read()).toEqual([])
    expect(spaces).toEqual([undefined])
  })

  it('keeps it written down while the node cannot be asked, and lets go of it at the page\'s next start', async () => {
    let reachable = false
    const node = fakeNode({ down: () => !reachable })
    node.keys.set(INTEGRATION, ['blog'])
    const first = pageWith(node)
    await first.onForget([], false, [INTEGRATION])
    await first.sites.retry()
    expect(await first.pending.read()).toEqual([INTEGRATION])
    reachable = true
    const second = pageWith(node, first.pending)
    await second.sites.retry()
    expect(node.keys.get(INTEGRATION)).toEqual([])
    expect(await first.pending.read()).toEqual([])
  })
})

describe('the space an ended id is let go of in', () => {
  it('is the space of the Delete that ended it, for each id, and is still there after the page started again', async () => {
    let unreachable = true
    const node = fakeNode({ down: () => unreachable })
    const pending = memoryList()
    const first: string[] = []
    const forget = createSiteForget({ pending, letGo: async (id, space) => { first.push(`${id}@${String(space)}`); return false } })
    expect(await forget.record([SITE_A], [SPACE])).toBe(true)
    expect(await forget.record([SITE_B], ['b'.repeat(43), SPACE])).toBe(true)
    expect(await forget.record([INTEGRATION], [])).toBe(true)
    await forget.retry()
    expect(first).toEqual([`${SITE_A}@${SPACE}`, `${SITE_B}@${'b'.repeat(43)}`, `${INTEGRATION}@undefined`])
    unreachable = false
    const again: string[] = []
    const restarted = createSiteForget({ pending, letGo: async (id, space) => { again.push(`${id}@${String(space)}`); return await siteLetGo({ publishOps: node.publishOps, forgetNames: async () => true }, id, space) } })
    await restarted.retry()
    expect(again).toEqual(first)
    expect(await pending.read()).toEqual([])
  })

  it('reads a list an earlier build wrote, which holds the ids alone, and lets go of each with no space', async () => {
    const pending = memoryList()
    await pending.write([SITE_A, SITE_B])
    const spaces: Array<string | undefined> = []
    const sites = createSiteForget({ pending, letGo: async (_id, space) => { spaces.push(space); return true } })
    await sites.retry()
    expect(spaces).toEqual([undefined, undefined])
    expect(await pending.read()).toEqual([])
  })
})

describe('the ids of an earlier version\'s Delete that the browser hands the page once', () => {
  it('are written down as pending, with no space, and let go of; the answer is carried only once they are committed', async () => {
    const node = fakeNode()
    node.keys.set(SITE_A, ['blog'])
    const spaces: Array<string | undefined> = []
    const page = pageWith(node, memoryList(), spaces)
    expect(await takeEndedIds(JSON.stringify({ v: 1, ended: [SITE_A, SITE_B] }), page.sites)).toBe('carried')
    await page.sites.retry()
    expect(node.keys.get(SITE_A)).toEqual([])
    expect(await page.pending.read()).toEqual([])
    expect(spaces).toEqual([undefined, undefined])
  })

  it('are refused, and nothing is written, when the text is not the browser\'s, names a text that is no id, or the list cannot take them', async () => {
    const node = fakeNode()
    const page = pageWith(node)
    for (const text of ['not json', '[]', JSON.stringify({ v: 2, ended: [SITE_A] }), JSON.stringify({ v: 1, ended: 'x' }), JSON.stringify({ v: 1, ended: ['short'] }), JSON.stringify({ v: 1, ended: [7] })]) {
      expect(await takeEndedIds(text, page.sites)).toBe('failed')
    }
    expect(await page.pending.read()).toEqual([])
    const blocked = createSiteForget({ pending: { read: async () => [], write: async () => { throw new Error('the disk is full') } }, letGo: async () => true })
    expect(await takeEndedIds(JSON.stringify({ v: 1, ended: [SITE_A] }), blocked)).toBe('failed')
  })
})
