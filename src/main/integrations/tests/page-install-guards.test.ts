// What a page's install holds the request to before it reads the profile or adds anything: the files are held to the hash before any name, package or
// installed row is looked at, the address must be the files' own, a version never moves back, a package keeps the page that asked for it, and the person
// deciding does not hold the install's turn.
import { afterEach, describe, expect, it } from 'vitest'
import { builtIn, grantFor, seeded } from './support.js'
import { recordedHosting } from './check-hosting-rig.js'
import type { Integration } from '../../../contracts/index.js'
import type { ConformanceInvoke } from '../../../standards/conformance.js'
import { pinOfList } from '../../../wallet/address-list.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { createInstallRunner } from '../install-runner.js'
import type { InstallRunResult } from '../install-runner.js'
import { createTurns } from '../turns.js'
import { ORIGIN, createRig, scoreDeclaration } from './install-rig.js'
import type { Rig } from './install-rig.js'
import { NO_HASH, OTHER, PACKAGE, PAGE_CID, PAGE_CONTENT, STORE, askOf, heldBack, heldVersion, pageOf, replacing, rootOf, site } from './page-install-rig.js'

const rigs: Rig[] = []
const rig = (...args: Parameters<typeof createRig>): Rig => { const made = createRig(...args); rigs.push(made); return made }
afterEach(() => { for (const made of rigs.splice(0)) made.dispose() })

const codes = (result: InstallRunResult): readonly string[] => result.outcome === 'refused' ? result.refusals.map((refusal) => refusal.code) : []
const words = (result: InstallRunResult): readonly string[] => result.outcome === 'refused' ? result.refusals.map((refusal) => refusal.words) : []
const rowsOf = (made: Rig, origin: string): string[] => made.integrations.entries().filter((entry) => !entry.builtIn && entry.origin === origin).map((entry) => entry.id)
const request = { hintedUrl: ORIGIN, askedBy: STORE }

describe('the files are held to the hash before anything of the profile is read', () => {
  it('refuses a wrong hash in the same words whether the package is new, added already, or its name is held by another origin', async () => {
    const fresh = rig(site())
    const added = rig(site())
    expect((await added.runner.install({ ...request, page: pageOf(await rootOf(added)) })).outcome).toBe('installed')
    const held = rig(site())
    heldVersion(held, [scoreDeclaration()], null)
    const results = [
      await fresh.runner.install({ ...request, page: pageOf(NO_HASH) }),
      await added.runner.install({ ...request, page: pageOf(NO_HASH) }),
      await replacing(held).install({ ...request, page: pageOf(NO_HASH) })
    ]
    expect(results.map(codes)).toEqual([['page-hash-differs'], ['page-hash-differs'], ['page-hash-differs']])
    expect(new Set(results.flatMap(words)).size).toBe(1)
  })

  it('shows no sheet and writes nothing for a wrong hash, with the name held or not', async () => {
    const made = rig(site())
    heldVersion(made, [scoreDeclaration()], null)
    const page = pageOf(NO_HASH)
    await replacing(made).install({ ...request, page })
    expect(page.sheet).not.toHaveBeenCalled()
    expect(rowsOf(made, ORIGIN)).toEqual([])
    expect(made.packageNames.of(ORIGIN)).toBeUndefined()
  })

  it('still refuses a held name for files that are the page\'s own, once the hash is right', async () => {
    const made = rig(site())
    heldVersion(made, [scoreDeclaration()], null)
    expect(heldBack(made, await replacing(made).install({ ...request, page: pageOf(await rootOf(made)) }))).toEqual(['package-name-held'])
  })
})

describe('the address is the files\' own', () => {
  it('is refused when the content identifier the page named is not the root the manifest was read at, with no sheet', async () => {
    const made = rig(site())
    const page = pageOf(await rootOf(made), { cid: `${PAGE_CID.slice(0, -1)}a` })
    expect(codes(await made.runner.install({ ...request, page }))).toEqual(['page-address-differs'])
    expect(page.sheet).not.toHaveBeenCalled()
    expect(rowsOf(made, ORIGIN)).toEqual([])
  })

  it('is refused when the manifest was not read from a root at all: a name or a feed leads to one that can change', async () => {
    const made = rig({ site: site().site })
    const page = pageOf(await rootOf(made))
    expect(codes(await made.runner.install({ ...request, page }))).toEqual(['page-address-differs'])
    expect(page.sheet).not.toHaveBeenCalled()
  })

  it('is refused when the root the manifest was read at is another one than the address itself, whatever the files hash to', async () => {
    const made = rig({ ...site(), content: { ...PAGE_CONTENT, identity: `cid:${PAGE_CID.slice(0, -1)}b`, type: 'ipfs', via: 'key' } })
    const page = pageOf(await rootOf(made))
    expect(codes(await made.runner.install({ ...request, page }))).toEqual(['page-address-differs'])
  })
})

describe('a package keeps the page that asked for it', () => {
  it('stays the page that asked for the held version when another page asks for the same address', async () => {
    const made = rig(site())
    const root = await rootOf(made)
    expect((await made.runner.install({ ...request, ids: ['score'], page: pageOf(root) })).outcome).toBe('installed')
    const other = 'https://other-page.example'
    expect((await made.runner.install({ hintedUrl: ORIGIN, askedBy: other, page: pageOf(root, { askedBy: other }) })).outcome).toBe('installed')
    expect(made.packageNames.of(ORIGIN)).toMatchObject({ askedBy: STORE, version: '1.0.0' })
    const third = pageOf(root, { askedBy: other })
    expect(heldBack(made, await replacing(made).install({ hintedUrl: ORIGIN, askedBy: other, page: third }))).toEqual(['already-added'])
  })

  it('gives a page no claim on a package the person added themselves', async () => {
    const made = rig(site())
    expect((await made.runner.install({ hintedUrl: ORIGIN, ids: ['score'] })).outcome).toBe('installed')
    expect(made.packageNames.of(ORIGIN)?.askedBy).toBeUndefined()
    expect((await made.runner.install({ ...request, page: pageOf(await rootOf(made)) })).outcome).toBe('installed')
    expect(made.packageNames.of(ORIGIN)?.askedBy).toBeUndefined()
  })
})

describe('a version never moves back', () => {
  it('refuses an update to a lower version, with no sheet and the held version untouched', async () => {
    const made = rig(site())
    heldVersion(made, [scoreDeclaration()])
    made.serve({ version: '0.9.0' })
    const page = pageOf(await rootOf(made))
    const result = await replacing(made).install({ ...request, page })
    expect(heldBack(made, result)).toEqual(['page-version-lower'])
    expect(made.asked.at(-1)).toMatchObject({ message: expect.stringMatching(/0\.9\.0.*1\.0\.0/) })
    expect(page.sheet).not.toHaveBeenCalled()
    expect(rowsOf(made, OTHER).length).toBe(1)
    expect(rowsOf(made, ORIGIN)).toEqual([])
  })

  it('takes the same version and a later one', async () => {
    for (const version of ['1.0.0', '1.0.1']) {
      const made = rig(site())
      heldVersion(made, [scoreDeclaration()])
      made.serve({ version })
      expect((await replacing(made).install({ ...request, page: pageOf(await rootOf(made)) })).outcome, version).toBe('installed')
    }
  })
})

describe('a version that no longer carries the extension the held one did', () => {
  it('is installed in its place, and the extension stays', async () => {
    const made = rig(site())
    heldVersion(made, [scoreDeclaration()])
    const carried = { ...(seeded(builtIn('x', 'extension', 'extension'))[0] as IntegrationEntry), builtIn: false, id: 'chrome-extension://abcdefghijklmnopabcdefghijklmnop', carrier: { origin: OTHER, hash: NO_HASH } }
    expect(made.integrations.change((rows) => ({ ok: true, entries: [...rows, carried] })).ok).toBe(true)

    const result = await replacing(made).install({ ...request, page: pageOf(await rootOf(made)) })

    expect(result.outcome).toBe('installed')
    expect(made.packageNames.of(ORIGIN)?.name).toBe('com.example.pkg')
    expect(rowsOf(made, ORIGIN).length).toBeGreaterThan(0)
    expect(rowsOf(made, OTHER)).toEqual([])
    expect(made.integrations.entries().some((entry) => entry.id === carried.id)).toBe(true)
  })
})

describe('a version whose name cannot be kept', () => {
  it('is refused before the version held is taken away', async () => {
    const made = rig(site())
    heldVersion(made, [scoreDeclaration()])
    const page = pageOf(await rootOf(made))
    page.sheet.mockImplementation(async () => { Object.assign(made.packageNames, { keep: () => undefined }); return true })

    expect((await replacing(made).install({ ...request, page })).outcome).toBe('refused')
    expect(rowsOf(made, OTHER).length).toBeGreaterThan(0)
    expect(rowsOf(made, ORIGIN)).toEqual([])
  })
})

describe('the person deciding does not hold the install\'s turn', () => {
  /** A sheet that answers when told to, and the install running behind it. */
  async function waiting (made: Rig, turns = createTurns()): Promise<{ answer: (yes: boolean) => void, install: Promise<InstallRunResult>, turns: ReturnType<typeof createTurns> }> {
    const page = pageOf(await rootOf(made))
    let answer: (yes: boolean) => void = () => {}
    page.sheet.mockImplementation(async () => await new Promise<boolean>((resolve) => { answer = resolve }))
    const install = createInstallRunner(made.deps, turns).install({ ...request, page })
    for (let waited = 0; page.sheet.mock.calls.length === 0 && waited < 400; waited++) await new Promise((resolve) => setTimeout(resolve, 25))
    expect(page.sheet).toHaveBeenCalledTimes(1)
    return { answer: (yes) => { answer(yes) }, install, turns }
  }

  it('lets a removal of the same profile run while the sheet waits', async () => {
    const made = rig(site())
    const { answer, install, turns } = await waiting(made)
    expect(await turns(async () => 'ran')).toBe('ran')
    answer(true)
    expect(await install).toMatchObject({ outcome: 'installed' })
  })

  it('lets another install run, and queues the answered one behind it', async () => {
    const made = rig(site())
    const { answer, install, turns } = await waiting(made)
    const order: string[] = []
    const other = turns(async () => { order.push('other') })
    await other
    answer(true)
    await install
    order.push('page')
    expect(order).toEqual(['other', 'page'])
  })

  it('adds nothing, and says so, when what the install would do changed while the sheet was open', async () => {
    const made = rig(site())
    const { answer, install, turns } = await waiting(made)
    // The search engine of the package is added from "Add from a site..." while the sheet waits, in the same turns.
    expect((await createInstallRunner(made.deps, turns).install({ hintedUrl: ORIGIN, ids: ['search'] })).outcome).toBe('installed')
    answer(true)
    const result = await install
    expect(codes(result)).toEqual(['page-changed'])
    expect(rowsOf(made, ORIGIN)).toEqual([`${ORIGIN}#search`])
  })

  it('adds nothing when the person says no, as before', async () => {
    const made = rig(site())
    const { answer, install } = await waiting(made)
    answer(false)
    expect(await install).toEqual({ outcome: 'cancelled' })
    expect(rowsOf(made, ORIGIN)).toEqual([])
  })

  it('adds the package when nothing changed meanwhile, and a record of another package does not count as a change', async () => {
    const made = rig(site())
    const { answer, install } = await waiting(made)
    made.integrations.grants.put(grantFor(scoreDeclaration(), OTHER))
    answer(true)
    expect(await install).toMatchObject({ outcome: 'installed' })
  })
})

describe('the sheet is told what it is asked for', () => {
  it('carries the facts of the question and the choices a held version kept', async () => {
    const made = rig(site())
    heldVersion(made, [scoreDeclaration()])
    made.integrations.grants.put(grantFor(scoreDeclaration(), OTHER, { grants: [{ id: 'web3-score', risk: 6, optional: false, on: false }], uses: [] }))
    const page = pageOf(await rootOf(made))
    await replacing(made).install({ ...request, page })
    const { update, content } = askOf(page)
    expect(content.question.facts?.length).toBeGreaterThan(0)
    expect([...(update?.kept ?? [])]).toEqual([['r0', { on: false }]])
  })
})

describe('a version whose Address list describes another path than the one held', () => {
  const list = { type: 'address-list', id: 'mine', name: 'My accounts', codes: ['ETH_0_1'], entry: 'list.html' } as Integration
  const FIRST = 'm/44\'/60\'/1\'/0/{i}'
  const nodes = recordedHosting((): ConformanceInvoke => async () => ({ kind: 'derivation', pathTemplate: FIRST }))
  /** What the sheet says changes, when the version held was pinned at `pathTemplate`. */
  async function changesFrom (pathTemplate: string): Promise<readonly string[]> {
    const made = rig({ site: { manifest: { id: PACKAGE, name: 'Example package' }, integrations: [list], files: { 'list.html': '<!doctype html><title>list</title>' } }, content: site().content })
    heldVersion(made, [list])
    made.integrations.grants.put(grantFor(list, OTHER, { listPins: { ETH_0_1: pinOfList({ kind: 'derivation', id: 'x', code: 'ETH_0_1', label: 'x', pathTemplate }) } }))
    const page = pageOf(await rootOf(made))
    const replace = async (origin: string): Promise<boolean> => made.integrations.change((rows) => ({ ok: true, entries: rows.filter((row) => row.origin !== origin) })).ok
    expect(await createInstallRunner({ ...made.deps, nodes, replace }).install({ ...request, page })).toMatchObject({ outcome: 'installed' })
    return askOf(page).update?.changes.map((change) => change.words) ?? []
  }

  it('says on the sheet that the connected sites are given other addresses, and says nothing when the path is the same', async () => {
    expect(await changesFrom('m/44\'/60\'/2\'/0/{i}')).toEqual([expect.stringContaining('other addresses for ETH_0_1')])
    expect(await changesFrom(FIRST)).toEqual([])
  })
})
