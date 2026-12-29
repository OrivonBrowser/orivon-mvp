import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { createCarriedOffers } from '../carried-offers.js'
import type { HeldCarried } from '../carried-extensions.js'
import { ORIGIN, createRig, sha256 } from './install-rig.js'
import type { Rig } from './install-rig.js'

const rigs: Rig[] = []
afterEach(() => { for (const made of rigs.splice(0)) made.dispose() })

const BYTES = new Uint8Array([1, 2, 3])

const extension = (id = 'blocker', name = 'Blocker'): Integration => ({ type: 'extension', id, name, crx: `${id}.crx`, hash: sha256(BYTES) })

const held = (over: Partial<HeldCarried> = {}): HeldCarried => ({ id: 'abc', name: 'Blocker', origin: ORIGIN, declarationId: 'blocker', hash: sha256(BYTES), ...over })

function offersFor (served: readonly Integration[], installed: () => readonly HeldCarried[], over: { readonly paused?: boolean, readonly files?: Record<string, Uint8Array>, readonly privateSession?: boolean } = {}) {
  const made = createRig({ site: { integrations: served, files: over.files ?? { 'blocker.crx': BYTES, 'other.crx': BYTES } } })
  rigs.push(made)
  const deps = over.privateSession === true ? { ...made.deps, integrations: { ...made.deps.integrations, privateSession: true } } : made.deps
  return { made, offers: createCarriedOffers({ ...deps, siteExtensions: { installed }, paused: () => over.paused === true }) }
}

describe('the extensions a package carries, as its page offers them', () => {
  it('lists each extension the site declares, and says which the browser holds from that declaration', async () => {
    const { offers } = offersFor([extension(), extension('other', 'Other')], () => [held()])
    expect(await offers.of(ORIGIN)).toEqual([{ id: 'blocker', name: 'Blocker', added: true }, { id: 'other', name: 'Other', added: false }])
  })

  it('offers an extension the browser holds from another site as not added', async () => {
    const { offers } = offersFor([extension()], () => [held({ origin: 'https://elsewhere.example' })])
    expect(await offers.of(ORIGIN)).toEqual([{ id: 'blocker', name: 'Blocker', added: false }])
  })

  it('offers nothing for a site that carries no extension', async () => {
    const { offers } = offersFor([], () => [])
    expect(await offers.of(ORIGIN)).toEqual([])
  })

  it('offers nothing from a private window or while the site waits, and reads nothing there', async () => {
    const waiting = offersFor([extension()], () => [], { paused: true })
    expect(await waiting.offers.of(ORIGIN)).toEqual([])
    const priv = offersFor([extension()], () => [], { privateSession: true })
    expect(await priv.offers.of(ORIGIN)).toEqual([])
  })

  it('reads a site once for the pages that ask in a short while, and reads which are added each time', async () => {
    let rows: readonly HeldCarried[] = []
    const { made, offers } = offersFor([extension()], () => rows)
    const read = vi.spyOn(made.deps.loader, 'readManifest')
    expect((await offers.of(ORIGIN))[0]?.added).toBe(false)
    rows = [held()]
    expect((await offers.of(ORIGIN))[0]?.added).toBe(true)
    expect(read).toHaveBeenCalledTimes(1)
  })

  it('answers for two pages that ask together with one read', async () => {
    const { made, offers } = offersFor([extension()], () => [])
    const read = vi.spyOn(made.deps.loader, 'readManifest')
    const [first, second] = await Promise.all([offers.of(ORIGIN), offers.of(ORIGIN)])
    expect(first).toEqual(second)
    expect(read).toHaveBeenCalledTimes(1)
  })

  it('offers nothing for an origin the read finds is another site', async () => {
    const { offers } = offersFor([extension()], () => [])
    expect(await offers.of('https://not-the-site.example')).toEqual([])
  })
})

describe('an integration that runs a program, as the package page offers it', () => {
  const program = { type: 'network-node', id: 'chat', name: 'Chat', codes: ['LLM_0_1'], entry: 'node.html', capabilities: { native: { programs: [{ name: 'tool', title: 'Tool', file: 'tool', commands: { run: [] } }] } } } as unknown as Integration
  const files = { 'node.html': new TextEncoder().encode('<!doctype html>'), 'blocker.crx': BYTES }

  it('is offered as not added while no row holds it, and as added once one does', async () => {
    const made = createRig({ site: { integrations: [program, extension()], files } })
    rigs.push(made)
    const offers = createCarriedOffers({ ...made.deps, siteExtensions: { installed: () => [] } })
    expect(await offers.of(ORIGIN)).toEqual([{ id: 'chat', name: 'Chat', added: false, program: true }, { id: 'blocker', name: 'Blocker', added: false }])
    const rows = vi.spyOn(made.deps.integrations, 'entries').mockReturnValue([{ id: `${ORIGIN}#chat` }] as never)
    expect(await offers.of(ORIGIN)).toContainEqual({ id: 'chat', name: 'Chat', added: true, program: true })
    rows.mockRestore()
  })

  it('is offered in a build with no extension subsystem, which offers no extension', async () => {
    const made = createRig({ site: { integrations: [program, extension()], files } })
    rigs.push(made)
    expect(await createCarriedOffers(made.deps).of(ORIGIN)).toEqual([{ id: 'chat', name: 'Chat', added: false, program: true }])
  })
})
