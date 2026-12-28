// A package the build carries read from the build's own files: its offers and its Add need no network, and a site the build does not list is left to the ordinary read.
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import type { NewProblem } from '../../diagnostics/problem-notes.js'
import type { CarriedFile, SiteExtensions } from '../../integrations/carried-extensions.js'
import type { CarriedOffers } from '../../integrations/carried-offers.js'
import type { InstallEntryPoints } from '../../integrations/install-entry-points.js'
import { createTurns } from '../../integrations/turns.js'
import { ORIGIN, createRig, sha256 } from '../../integrations/tests/install-rig.js'
import type { Rig } from '../../integrations/tests/install-rig.js'
import { createServed, withServed } from '../served.js'
import { listedFrom } from './site-fixture.js'

const rigs: Rig[] = []
afterEach(() => { for (const made of rigs.splice(0)) made.dispose() })
const rig = (...args: Parameters<typeof createRig>): Rig => { const made = createRig(...args); rigs.push(made); return made }

const BYTES = new Uint8Array([1, 2, 3])
const extension: Integration = { type: 'extension', id: 'blocker', name: 'Blocker', crx: 'blocker.crx', hash: sha256(BYTES) }

/** The site the build lists, and a profile whose network serves nothing of it. */
async function served (over: { readonly held?: SiteExtensions['installed'], readonly install?: SiteExtensions['install'] } = {}) {
  const source = rig({ site: { integrations: [extension], files: { 'blocker.crx': BYTES } } })
  const listed = await listedFrom(source, ['blocker'])
  const made = rig()
  const install = over.install ?? vi.fn(async () => ({ installed: true }) as const)
  const siteExtensions: SiteExtensions = { installed: over.held ?? (() => []), install, update: async () => ({ kind: 'absent' }), checked: async () => undefined }
  const deps = { ...made.deps, siteExtensions }
  return { made, install, listed, served: createServed({ install: deps, turns: createTurns(), userData: made.userData, sites: [listed] }) }
}

describe('a package the build carries, read from the build\'s files', () => {
  it('offers the extensions its site declares from files the network serves none of, and says which the browser holds', async () => {
    const { made, served: own } = await served()
    expect(Object.keys(made.routes)).not.toContain(`${ORIGIN}/blocker.crx`)
    expect(await own.offers(ORIGIN)).toEqual([{ id: 'blocker', name: 'Blocker', added: false }])
    const held = await served({ held: () => [{ id: 'abc', name: 'Blocker', origin: ORIGIN, declarationId: 'blocker', hash: sha256(BYTES) }] })
    expect(await held.served.offers(ORIGIN)).toEqual([{ id: 'blocker', name: 'Blocker', added: true }])
  })

  it('adds one through the install every Add takes, in the tab that asked, with the file the build holds and the publisher the build lists, and no network read', async () => {
    const files: CarriedFile[] = []
    const callers: unknown[] = []
    const { served: own, listed } = await served({ install: async (file, caller) => { files.push(file); callers.push(caller); return { installed: true } } })
    const caller = { contents: {} } as never
    expect(await own.addOne(ORIGIN, 'blocker', caller)).toEqual({ outcome: 'installed' })
    expect(files).toHaveLength(1)
    expect(files[0]).toMatchObject({ origin: ORIGIN, declarationId: 'blocker', crxPath: 'blocker.crx', hash: sha256(BYTES), publisher: listed.site.publisher })
    expect(Array.from(files[0]?.bytes ?? [])).toEqual(Array.from(BYTES))
    expect(files[0]).not.toHaveProperty('preinstall')
    expect(callers).toEqual([caller])
  })

  it('leaves a site the build does not list, and a listed one whose files are not the ones it embedded, to the ordinary read', async () => {
    const { served: own } = await served()
    expect(await own.offers('https://elsewhere.example')).toBeUndefined()
    expect(await own.addOne('https://elsewhere.example', 'blocker')).toBeUndefined()
    const source = rig({ site: { integrations: [extension], files: { 'blocker.crx': BYTES } } })
    const other = await listedFrom(source, ['blocker'])
    const damaged = { ...other, read: async () => new Map([...(await other.read?.() ?? new Map()), ['/blocker.crx', new Uint8Array([9])]]) }
    const made = rig()
    const siteExtensions: SiteExtensions = { installed: () => [], install: async () => ({ installed: true }), update: async () => ({ kind: 'absent' }), checked: async () => undefined }
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const refused = createServed({ install: { ...made.deps, siteExtensions }, turns: createTurns(), userData: made.userData, sites: [damaged] })
    const noted: NewProblem[] = []
    setProblemNoter((problem) => { noted.push(problem); return undefined })
    try {
      expect(await refused.offers(ORIGIN)).toBeUndefined()
    } finally {
      setProblemNoter(() => undefined)
      warn.mockRestore()
    }
    // A damaged folder of a packet already added shows nowhere else, so the page that asked for it notes it for a report.
    expect(noted.map((problem) => [problem.area, problem.code, problem.detail?.split(':')[0]])).toEqual([['integration', 'packet-unread', damaged.site.folder]])
    expect(noted[0]?.summary).toMatch(/reinstalling Orivon repairs its files/i)
  })

  it('offers no extension without the extension subsystem, and answers a site it does not serve through the install\'s own offers', async () => {
    const source = rig({ site: { integrations: [extension], files: { 'blocker.crx': BYTES } } })
    const listed = await listedFrom(source, ['blocker'])
    const made = rig()
    const bare = createServed({ install: made.deps, turns: createTurns(), userData: made.userData, sites: [listed] })
    expect(await bare.offers(ORIGIN)).toEqual([])
    const { served: own } = await served()
    const ordinary = { carriedOffers: vi.fn<CarriedOffers['of']>(async () => [{ id: 'x', name: 'X', added: false }]), addOne: vi.fn<InstallEntryPoints['addOne']>(async () => ({ outcome: 'cancelled' })) }
    const joined = withServed(ordinary, own)
    expect(await joined.carriedOffers?.(ORIGIN)).toEqual([{ id: 'blocker', name: 'Blocker', added: false }])
    expect(await joined.carriedOffers?.('https://elsewhere.example')).toEqual([{ id: 'x', name: 'X', added: false }])
    expect(await joined.addOne('https://elsewhere.example', 'x')).toEqual({ outcome: 'cancelled' })
    expect(ordinary.addOne).toHaveBeenCalledExactlyOnceWith('https://elsewhere.example', 'x', undefined)
    expect(await withServed({ addOne: ordinary.addOne }, own)).not.toHaveProperty('carriedOffers')
  })
})
