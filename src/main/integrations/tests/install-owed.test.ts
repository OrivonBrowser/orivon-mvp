import { afterEach, describe, expect, it, vi } from 'vitest'
import type { PinRecord } from '../../../broker/policy/pin.js'
import type { Integration } from '../../../contracts/index.js'
import { add } from '../../../integrations/registry-edit.js'
import { keysOf } from '../../../integrations/registry-model.js'
import type { ConformanceInvoke } from '../../../standards/conformance.js'
import { createIntegrationInstall } from '../integration-install.js'
import type { NodeHosting } from '../node-hosting.js'
import { createReleasesOwed } from '../releases-owed.js'
import { ORIGIN, createRig, sha256 } from './install-rig.js'
import type { Rig } from './install-rig.js'
import { installed as installedRow } from './support.js'

// What the install writes down as owed, and what it must never let the next start remove: a library the person added alone from a site they keep offline.
const wasm = new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00])
const library = { type: 'library', id: 'adder', name: 'Shared adder', library: 'lib.add@1.0.0', module: 'lib/add.wasm', hash: sha256(wasm) } as unknown as Integration
const node = { type: 'network-node', id: 'a', name: 'Node a', codes: ['ETH_NET_0_1_READONLY'], entry: 'node.html' } as unknown as Integration
const files = { 'node.html': '<!doctype html><title>node</title>', 'lib/add.wasm': wasm }

const rigs: Rig[] = []
afterEach(() => { for (const made of rigs.splice(0)) made.dispose(); vi.restoreAllMocks() })

const correct = async (_code: string, fn: string): Promise<unknown> => {
  throw Object.assign(new Error(fn), { code: fn === 'getLogs' ? 'limit' : 'invalid' })
}
const nodes = {
  start: async () => ({ ok: true as const, invokeFor: (code: string): ConformanceInvoke => async (fn) => await correct(code, fn), end: async () => {} })
} as unknown as NodeHosting

function rigOf (integrations: readonly Integration[]): Rig {
  const made = createRig({ site: { integrations, files }, libraries: { keep: async () => ({ ok: true as const, stored: true }) } })
  rigs.push(made)
  return made
}

/** The site is one the person keeps offline, which is what lets a library be added from it alone. */
const keptLoader = (made: Rig): Rig['deps']['loader'] => ({ ...made.deps.loader, pinFor: async () => ({}) as PinRecord })

const serviceOf = (made: Rig, owed: ReturnType<typeof createReleasesOwed>, over: Partial<Parameters<typeof createIntegrationInstall>[0]> = {}) =>
  createIntegrationInstall({ ...made.deps, nodes, owed, endHost: async () => {}, refuseStarts: () => {}, allowStarts: () => {}, forgetKept: async () => {}, ...over })

const libraryRows = (made: Rig): string[] => made.integrations.entries().filter((entry) => entry.type === 'library').map((entry) => entry.id)
const addLibrary = (made: Rig): void => { expect(made.integrations.change((rows) => add(rows, installedRow(library, keysOf(library)[0] ?? '', ORIGIN))).ok).toBe(true) }

describe('an install of a site that holds a library alone', () => {
  it('that the person cancels after its files were pinned owes nothing, and the library survives the next start', async () => {
    const made = rigOf([node])
    addLibrary(made)
    const owed = createReleasesOwed({ userData: undefined })
    made.script.press = 0
    const service = serviceOf(made, owed)
    expect(await service.install({ hintedUrl: ORIGIN })).toEqual({ outcome: 'cancelled' })
    expect(owed.list()).toEqual([])
    expect(await service.releaseLeftovers()).toEqual([])
    expect(libraryRows(made)).toEqual([`${ORIGIN}#adder`])
  })

  it('whose pin fails owes nothing, and the library survives the next start', async () => {
    const made = rigOf([node])
    addLibrary(made)
    const owed = createReleasesOwed({ userData: undefined })
    const bundles = { ...made.bundles, pin: async () => ({ ok: false as const, reason: 'no room' }) }
    const service = serviceOf(made, owed, { bundles })
    expect((await service.install({ hintedUrl: ORIGIN })).outcome).toBe('refused')
    expect(owed.list()).toEqual([])
    expect(await service.releaseLeftovers()).toEqual([])
    expect(libraryRows(made)).toEqual([`${ORIGIN}#adder`])
  })

  it('whose write is refused owes nothing, and the library survives the next start', async () => {
    const made = rigOf([node])
    addLibrary(made)
    const owed = createReleasesOwed({ userData: undefined })
    const service = serviceOf(made, owed)
    made.integrations.change = () => ({ ok: false, reason: 'not-saved' })
    expect((await service.install({ hintedUrl: ORIGIN })).outcome).toBe('refused')
    expect(owed.list()).toEqual([])
    expect(await service.releaseLeftovers()).toEqual([])
    expect(libraryRows(made)).toEqual([`${ORIGIN}#adder`])
  })
})

describe('an install of a site that holds nothing', () => {
  it('that the person cancels leaves nothing owed once its files are taken back', async () => {
    const made = rigOf([node])
    const owed = createReleasesOwed({ userData: undefined })
    made.script.press = 0
    expect(await serviceOf(made, owed).install({ hintedUrl: ORIGIN })).toEqual({ outcome: 'cancelled' })
    expect(await made.bundles.holdsFiles(ORIGIN)).toBe(false)
    expect(owed.list()).toEqual([])
  })

  it('whose files could not be taken back stays owed, and the next start removes them', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const made = rigOf([node])
    const owed = createReleasesOwed({ userData: undefined })
    made.script.press = 0
    const stuck = { ...made.bundles, release: async () => { throw new Error('busy') } }
    await serviceOf(made, owed, { bundles: stuck }).install({ hintedUrl: ORIGIN }).catch(() => undefined)
    expect(await made.bundles.holdsFiles(ORIGIN)).toBe(true)
    expect(owed.list()).toEqual([ORIGIN])
    expect(await serviceOf(made, owed).releaseLeftovers()).toEqual([ORIGIN])
    expect(await made.bundles.holdsFiles(ORIGIN)).toBe(false)
    expect(owed.list()).toEqual([])
  })

  it('that completes owes nothing: its rows are in', async () => {
    const made = rigOf([node])
    const owed = createReleasesOwed({ userData: undefined })
    expect((await serviceOf(made, owed).install({ hintedUrl: ORIGIN })).outcome).toBe('installed')
    expect(owed.list()).toEqual([])
    expect(await made.bundles.holdsFiles(ORIGIN)).toBe(true)
  })
})

describe('a library added alone again from a site that is owed a release', () => {
  it('is kept: the person just chose to keep something from the site, so the next start does not release it', async () => {
    const made = rigOf([library])
    const owed = createReleasesOwed({ userData: undefined })
    owed.add(ORIGIN)
    const service = serviceOf(made, owed, { loader: keptLoader(made) })
    expect((await service.install({ hintedUrl: ORIGIN })).outcome).toBe('installed')
    expect(libraryRows(made)).toEqual([`${ORIGIN}#adder`])
    expect(owed.list()).toEqual([])
    expect(await service.releaseLeftovers()).toEqual([])
    expect(libraryRows(made)).toEqual([`${ORIGIN}#adder`])
  })
})
