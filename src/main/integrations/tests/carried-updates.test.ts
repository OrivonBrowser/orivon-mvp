import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import type { PublisherRead } from '../../../integrations/publisher.js'
import { createCarriedUpdates } from '../carried-extensions.js'
import type { CarriedFile, CarriedUpdate, HeldCarried, SiteExtensions } from '../carried-extensions.js'
import { ORIGIN, createRig, sha256 } from './install-rig.js'
import type { Rig } from './install-rig.js'

const rigs: Rig[] = []
afterEach(() => { for (const made of rigs.splice(0)) made.dispose() })

const FIRST = new Uint8Array([1, 1, 1])
const SECOND = new Uint8Array([2, 2, 2])
const ALICE = { kind: 'owner', owner: `0x${'a1'.repeat(20)}` } as const

const declaration = (bytes: Uint8Array): Integration => ({ type: 'extension', id: 'blocker', name: 'Blocker', crx: 'blocker.crx', hash: sha256(bytes) })

const held = (over: Partial<HeldCarried> = {}): HeldCarried => ({ id: 'abc', name: 'Blocker', origin: ORIGIN, declarationId: 'blocker', hash: sha256(FIRST), publisher: ALICE, ...over })

interface Fake extends SiteExtensions {
  readonly updated: CarriedFile[]
  rows: HeldCarried[]
  answer: CarriedUpdate
}

function fakeExtensions (rows: HeldCarried[]): Fake {
  const fake: Fake = {
    updated: [],
    rows,
    answer: { kind: 'updated', name: 'Blocker', from: '1.0.0', to: '1.1.0', asked: false },
    installed: () => fake.rows,
    install: vi.fn(async () => ({ installed: true as const })),
    update: vi.fn(async (file: CarriedFile) => { fake.updated.push(file); return fake.answer }),
    checked: vi.fn(async () => {})
  }
  return fake
}

function rigWith (served: readonly Integration[], extensions: SiteExtensions, over: { readonly read?: PublisherRead, readonly paused?: boolean } = {}) {
  const made = createRig({ site: { integrations: served, files: { 'blocker.crx': SECOND } } })
  rigs.push(made)
  const asked: string[] = []
  const updates = createCarriedUpdates({
    ...made.deps,
    siteExtensions: extensions,
    publisher: async () => over.read ?? { ok: true, publisher: ALICE },
    paused: () => over.paused === true,
    ask: vi.fn(async (_caller, spec) => { asked.push(spec.title); return { response: 0, checkboxChecked: false, clicked: true as const } })
  })
  return { made, updates, asked }
}

describe('the look at the extensions a site carries', () => {
  it('lists the origins that carry an installed extension', () => {
    const { updates } = rigWith([declaration(SECOND)], fakeExtensions([held(), held({ id: 'def', declarationId: 'other' })]))
    expect(updates.origins()).toEqual([ORIGIN])
  })

  it('does nothing but note the look when the site pins the file that is installed', async () => {
    const extensions = fakeExtensions([held({ hash: sha256(SECOND) })])
    const { updates } = rigWith([declaration(SECOND)], extensions)
    expect(await updates.check(ORIGIN)).toEqual({ outcome: 'none' })
    expect(extensions.checked).toHaveBeenCalledWith('abc', 'up to date', { current: true })
    expect(extensions.updated).toEqual([])
  })

  it('hands over the file the new pin names, with the publisher recorded at the add, and tells the person of a version that asked for no more', async () => {
    const extensions = fakeExtensions([held()])
    const { updates, asked } = rigWith([declaration(SECOND)], extensions)
    expect(await updates.check(ORIGIN)).toEqual({ outcome: 'updated', ids: [`${ORIGIN}#blocker`], bundleHash: undefined })
    expect(extensions.updated).toHaveLength(1)
    expect(extensions.updated[0]).toMatchObject({ origin: ORIGIN, declarationId: 'blocker', crxPath: 'blocker.crx', hash: sha256(SECOND), publisher: ALICE })
    expect([...(extensions.updated[0]?.bytes ?? [])]).toEqual([...SECOND])
    expect(asked).toEqual(['Blocker was updated'])
  })

  it('adds no notice to a version the person was asked about', async () => {
    const extensions = fakeExtensions([held()])
    extensions.answer = { kind: 'updated', name: 'Blocker', from: '1.0.0', to: '1.1.0', asked: true }
    const { updates, asked } = rigWith([declaration(SECOND)], extensions)
    expect((await updates.check(ORIGIN)).outcome).toBe('updated')
    expect(asked).toEqual([])
  })

  it('takes nothing from a site whose publisher is not the one recorded, and says so on the extension', async () => {
    const extensions = fakeExtensions([held()])
    const { updates } = rigWith([declaration(SECOND)], extensions, { read: { ok: true, publisher: { kind: 'owner', owner: `0x${'b2'.repeat(20)}` } } })
    expect(await updates.check(ORIGIN)).toEqual({ outcome: 'none' })
    expect(extensions.updated).toEqual([])
    expect(extensions.checked).toHaveBeenCalledWith('abc', expect.stringContaining('has a new publisher'))
  })

  it('takes nothing when no publisher was recorded at the add', async () => {
    const { publisher: _unrecorded, ...unrecorded } = held()
    const extensions = fakeExtensions([unrecorded])
    const { updates } = rigWith([declaration(SECOND)], extensions)
    expect(await updates.check(ORIGIN)).toEqual({ outcome: 'none' })
    expect(extensions.updated).toEqual([])
    expect(extensions.checked).toHaveBeenCalledWith('abc', expect.stringContaining('could not record who publishes'))
  })

  it('moves nothing when the publisher could not be read, records nothing, and looks again next time', async () => {
    const extensions = fakeExtensions([held()])
    const { updates } = rigWith([declaration(SECOND)], extensions, { read: { ok: false, reason: 'no proven block' } })
    expect(await updates.check(ORIGIN)).toEqual({ outcome: 'none' })
    expect(extensions.updated).toEqual([])
    expect(extensions.checked).not.toHaveBeenCalled()
  })

  it('fetches a file the extension subsystem refused once, not at every look', async () => {
    const extensions = fakeExtensions([held()])
    extensions.answer = { kind: 'refused', reason: 'install refused: blocker.crx is an older version than the 1.0.0 installed' }
    const { updates } = rigWith([declaration(SECOND)], extensions)
    await updates.check(ORIGIN)
    expect(extensions.checked).toHaveBeenCalledWith('abc', extensions.answer.kind === 'refused' ? extensions.answer.reason : '', { refusedHash: sha256(SECOND) })
    extensions.rows = [held({ refusedHash: sha256(SECOND) })]
    expect(await updates.check(ORIGIN)).toEqual({ outcome: 'none' })
    expect(extensions.updated).toHaveLength(1)
  })

  it('does not take a version the person declined, nor ask about it again', async () => {
    const extensions = fakeExtensions([held({ declinedHash: sha256(SECOND) })])
    const { updates } = rigWith([declaration(SECOND)], extensions)
    expect(await updates.check(ORIGIN)).toEqual({ outcome: 'none' })
    expect(extensions.updated).toEqual([])
  })

  it('answers kept when the person declines the version', async () => {
    const extensions = fakeExtensions([held()])
    extensions.answer = { kind: 'declined', version: '1.1.0' }
    const { updates } = rigWith([declaration(SECOND)], extensions)
    expect(await updates.check(ORIGIN)).toEqual({ outcome: 'kept' })
  })

  it('reports what the extension subsystem refused', async () => {
    const extensions = fakeExtensions([held()])
    extensions.answer = { kind: 'refused', reason: 'install refused: blocker.crx is an older version than the 1.0.0 installed' }
    const { updates } = rigWith([declaration(SECOND)], extensions)
    expect(await updates.check(ORIGIN)).toEqual({ outcome: 'refused', words: ['install refused: blocker.crx is an older version than the 1.0.0 installed'] })
  })

  it('leaves an extension the site no longer declares as it is', async () => {
    const extensions = fakeExtensions([held()])
    const { updates } = rigWith([{ type: 'search', id: 'search', name: 'Search', url: 'https://search.example/?q=%s' }], extensions)
    expect(await updates.check(ORIGIN)).toEqual({ outcome: 'none' })
    expect(extensions.updated).toEqual([])
  })

  it('waits while the site is routed through a tunnel', async () => {
    const extensions = fakeExtensions([held()])
    const { updates } = rigWith([declaration(SECOND)], extensions, { paused: true })
    expect(await updates.check(ORIGIN)).toEqual({ outcome: 'paused' })
    expect(extensions.updated).toEqual([])
  })

  it('looks at nothing for a site that carries no installed extension', async () => {
    const extensions = fakeExtensions([])
    const { updates } = rigWith([declaration(SECOND)], extensions)
    expect(await updates.check(ORIGIN)).toEqual({ outcome: 'none' })
  })
})
