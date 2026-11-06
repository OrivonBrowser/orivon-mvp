import { afterEach, describe, expect, it, vi } from 'vitest'
import { A, NOTHING_NAMED, asBytes, cleanRigs, entryOf, filesOf, hashOf, indexWithRoom, rig } from '../../libraries/tests/store-rig.js'
import { deleteSiteData } from '../delete-site-data.js'
import { sharedLibrariesStep } from '../integration-steps.js'

// The Delete of a site against the real list of shared libraries: when the list has no room to record that the site no longer uses a copy, the Delete says so.

afterEach(() => {
  cleanRigs()
  vi.restoreAllMocks()
})

const REGISTRY = { entries: () => [], privateSession: false, holdsUnreadable: () => false }

/** A list a few hundred bytes short of the size this build reads, whose only entry is used by the site and holds a key this build does not know that names another copy, with 40 more copies beside it. */
function fullList () {
  const made = rig()
  made.put('main')
  for (let n = 0; n < 40; n += 1) made.put(`beside ${String(n)}`)
  const text = indexWithRoom([entryOf('main', { needs: asBytes(hashOf('beside 0')) })], 200)
  made.index(text)
  const store = made.start({ named: NOTHING_NAMED })
  const plan = { refusals: [], steps: [sharedLibrariesStep({ integrations: () => REGISTRY, libraries: () => store, chosen: [], named: new Set() })] }
  return { ...made, store, plan, text }
}

describe('a Delete whose shared-library list has no room to record it', () => {
  it('says the site is still named there and its copies stay, and changes nothing; once there is room, deleting again goes through', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { plan, store, text, indexText, wasm } = fullList()
    const report = await deleteSiteData(plan, A)
    expect(report).toEqual({ ok: false, failed: [], later: [expect.stringContaining('The list of shared libraries had no room to record this, so the site is still named there and its copies stay.')] })
    expect(console.error).toHaveBeenCalledOnce()
    expect(indexText()).toBe(text)
    expect(store.list().map((row) => row.usedBy)).toEqual([[A]])
    expect(wasm()).toHaveLength(41)

    expect(await store.removeUnlisted()).toMatchObject({ ok: true, removed: 40 })
    expect(await deleteSiteData(plan, A)).toEqual({ ok: true, failed: [] })
    expect(store.list()).toEqual([])
    expect(wasm()).toEqual(filesOf('main'))
  })

  it('names the step when the list fails for any other reason', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const step = sharedLibrariesStep({ integrations: () => REGISTRY, libraries: () => ({ forgetSite: async () => { throw new Error('the disk would not take it') } }), chosen: [], named: new Set() })
    expect(await deleteSiteData({ refusals: [], steps: [step] }, A)).toEqual({ ok: false, failed: ['shared libraries'] })
  })
})
