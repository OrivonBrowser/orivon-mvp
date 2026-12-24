// A name whose last proof is known has its reads started beside the new proof, and the proof alone decides what the page is made of.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setMode } from '../../../resolution/load-order.js'
import { rootId } from '../../../resolution/records.js'
import { DEFAULT_WITH_IPFS, NODE_ROW_ID } from '../../../../packages/ipfs/integration/tests/ipfs-rows.test-helpers.js'
import type { SiteRecord, Sites } from '../sites.js'
import { ProvedNames } from '../early-walk.js'
import type { World } from './early-walk.test-helpers.js'
import { CID_A, CID_B, P, recordOf, table, world } from './early-walk.test-helpers.js'

const rootOf = (record: SiteRecord): string | undefined => record.site.root === undefined ? undefined : rootId(record.site.root)

/** A world in which `a.eth` has been proved and loaded once from `CID_A`, with a proof of 3 s and a source of 2 s from now on. */
async function visited (): Promise<World> {
  const w = world()
  const first = table(w).get('a.eth', P, false, true)
  await vi.advanceTimersByTimeAsync(10)
  await first
  w.mounts.length = 0
  w.proof.ms = 3_000
  w.sourceMs = 2_000
  return w
}

/** How long the load took on the fake clock, and what it gave. */
async function timed (sites: Sites, partition: string | null = P): Promise<{ record?: SiteRecord, error?: unknown, ms: number }> {
  const started = Date.now()
  let done: { record?: SiteRecord, error?: unknown, ms: number } | undefined
  sites.get('a.eth', partition ?? undefined, false, true).then(
    (record) => { done = { record, ms: Date.now() - started } },
    (error: unknown) => { done = { error, ms: Date.now() - started } }
  ).catch(() => {})
  await vi.advanceTimersByTimeAsync(20_000)
  return done as { record?: SiteRecord, error?: unknown, ms: number }
}

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

const OTHER = 'https://evil.example'

/** A file of another site's page: no load the person started. */
async function file (sites: Sites, name = 'a.eth'): Promise<number> {
  const started = Date.now()
  let ms = -1
  sites.get(name, OTHER).then(() => { ms = Date.now() - started }, () => { ms = Date.now() - started }).catch(() => {})
  await vi.advanceTimersByTimeAsync(20_000)
  return ms
}

describe('Sites: what a page can learn or change of the remembered names', () => {
  it('takes a file of another site as long for a visited name as for one never visited', async () => {
    const never = world()
    never.proof.ms = 3_000
    never.sourceMs = 2_000
    expect(await file(table(await visited()))).toBe(await file(table(never)))
  })

  it('remembers no name that only a file asked for, and drops none for it', async () => {
    const w = world()
    await file(table(w))
    expect(w.told).toEqual([])
    const seen = await visited()
    seen.proof.records = [recordOf(CID_B)]
    await file(table(seen))
    expect(seen.proved.get('a.eth')?.records).toEqual([recordOf(CID_A)])
  })

  it('keeps what the person visited whatever number of names a page asks for', async () => {
    const w = await visited()
    w.proof.ms = 0
    w.sourceMs = 0
    const sites = table(w)
    for (let at = 0; at < 1024; at++) {
      const asked = sites.get(`n${at}.eth`, OTHER).catch(() => {})
      await vi.advanceTimersByTimeAsync(1)
      await asked
    }
    expect(w.proved.get('a.eth')).toBeDefined()
  })

  it('remembers a name a file asked for once a page load joins it', async () => {
    const w = world()
    w.proof.ms = 100
    const sites = table(w)
    const asked = sites.get('a.eth', P)
    const loading = sites.get('a.eth', P, false, true)
    await vi.advanceTimersByTimeAsync(10_000)
    await Promise.all([asked, loading])
    expect(w.proved.get('a.eth')).toBeDefined()
  })

  it('brings no name back that was deleted, or cleared, while its load ran', async () => {
    const w = await visited()
    const load = table(w).get('a.eth', P, false, true)
    await vi.advanceTimersByTimeAsync(1_000)
    w.proved.forget('a.eth')
    await vi.advanceTimersByTimeAsync(20_000)
    await load
    expect(w.told.at(-1)).toEqual(['a.eth', null])
    const cleared = await visited()
    const told = cleared.told.length
    const again = table(cleared).get('a.eth', P, false, true)
    await vi.advanceTimersByTimeAsync(1_000)
    cleared.proved.clear()
    await vi.advanceTimersByTimeAsync(20_000)
    await again
    expect(cleared.told).toHaveLength(told)
    expect(cleared.proved.get('a.eth')).toBeUndefined()
  })
})

describe('Sites: a name whose last proof is known', () => {
  it('is ready as its proof answers, not after the source too', async () => {
    const w = await visited()
    const { record, ms } = await timed(table(w))
    expect(ms).toBe(3_000)
    expect(rootOf(record as SiteRecord)).toBe(`cid:${CID_A}`)
    expect(w.mounts).toHaveLength(1)
  })

  it('takes the proof’s block, not the remembered one, and still reads ahead', async () => {
    const w = await visited()
    w.proof.records = [recordOf(CID_A, 900)]
    const { record, ms } = await timed(table(w))
    expect(ms).toBe(3_000)
    expect(record?.site.pointers[0]).toMatchObject({ provenance: { block: 900 } })
  })

  it('serves only what the proof gives when it gives another root, and stops the old read', async () => {
    const w = await visited()
    w.proof.records = [recordOf(CID_B)]
    w.sourceMs = 4_000
    const { record, ms } = await timed(table(w))
    expect(rootOf(record as SiteRecord)).toBe(`cid:${CID_B}`)
    expect(ms).toBe(7_000)
    expect(w.mounts.map((mount) => mount.cid)).toEqual([CID_A, CID_B])
    expect(w.mounts[0]?.signal.aborted).toBe(true)
    expect(w.told.at(-1)).toEqual(['a.eth', expect.objectContaining({ records: [recordOf(CID_B)] })])
  })

  it('fails the load when the proof fails, whatever the early walk found', async () => {
    const w = await visited()
    w.proof.fails = true
    w.sourceMs = 100
    const { record, error, ms } = await timed(table(w))
    expect(record).toBeUndefined()
    expect(error).toMatchObject({ failure: 'unavailable' })
    expect(ms).toBe(3_000)
  })

  it('lists nothing of the early walk before the proof is in, and its step once adopted', async () => {
    const w = await visited()
    const loading = table(w).get('a.eth', P, false, true)
    await vi.advanceTimersByTimeAsync(2_999)
    expect(w.mounts).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(2_001)
    const record = await loading
    expect(record.progress?.snapshot().steps.map((step) => [step.stage, step.state])).toEqual([['name', 'done'], ['content', 'done']])
  })

  it('walks again when the early walk failed', async () => {
    const w = await visited()
    w.sourceFails = true
    w.sourceMs = 100
    const sites = table(w)
    const loading = sites.get('a.eth', P, false, true).then(() => undefined, (error: unknown) => error)
    await vi.advanceTimersByTimeAsync(2_000)
    w.sourceFails = false
    await vi.advanceTimersByTimeAsync(10_000)
    expect(await loading).toBeUndefined()
    expect(w.mounts).toHaveLength(2)
  })

  it('starts nothing for a row that is not On, and nothing for a space-less read', async () => {
    const w = await visited()
    const { ms } = await timed(table(w, setMode(DEFAULT_WITH_IPFS, NODE_ROW_ID, 'ask')))
    expect(w.mounts).toHaveLength(0)
    expect(ms).toBe(3_000)
    const again = await visited()
    const spaceless = await timed(table(again), null)
    expect(spaceless.ms).toBe(5_000)
    expect(again.mounts).toHaveLength(1)
  })

  it('adopts nothing once the tunnel or a claim changed, or the order did', async () => {
    for (const change of [(sites: Sites, w: World) => { w.proved.abandon() }, (sites: Sites) => { sites.setOrder(DEFAULT_WITH_IPFS) }]) {
      const w = await visited()
      w.sourceMs = 4_000
      const sites = table(w)
      const loading = sites.get('a.eth', P, false, true)
      await vi.advanceTimersByTimeAsync(1_000)
      change(sites, w)
      await vi.advanceTimersByTimeAsync(10_000)
      await loading
      expect(w.mounts).toHaveLength(2)
      expect(w.mounts[0]?.signal.aborted).toBe(true)
    }
  })

  it('starts nothing for an update check or for a load held for the person’s permissions', async () => {
    const w = await visited()
    const proving = table(w).proveNow('a.eth', P)
    await vi.advanceTimersByTimeAsync(2_000)
    expect(w.mounts).toHaveLength(0)
    await vi.advanceTimersByTimeAsync(10_000)
    await proving
    const held = table(w).get('a.eth', P, false, true, { crossCheck: false, holdUnchecked: ['https'] })
    await vi.advanceTimersByTimeAsync(2_000)
    expect(w.mounts).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(10_000)
    await held
  })

  it('reads nothing ahead for the load the person’s yes to another row is waiting on', async () => {
    let waiting = false
    const w = await visited()
    const answered: World = { ...w, proved: new ProvedNames(undefined, () => {}, () => waiting) }
    answered.proved.learn('a.eth', w.proved.get('a.eth')!)
    waiting = true
    const { ms } = await timed(table(answered))
    expect(ms).toBe(5_000)
  })

  it('remembers nothing for a load through a source the person chose', async () => {
    const w = world()
    const loading = table(w).get('a.eth', P, false, true, { crossCheck: false, from: NODE_ROW_ID })
    await vi.advanceTimersByTimeAsync(10)
    await loading
    expect(w.told).toEqual([])
    expect(w.proved.get('a.eth')).toBeUndefined()
  })
})
