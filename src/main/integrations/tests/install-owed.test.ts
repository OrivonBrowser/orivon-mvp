import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { PinRecord } from '../../../broker/policy/pin.js'
import type { Integration } from '../../../contracts/index.js'
import { add } from '../../../integrations/registry-edit.js'
import { keysOf } from '../../../integrations/registry-model.js'
import type { ConformanceInvoke } from '../../../standards/conformance.js'
import { createIntegrationInstall } from '../integration-install.js'
import type { NodeHosting } from '../node-hosting.js'
import { libraryIdsOf } from '../install-entry-points.js'
import { createReleasesOwed } from '../releases-owed.js'
import { ORIGIN, createRig, searchDeclaration, sha256, standardDeclaration, tradeFile } from './install-rig.js'
import type { Rig } from './install-rig.js'
import { installed as installedRow } from './support.js'

const failing = vi.hoisted(() => ({ owedSaves: false }))
vi.mock('../../../broker/adapters/atomic-write.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../broker/adapters/atomic-write.js')>()
  return {
    ...actual,
    writeFileAtomic: (path: string, text: string | Uint8Array, mode?: number): void => {
      if (failing.owedSaves && path.endsWith('releases-owed.json')) throw new Error('read-only')
      actual.writeFileAtomic(path, text, mode)
    }
  }
})

// What the install writes down as owed, and what it must never let the next start remove: a library the person added alone from a site they keep offline.
const wasm = new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00])
const library = { type: 'library', id: 'adder', name: 'Shared adder', library: 'lib.add@1.0.0', module: 'lib/add.wasm', hash: sha256(wasm) } as unknown as Integration
const library2 = { type: 'library', id: 'adder2', name: 'Second adder', library: 'lib.add2@1.0.0', module: 'lib/add.wasm', hash: sha256(wasm) } as unknown as Integration
const node = { type: 'network-node', id: 'a', name: 'Node a', codes: ['ETH_NET_0_1_READONLY'], entry: 'node.html' } as unknown as Integration
const trade = tradeFile()
const files = { 'node.html': '<!doctype html><title>node</title>', 'lib/add.wasm': wasm, 'trade.json': trade }

const rigs: Rig[] = []
afterEach(() => { failing.owedSaves = false; for (const made of rigs.splice(0)) made.dispose(); vi.restoreAllMocks() })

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
  createIntegrationInstall({ ...made.deps, nodes, owed, endHost: async () => {}, refuseStarts: () => {}, allowStarts: () => {}, forgetKept: async () => {}, forgetFiles: async () => {}, forgetWallet: () => 'forgotten' as const, ...over })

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

describe('a release that is queued at the start', () => {
  it('is not made once an install that held the turn took the site off the list: the library the person just added stays', async () => {
    const made = rigOf([library2])
    addLibrary(made)
    const owed = createReleasesOwed({ userData: undefined })
    owed.add(ORIGIN)
    let open: () => void = () => {}
    const gate = new Promise<void>((resolve) => { open = resolve })
    const publisher = (async () => { await gate; return undefined }) as unknown as NonNullable<Rig['deps']['publisher']>
    const service = serviceOf(made, owed, { loader: keptLoader(made), publisher })
    const installing = service.install({ hintedUrl: ORIGIN })
    await new Promise<void>((resolve) => { setTimeout(resolve, 50) })
    const sweeping = service.releaseLeftovers()
    await new Promise<void>((resolve) => { setTimeout(resolve, 50) })
    open()
    expect((await installing).outcome).toBe('installed')
    expect(await sweeping).toEqual([])
    expect(libraryRows(made).sort()).toEqual([`${ORIGIN}#adder`, `${ORIGIN}#adder2`])
    expect(owed.list()).toEqual([])
  })
})

describe('an install in a session whose rows were not read whole', () => {
  it('writes nothing down, since a row it could not read may be the site\'s own: files it could not take back are left, never a library released', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const made = rigOf([node])
    const owed = createReleasesOwed({ userData: undefined })
    made.script.press = 0
    const stuck = { ...made.bundles, release: async () => { throw new Error('busy') } }
    const service = serviceOf(made, owed, { bundles: stuck, integrations: { ...made.integrations, loadedWholeFor: () => false } })
    await service.install({ hintedUrl: ORIGIN }).catch(() => undefined)
    expect(await made.bundles.holdsFiles(ORIGIN)).toBe(true)
    expect(owed.list()).toEqual([])
  })
})

describe('the rows of an install that adds to a site that is owed a release', () => {
  const owedSite = () => {
    const made = rigOf([library2])
    const owed = createReleasesOwed({ userData: undefined })
    owed.add(ORIGIN)
    return { made, owed }
  }

  it('are written after the site was taken off the list, so a crash between the two leaves no library to release', async () => {
    const { made, owed } = owedSite()
    const seen: string[][] = []
    const change = made.integrations.change
    made.integrations.change = (edit) => { seen.push([...owed.list()]); return change(edit) }
    expect((await serviceOf(made, owed, { loader: keptLoader(made) }).install({ hintedUrl: ORIGIN })).outcome).toBe('installed')
    expect(seen).toEqual([[]])
    expect(owed.list()).toEqual([])
  })

  it('take out an entry of the list that names the site and that this build cannot read too, so a build that can read it is left nothing to release the kept library by', async () => {
    const userData = mkdtempSync(join(tmpdir(), 'orivon-owed-install-'))
    try {
      mkdirSync(join(userData, 'integrations'))
      const path = join(userData, 'integrations', 'releases-owed.json')
      writeFileSync(path, `{"version":1,"origins":[{ "origin": "${ORIGIN}",  "since": 1.0 },"https://other.example"]}`)
      const made = rigOf([library2])
      const owed = createReleasesOwed({ userData, log: () => {} })
      expect(owed.list()).toEqual(['https://other.example'])
      expect((await serviceOf(made, owed, { loader: keptLoader(made) }).install({ hintedUrl: ORIGIN })).outcome).toBe('installed')
      expect(libraryRows(made)).toEqual([`${ORIGIN}#adder2`])
      expect(readFileSync(path, 'utf8')).toBe('{"version":1,"origins":["https://other.example"]}')
      expect(owed.holds(ORIGIN)).toBe(false)
    } finally {
      rmSync(userData, { recursive: true, force: true })
    }
  })

  it('put the site back on the list when the write is refused, since nothing was kept', async () => {
    const { made, owed } = owedSite()
    made.integrations.change = () => ({ ok: false, reason: 'not-saved' })
    expect((await serviceOf(made, owed, { loader: keptLoader(made) }).install({ hintedUrl: ORIGIN })).outcome).toBe('refused')
    expect(owed.list()).toEqual([ORIGIN])
  })

  it('put the site back on the list when the write throws', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { made, owed } = owedSite()
    made.integrations.change = () => { throw new Error('disk') }
    expect((await serviceOf(made, owed, { loader: keptLoader(made) }).install({ hintedUrl: ORIGIN })).outcome).toBe('refused')
    expect(owed.list()).toEqual([ORIGIN])
  })

  it('are not written when the list could not be saved without the site, which stays on it as it was, so a restart cannot find it owed beside them', async () => {
    const { made } = owedSite()
    const list = [ORIGIN]
    const owed = { list: () => [...list], add: vi.fn(() => true), drop: vi.fn(() => false), holds: (origin: string) => list.includes(origin) }
    const result = await serviceOf(made, owed, { loader: keptLoader(made) }).install({ hintedUrl: ORIGIN })
    expect(result.outcome).toBe('refused')
    expect(made.integrations.entries().filter((entry) => entry.type === 'library')).toEqual([])
    expect(owed.add).not.toHaveBeenCalled()
  })
})

describe('the files an install pins in its write, for a site that holds no row', () => {
  const tradeRig = () => rigOf([standardDeclaration(trade)])

  it('leave nothing owed when the pin is refused', async () => {
    const made = tradeRig()
    const owed = createReleasesOwed({ userData: undefined })
    const added = vi.spyOn(owed, 'add')
    const bundles = { ...made.bundles, pin: async () => ({ ok: false as const, reason: 'no room' }) }
    expect((await serviceOf(made, owed, { bundles }).install({ hintedUrl: ORIGIN })).outcome).toBe('refused')
    expect(added).toHaveBeenCalledWith(ORIGIN)
    expect(owed.list()).toEqual([])
  })

  it('leave nothing owed when a later step fails and the files are taken back', async () => {
    const made = tradeRig()
    const owed = createReleasesOwed({ userData: undefined })
    const added = vi.spyOn(owed, 'add')
    made.integrations.change = () => ({ ok: false, reason: 'not-saved' })
    expect((await serviceOf(made, owed).install({ hintedUrl: ORIGIN })).outcome).toBe('refused')
    expect(added).toHaveBeenCalledWith(ORIGIN)
    expect(await made.bundles.holdsFiles(ORIGIN)).toBe(false)
    expect(owed.list()).toEqual([])
  })

  it('stay owed when the files cannot be taken back, and the next start removes them', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const made = tradeRig()
    const owed = createReleasesOwed({ userData: undefined })
    made.integrations.change = () => ({ ok: false, reason: 'not-saved' })
    const stuck = { ...made.bundles, release: async () => { throw new Error('busy') } }
    await serviceOf(made, owed, { bundles: stuck }).install({ hintedUrl: ORIGIN }).catch(() => undefined)
    expect(await made.bundles.holdsFiles(ORIGIN)).toBe(true)
    expect(owed.list()).toEqual([ORIGIN])
  })
})

describe('a list of releases owed that cannot be written', () => {
  const noLog = (): void => {}

  it('keeps a site on the list, in memory as in the file, when its drop is not saved, so a library added alone afterwards is not released at the next start', async () => {
    const made = rigOf([library2])
    const owed = createReleasesOwed({ userData: made.userData, log: noLog })
    owed.add(ORIGIN)
    const service = serviceOf(made, owed, { loader: keptLoader(made) })
    failing.owedSaves = true
    expect(await service.releaseIfLast(ORIGIN)).toBe('released')
    expect(owed.list()).toEqual([ORIGIN])
    failing.owedSaves = false
    expect((await service.install({ hintedUrl: ORIGIN })).outcome).toBe('installed')
    expect(owed.list()).toEqual([])
    const restarted = createReleasesOwed({ userData: made.userData, log: noLog })
    expect(restarted.list()).toEqual([])
    expect(await serviceOf(made, restarted).releaseLeftovers()).toEqual([])
    expect(libraryRows(made)).toEqual([`${ORIGIN}#adder2`])
  })

  it('does not stop an install that pins files for a site that holds no row: the worst a lost entry leaves is a folder', async () => {
    const made = rigOf([standardDeclaration(trade)])
    const owed = createReleasesOwed({ userData: made.userData, log: noLog })
    failing.owedSaves = true
    expect((await serviceOf(made, owed).install({ hintedUrl: ORIGIN })).outcome).toBe('installed')
    expect(owed.list()).toEqual([])
    expect(await made.bundles.holdsFiles(ORIGIN)).toBe(true)
  })

  it('stops an install that would leave a library alone on a site that cannot come off the list, and adds nothing', async () => {
    const made = rigOf([library2])
    const owed = createReleasesOwed({ userData: made.userData, log: noLog })
    owed.add(ORIGIN)
    failing.owedSaves = true
    expect((await serviceOf(made, owed, { loader: keptLoader(made) }).install({ hintedUrl: ORIGIN })).outcome).toBe('refused')
    expect(libraryRows(made)).toEqual([])
    expect(owed.list()).toEqual([ORIGIN])
  })

  it('stops any install of a site that cannot come off the list, a node beside the library included: the site stays listed, so a start would release the library', async () => {
    const made = rigOf([library2, node])
    const owed = createReleasesOwed({ userData: made.userData, log: noLog })
    owed.add(ORIGIN)
    failing.owedSaves = true
    expect((await serviceOf(made, owed, { loader: keptLoader(made) }).install({ hintedUrl: ORIGIN })).outcome).toBe('refused')
    failing.owedSaves = false
    expect(made.integrations.entries().filter((entry) => !entry.builtIn)).toEqual([])
    expect(owed.list()).toEqual([ORIGIN])
  })
})

describe('a Delete answered before an install adds a library of the same site', () => {
  it('lets go of the libraries it was answered for, and leaves the one the install added while it waited its turn', async () => {
    const made = rigOf([library2])
    addLibrary(made)
    const owed = createReleasesOwed({ userData: undefined })
    const known = libraryIdsOf(made.integrations, ORIGIN)
    expect([...known]).toEqual([`${ORIGIN}#adder`])
    let open: () => void = () => {}
    const gate = new Promise<void>((resolve) => { open = resolve })
    const publisher = (async () => { await gate; return undefined }) as unknown as NonNullable<Rig['deps']['publisher']>
    const service = serviceOf(made, owed, { loader: keptLoader(made), publisher })
    const installing = service.install({ hintedUrl: ORIGIN })
    await new Promise<void>((resolve) => { setTimeout(resolve, 50) })
    const releasing = service.releaseIfLast(ORIGIN, known)
    await new Promise<void>((resolve) => { setTimeout(resolve, 50) })
    open()
    expect((await installing).outcome).toBe('installed')
    expect(await releasing).toBe('released')
    expect(libraryRows(made)).toEqual([`${ORIGIN}#adder2`])
    expect(owed.list()).toEqual([])
  })
})

describe('a Remove that waits behind an install of a library of the same site', () => {
  it('releases the libraries the site held when it was asked, and not the one the install added: the card, the page and the widget Remove ask no more than that', async () => {
    const made = rigOf([library2])
    addLibrary(made)
    expect(made.integrations.change((rows) => add(rows, installedRow(searchDeclaration(), 'search', ORIGIN))).ok).toBe(true)
    const owed = createReleasesOwed({ userData: undefined })
    let open: () => void = () => {}
    const gate = new Promise<void>((resolve) => { open = resolve })
    const publisher = (async () => { await gate; return undefined }) as unknown as NonNullable<Rig['deps']['publisher']>
    const service = serviceOf(made, owed, { loader: keptLoader(made), publisher })
    const installing = service.install({ hintedUrl: ORIGIN })
    await new Promise<void>((resolve) => { setTimeout(resolve, 50) })
    const removing = service.remove(`${ORIGIN}#search`)
    await new Promise<void>((resolve) => { setTimeout(resolve, 50) })
    open()
    expect((await installing).outcome).toBe('installed')
    expect((await removing).ok).toBe(true)
    expect(libraryRows(made)).toEqual([`${ORIGIN}#adder2`])
  })
})

describe('a list of releases owed whose file cannot be used as a whole', () => {
  const listFile = (made: Rig): string => join(made.userData, 'integrations', 'releases-owed.json')
  const seedList = (made: Rig, text: string): void => {
    mkdirSync(join(made.userData, 'integrations'), { recursive: true })
    writeFileSync(listFile(made), text)
  }

  it('refuses an install of a library alone, since the file may list the site and a start that reads it whole would release what the person installed', async () => {
    const made = rigOf([library2])
    const newer = JSON.stringify({ version: 2, origins: [ORIGIN] })
    seedList(made, newer)
    const owed = createReleasesOwed({ userData: made.userData, log: () => {} })
    expect(owed.holds(ORIGIN)).toBe(true)
    expect((await serviceOf(made, owed, { loader: keptLoader(made) }).install({ hintedUrl: ORIGIN })).outcome).toBe('refused')
    expect(libraryRows(made)).toEqual([])
    expect(readFileSync(listFile(made), 'utf8')).toBe(newer)
    seedList(made, JSON.stringify({ version: 1, origins: [ORIGIN] }))
    const restarted = createReleasesOwed({ userData: made.userData, log: () => {} })
    expect(restarted.list()).toEqual([ORIGIN])
    expect(await serviceOf(made, restarted).releaseLeftovers()).toEqual([ORIGIN])
    expect(libraryRows(made)).toEqual([])
  })

  it('leaves the entry it keeps for a site as it is when an install of the site pins files and the pin fails, since nothing was owed by the install', async () => {
    const made = rigOf([standardDeclaration(trade)])
    const text = `{"version":1,"origins":[{ "origin": "${ORIGIN}",  "since": 1.0 }]}`
    seedList(made, text)
    const owed = createReleasesOwed({ userData: made.userData, log: () => {} })
    const bundles = { ...made.bundles, pin: async () => ({ ok: false as const, reason: 'no room' }) }
    expect((await serviceOf(made, owed, { bundles }).install({ hintedUrl: ORIGIN })).outcome).toBe('refused')
    expect(readFileSync(listFile(made), 'utf8')).toBe(text)
    expect(owed.holds(ORIGIN)).toBe(true)
  })
})
