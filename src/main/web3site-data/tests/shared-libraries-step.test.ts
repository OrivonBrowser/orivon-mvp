import { afterEach, describe, expect, it, vi } from 'vitest'
import { A, NOTHING_NAMED, asBytes, cleanRigs, entryOf, filesOf, hashOf, indexWithRoom, rig } from '../../libraries/tests/store-rig.js'
import { deleteSiteData } from '../delete-site-data.js'
import { sharedLibrariesStep } from '../integration-steps.js'

// The Delete of a site against the real list of shared libraries: when the list has no room to protect what dropping the site takes out, the site still leaves it; when nothing can be written, the Delete says where the copies are.

/** Whether the write of a file refuses, as a disk that will not take it does. */
const writes = vi.hoisted(() => ({ refuse: false }))

vi.mock('../../../broker/adapters/atomic-write.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../broker/adapters/atomic-write.js')>()
  return { ...actual, writeFileAtomic: (...args: Parameters<typeof actual.writeFileAtomic>) => {
    if (writes.refuse) throw Object.assign(new Error('EIO: the disk would not take it'), { code: 'EIO' })
    actual.writeFileAtomic(...args)
  } }
})

afterEach(() => {
  writes.refuse = false
  cleanRigs()
  vi.restoreAllMocks()
})

const REGISTRY = { entries: () => [], privateSession: false, holdsUnreadable: () => false, blockedFiles: () => [] }

/** A list a few hundred bytes short of the size this build reads, whose only entry is used by the site and holds a key this build does not know that names another copy, with 40 more copies beside it. */
function fullList () {
  const made = rig()
  made.put('main')
  for (let n = 0; n < 40; n += 1) made.put(`beside ${String(n)}`)
  const text = indexWithRoom([entryOf('main', { needs: asBytes(hashOf('beside 0')) })], 200)
  made.index(text)
  const store = made.start({ named: NOTHING_NAMED })
  const plan = { refusals: [], steps: [sharedLibrariesStep({ integrations: () => REGISTRY, libraries: () => store, chosen: [], named: new Set(), spared: () => {} })] }
  return { ...made, store, plan, text }
}

describe('a Delete whose shared-library list has no room to protect what dropping the site would take out', () => {
  it('takes the site out of the list and keeps its copies listed with no site, so that the person can remove them', async () => {
    const { plan, store, indexText, wasm, start, noted } = fullList()
    expect(await deleteSiteData(plan, A)).toEqual({ ok: true, failed: [] })
    expect(indexText()).not.toContain(A)
    expect((JSON.parse(indexText()) as { libraries: unknown[] }).libraries[0]).toMatchObject({ sha256: hashOf('main'), usedBy: [], needs: asBytes(hashOf('beside 0')) })
    expect(store.list().map((row) => row.usedBy)).toEqual([[]])
    expect(wasm()).toHaveLength(41)
    expect(noted.map((problem) => problem.code)).toContain('copies-kept-without-site')
    expect(start({ named: NOTHING_NAMED }).list().map((row) => row.usedBy)).toEqual([[]])

    expect(await store.removeUnlisted()).toMatchObject({ ok: true, removed: 40 })
    expect(await store.remove(hashOf('main'))).toBe(true)
    expect(store.list()).toEqual([])
    expect(wasm()).toEqual([])
  })

  it('tells the person where the copies are listed when even that cannot be written, and changes nothing', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { plan, store, text, indexText, wasm, noted } = fullList()
    writes.refuse = true
    const report = await deleteSiteData(plan, A)
    expect(report).toEqual({ ok: false, failed: [], later: [expect.stringContaining('Libraries, under Integrations in Settings, lists them')] })
    expect(JSON.stringify(report)).not.toContain('deleting the site again')
    expect(console.error).toHaveBeenCalledOnce()
    expect(indexText()).toBe(text)
    expect(store.list().map((row) => row.usedBy)).toEqual([[A]])
    expect(wasm()).toHaveLength(41)
    expect(noted.map((problem) => problem.code)).toContain('no-room-to-protect')
  })

  it('names the step when the list fails for any other reason', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const step = sharedLibrariesStep({ integrations: () => REGISTRY, libraries: () => ({ forgetSite: async () => { throw new Error('the disk would not take it') }, list: () => [] }), chosen: [], named: new Set(), spared: () => {} })
    expect(await deleteSiteData({ refusals: [], steps: [step] }, A)).toEqual({ ok: false, failed: ['shared libraries'] })
  })
})
