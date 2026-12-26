import { afterEach, describe, expect, it, vi } from 'vitest'
import { CANCEL } from '../install-prompt.js'
import { createInstallRunner } from '../install-runner.js'
import type { InstallRunDeps } from '../install-runner.js'
import type { CarriedFile, CarriedInstall, HeldCarried, SiteExtensions } from '../carried-extensions.js'
import type { Integration } from '../../../contracts/index.js'
import { ORIGIN, createRig, scoreDeclaration, sha256 } from './install-rig.js'
import type { Rig } from './install-rig.js'
import { OTHER, PACKAGE, PAGE_CONTENT, STORE, heldVersion, pageOf, rootOf } from './page-install-rig.js'

const rigs: Rig[] = []
afterEach(() => { for (const made of rigs.splice(0)) made.dispose() })

const CRX = new Uint8Array([0x43, 0x72, 0x32, 0x34, 1, 2, 3, 4])

const extensionDeclaration = (over: Record<string, unknown> = {}): Integration =>
  ({ type: 'extension', id: 'blocker', name: 'Blocker', crx: 'blocker.crx', hash: sha256(CRX), ...over }) as Integration

interface Fake extends SiteExtensions {
  readonly installs: CarriedFile[]
  held: HeldCarried[]
  answer: CarriedInstall
}

function fakeExtensions (): Fake {
  const fake: Fake = {
    installs: [],
    held: [],
    answer: { installed: true },
    installed: () => fake.held,
    install: vi.fn(async (file: CarriedFile) => { fake.installs.push(file); return fake.answer }),
    update: vi.fn(async () => ({ kind: 'absent' as const })),
    checked: vi.fn(async () => {})
  }
  return fake
}

function rigWith (declarations: readonly Integration[], extensions: SiteExtensions | undefined, files: Record<string, string | Uint8Array> = { 'blocker.crx': CRX }, over: Partial<InstallRunDeps> = {}): { readonly made: Rig, readonly install: ReturnType<typeof createInstallRunner>['install'] } {
  const made = createRig({ site: { integrations: declarations, files } })
  rigs.push(made)
  const runner = createInstallRunner({ ...made.deps, publisher: async () => ({ ok: true, publisher: { kind: 'unobservable' } }), ...(extensions === undefined ? {} : { siteExtensions: extensions }), ...over })
  return { made, install: runner.install }
}

describe('adding an extension a site carries', () => {
  it('hands the extension subsystem the file from the verified bundle, the hash the declaration pins and the carrier\'s judgement, and asks no integration question', async () => {
    const extensions = fakeExtensions()
    const { made, install } = rigWith([extensionDeclaration()], extensions)
    const result = await install({ hintedUrl: `${ORIGIN}/`, ids: ['blocker'] })
    expect(result).toEqual({ outcome: 'installed', ids: [`${ORIGIN}#blocker`], bundleHash: undefined })
    expect(extensions.installs).toHaveLength(1)
    expect(extensions.installs[0]).toMatchObject({ origin: ORIGIN, declarationId: 'blocker', crxPath: 'blocker.crx', hash: sha256(CRX), score: { level: 3, by: 'Attila', carrier: 'https://app.example.com' }, publisher: { kind: 'unobservable' } })
    expect([...(extensions.installs[0]?.bytes ?? [])]).toEqual([...CRX])
    expect(made.asked).toEqual([])
  })

  it('writes nothing among the integrations: no row, no record, no pinned bundle', async () => {
    const { made, install } = rigWith([extensionDeclaration()], fakeExtensions())
    await install({ hintedUrl: `${ORIGIN}/` })
    expect(made.integrations.entries().filter((entry) => !entry.builtIn)).toEqual([])
    expect(made.integrations.grants.list()).toEqual([])
    expect(await made.bundles.pinnedHash(ORIGIN)).toBeUndefined()
  })

  it('leaves the judgement out when the carrier has none', async () => {
    const extensions = fakeExtensions()
    const { install } = rigWith([extensionDeclaration()], extensions, undefined, { softeningFor: async () => ({ level: undefined, badge: undefined }) })
    await install({ hintedUrl: `${ORIGIN}/` })
    expect(extensions.installs[0]?.score).toBeUndefined()
  })

  it('refuses a file the site does not publish, before the extension subsystem is asked', async () => {
    const extensions = fakeExtensions()
    const { install } = rigWith([extensionDeclaration({ crx: 'missing.crx' })], extensions, { 'blocker.crx': CRX })
    const result = await install({ hintedUrl: `${ORIGIN}/` })
    expect(result).toMatchObject({ outcome: 'refused' })
    expect(extensions.installs).toEqual([])
  })

  it('says why the extension subsystem refused it, in the words it gave', async () => {
    const extensions = fakeExtensions()
    extensions.answer = { installed: false, declined: false, reason: 'install refused: blocker.crx is not the file https://app.example.com pinned: its hash is different' }
    const { install } = rigWith([extensionDeclaration()], extensions)
    const result = await install({ hintedUrl: `${ORIGIN}/` })
    expect(result).toEqual({ outcome: 'refused', refusals: [{ code: 'extension-not-added', words: 'The package was refused: blocker.crx is not the file https://app.example.com pinned: its hash is different' }] })
  })

  it('is a cancel when the person declined the extension\'s question', async () => {
    const extensions = fakeExtensions()
    extensions.answer = { installed: false, declined: true, reason: 'declined by the person' }
    const { install } = rigWith([extensionDeclaration()], extensions)
    expect(await install({ hintedUrl: `${ORIGIN}/` })).toEqual({ outcome: 'cancelled', declined: true })
  })

  it('does not add one the browser holds from the same declaration', async () => {
    const extensions = fakeExtensions()
    extensions.held = [{ id: 'abc', name: 'Blocker', origin: ORIGIN, declarationId: 'blocker', hash: sha256(CRX) }]
    const { install } = rigWith([extensionDeclaration()], extensions)
    const result = await install({ hintedUrl: `${ORIGIN}/` })
    expect(result).toMatchObject({ outcome: 'refused', refusals: [{ code: 'already-added' }] })
    expect(extensions.installs).toEqual([])
  })

  it('is refused as one this build cannot run when no extension subsystem is there', async () => {
    const { install } = rigWith([extensionDeclaration()], undefined)
    expect(await install({ hintedUrl: `${ORIGIN}/` })).toMatchObject({ outcome: 'refused', refusals: [{ code: 'not-runnable' }] })
  })

  it('adds the rest of a site the usual way, then the extension, and lists both', async () => {
    const extensions = fakeExtensions()
    const { made, install } = rigWith([scoreDeclaration(), extensionDeclaration()], extensions)
    const result = await install({ hintedUrl: `${ORIGIN}/` })
    expect(result).toMatchObject({ outcome: 'installed', ids: [`${ORIGIN}#score`, `${ORIGIN}#blocker`] })
    expect(made.asked).toHaveLength(1)
    expect(extensions.installs).toHaveLength(1)
  })

  it('keeps what was added when the extension that came with it is declined', async () => {
    const extensions = fakeExtensions()
    extensions.answer = { installed: false, declined: true, reason: 'declined by the person' }
    const { made, install } = rigWith([scoreDeclaration(), extensionDeclaration()], extensions)
    const result = await install({ hintedUrl: `${ORIGIN}/` })
    expect(result).toMatchObject({ outcome: 'installed', ids: [`${ORIGIN}#score`] })
    expect(made.integrations.entries().some((entry) => entry.id === `${ORIGIN}#score`)).toBe(true)
  })

  it('tells the person when an extension that came with the rest was refused', async () => {
    const extensions = fakeExtensions()
    extensions.answer = { installed: false, declined: false, reason: 'install refused: blocker.crx is not the file https://app.example.com pinned: its hash is different' }
    const { made, install } = rigWith([scoreDeclaration(), extensionDeclaration()], extensions)
    const result = await install({ hintedUrl: `${ORIGIN}/` })
    expect(result).toMatchObject({ outcome: 'installed', ids: [`${ORIGIN}#score`] })
    const notice = made.asked.find((spec) => spec.title === 'Not added')
    expect(notice?.message).toContain('is not the file https://app.example.com pinned')
  })

  it('adds a library, which asks nothing, only once the extension beside it is in: a no leaves no row behind', async () => {
    const wasm = new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00])
    const library = { type: 'library', id: 'add', name: 'Shared adder', library: 'lib.add@1.0.0', module: 'lib/add.wasm', hash: sha256(wasm) } as Integration
    for (const declined of [true, false]) {
      const extensions = fakeExtensions()
      extensions.answer = { installed: false, declined, reason: declined ? 'declined by the person' : 'install refused: the hash is different' }
      const keep = vi.fn(async () => ({ ok: true as const, stored: true }))
      const made = createRig({ site: { integrations: [library, extensionDeclaration()], files: { 'blocker.crx': CRX, 'lib/add.wasm': wasm } }, libraries: { keep } })
      rigs.push(made)
      const runner = createInstallRunner({ ...made.deps, publisher: async () => ({ ok: true, publisher: { kind: 'unobservable' } }), siteExtensions: extensions })
      const result = await runner.install({ hintedUrl: `${ORIGIN}/` })
      expect(result.outcome).toBe(declined ? 'cancelled' : 'refused')
      expect(made.integrations.entries().filter((entry) => !entry.builtIn)).toEqual([])
      expect(keep).not.toHaveBeenCalled()
    }
  })

  it('adds nothing of the site when the person cancels the integrations\' question first, and never asks about the extension', async () => {
    const extensions = fakeExtensions()
    const { made, install } = rigWith([scoreDeclaration(), extensionDeclaration()], extensions)
    made.script.press = CANCEL
    expect(await install({ hintedUrl: `${ORIGIN}/` })).toEqual({ outcome: 'cancelled' })
    expect(extensions.installs).toEqual([])
  })
})

describe('a page that asks for a package made only of an extension', () => {
  async function ask (answer: CarriedInstall): Promise<{ readonly result: unknown, readonly sheeted: number }> {
    const extensions = fakeExtensions()
    extensions.answer = answer
    const made = createRig({ content: PAGE_CONTENT, site: { manifest: { id: PACKAGE, name: 'Example package' }, integrations: [extensionDeclaration()], files: { 'blocker.crx': CRX } } })
    rigs.push(made)
    const runner = createInstallRunner({ ...made.deps, publisher: async () => ({ ok: true, publisher: { kind: 'unobservable' } }), siteExtensions: extensions })
    const page = pageOf(await rootOf(made))
    return { result: await runner.install({ hintedUrl: ORIGIN, askedBy: page.askedBy, page }), sheeted: page.sheet.mock.calls.length }
  }

  it('says the extension\'s question was put, for an Add and for a Cancel', async () => {
    const added = await ask({ installed: true })
    expect(added.sheeted).toBe(0)
    expect(added.result).toMatchObject({ outcome: 'installed', extensionsAsked: { package: PACKAGE, update: false } })
    const declined = await ask({ installed: false, declined: true, reason: 'declined' })
    expect(declined.result).toMatchObject({ outcome: 'cancelled', extensionsAsked: { package: PACKAGE } })
  })
})

describe('a new version of a package that holds only an extension', () => {
  it('takes the place of the version held: the earlier integrations go once the extension is added, and stay when it is not', async () => {
    for (const added of [false, true]) {
      const made = createRig({ site: { manifest: { id: PACKAGE, name: 'Example package' }, integrations: [extensionDeclaration()], files: { 'blocker.crx': CRX } } })
      rigs.push(made)
      heldVersion(made, [scoreDeclaration()])
      const extensions = fakeExtensions()
      if (!added) extensions.answer = { installed: false, declined: true, reason: 'declined by the person' }
      const runner = createInstallRunner({ ...made.deps, publisher: async () => ({ ok: true, publisher: { kind: 'unobservable' } }), siteExtensions: extensions, replace: async (origin) => made.integrations.change((rows) => ({ ok: true, entries: rows.filter((row) => row.origin !== origin) })).ok })
      await runner.install({ hintedUrl: ORIGIN, askedBy: STORE })
      expect(made.integrations.entries().some((entry) => entry.origin === OTHER)).toBe(!added)
      expect(made.packageNames.of(added ? ORIGIN : OTHER)?.name).toBe(PACKAGE)
    }
  })
})
