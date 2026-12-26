// An install a page asked for, over a whole install: the files are held to the hash the page named, its sheet is the one question, and
// the version of the package that page asked for before is the one a new version replaces.
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import type { SiteExtensions } from '../carried-extensions.js'
import { createInstallRunner } from '../install-runner.js'
import type { InstallRunResult } from '../install-runner.js'
import { setState } from '../../../integrations/registry-edit.js'
import { ORIGIN, createRig, scoreDeclaration, searchDeclaration, sha256 } from './install-rig.js'
import { grantFor } from './support.js'
import type { Rig } from './install-rig.js'
import { NO_HASH, OTHER, PACKAGE, PAGE_CONTENT, STORE, askOf, heldBack, heldVersion, pageOf, replacing, rootOf, site } from './page-install-rig.js'

const rigs: Rig[] = []
const rig = (...args: Parameters<typeof createRig>): Rig => { const made = createRig(...args); rigs.push(made); return made }
afterEach(() => { for (const made of rigs.splice(0)) made.dispose() })

const refusalCodes = (result: InstallRunResult): readonly string[] => result.outcome === 'refused' ? result.refusals.map((refusal) => refusal.code) : []
const rowsOf = (made: Rig): string[] => made.integrations.entries().filter((entry) => !entry.builtIn).map((entry) => entry.id)
const ask = askOf

const CRX = new Uint8Array([0x43, 0x72, 0x32, 0x34, 1, 2, 3, 4])

describe('an install a page asked for', () => {
  it('is put by the page\'s sheet and not by the panel, and adds every integration of the package', async () => {
    const made = rig(site())
    const page = pageOf(await rootOf(made))
    const result = await made.runner.install({ hintedUrl: ORIGIN, askedBy: STORE, page })
    expect(result).toMatchObject({ outcome: 'installed', ids: [`${ORIGIN}#score`, `${ORIGIN}#search`] })
    expect(made.asked).toEqual([])
    expect(page.sheet).toHaveBeenCalledTimes(1)
    expect(ask(page).plan.package?.name).toBe(PACKAGE)
    expect(ask(page).content.items).toHaveLength(2)
    expect(ask(page).bundleHash).toBe(page.sha256)
    expect(ask(page).update).toBeUndefined()
  })

  it('records who asked beside the package, with the version, so that page may ask for the next one', async () => {
    const made = rig(site())
    await made.runner.install({ hintedUrl: ORIGIN, askedBy: STORE, page: pageOf(await rootOf(made)) })
    expect(made.packageNames.of(ORIGIN)).toMatchObject({ name: PACKAGE, askedBy: STORE, version: '1.0.0' })
  })

  it('shows the sheet even when no integration asks the person anything', async () => {
    const made = rig({ content: PAGE_CONTENT, site: { manifest: { id: PACKAGE }, integrations: [searchDeclaration()] } })
    const page = pageOf(await rootOf(made))
    expect(await made.runner.install({ hintedUrl: ORIGIN, askedBy: STORE, page })).toMatchObject({ outcome: 'installed' })
    expect(page.sheet).toHaveBeenCalledTimes(1)
  })

  it('takes the manifest\'s package when the page named none', async () => {
    const made = rig(site())
    const page = pageOf(await rootOf(made), { package: undefined })
    expect((await made.runner.install({ hintedUrl: ORIGIN, askedBy: STORE, page })).outcome).toBe('installed')
  })

  it('is refused, with no sheet and nothing written, when the files are not the ones the page named by their hash', async () => {
    const made = rig(site())
    const page = pageOf(NO_HASH)
    expect(refusalCodes(await made.runner.install({ hintedUrl: ORIGIN, askedBy: STORE, page }))).toEqual(['page-hash-differs'])
    expect(page.sheet).not.toHaveBeenCalled()
    expect(rowsOf(made)).toEqual([])
    expect(made.packageNames.list()).toEqual([])
  })

  it('is refused, with no sheet and nothing written, when the package the page named is not the manifest\'s', async () => {
    const made = rig(site())
    const page = pageOf(await rootOf(made), { package: 'com.example.other' })
    expect(refusalCodes(await made.runner.install({ hintedUrl: ORIGIN, askedBy: STORE, page }))).toEqual(['page-package-differs'])
    expect(page.sheet).not.toHaveBeenCalled()
    expect(rowsOf(made)).toEqual([])
  })

  it('adds nothing when the sheet is turned away', async () => {
    const made = rig(site())
    const page = pageOf(await rootOf(made), {}, false)
    expect(await made.runner.install({ hintedUrl: ORIGIN, askedBy: STORE, page })).toEqual({ outcome: 'cancelled' })
    expect(rowsOf(made)).toEqual([])
    expect(made.packageNames.list()).toEqual([])
  })

  it('is refused in a private window, as every install is, before the sheet', async () => {
    const made = rig({ ...site(), privateSession: true })
    const page = pageOf(NO_HASH)
    expect(refusalCodes(await made.runner.install({ hintedUrl: ORIGIN, askedBy: STORE, page }))).toEqual(['private-window'])
    expect(page.sheet).not.toHaveBeenCalled()
  })

  it('is refused a name of the browser\'s own, which the manifest cannot claim, with no sheet', async () => {
    const made = rig(site({ id: 'orivon.sneaky' }))
    const page = pageOf(await rootOf(made), { package: 'orivon.sneaky' })
    expect(refusalCodes(await made.runner.install({ hintedUrl: ORIGIN, askedBy: STORE, page }))).toEqual(['page-package-differs'])
    expect(page.sheet).not.toHaveBeenCalled()
    expect(rowsOf(made)).toEqual([])
  })
})

describe('a package this browser holds already', () => {
  it('is answered as a Cancel is, and only once the person has closed the notice that says it is added', async () => {
    const made = rig(site())
    const root = await rootOf(made)
    expect((await made.runner.install({ hintedUrl: ORIGIN, askedBy: STORE, page: pageOf(root) })).outcome).toBe('installed')
    let close: () => void = () => {}
    vi.mocked(made.deps.ask).mockImplementationOnce(async (_caller, spec) => {
      made.asked.push(spec)
      await new Promise<void>((resolve) => { close = resolve })
      return { response: 0, checkboxChecked: false, clicked: true }
    })
    let ended = false
    const again = pageOf(root)
    const asking = made.runner.install({ hintedUrl: ORIGIN, askedBy: STORE, page: again }).finally(() => { ended = true })
    await vi.waitFor(() => { expect(made.asked).toHaveLength(1) })
    expect(ended).toBe(false)
    expect(made.asked[0]).toMatchObject({ kind: 'notice', title: 'Not added' })
    close()
    expect(heldBack(made, await asking)).toEqual(['already-added'])
    expect(again.sheet).not.toHaveBeenCalled()
  })

  it('puts no notice to the person for an add they started themselves', async () => {
    const made = rig(site())
    expect((await made.runner.install({ hintedUrl: ORIGIN, ids: ['score'] })).outcome).toBe('installed')
    const notices = (): number => made.asked.filter((spec) => spec.kind === 'notice').length
    expect(refusalCodes(await made.runner.install({ hintedUrl: ORIGIN, ids: ['score'] }))).toEqual(['already-added'])
    expect(notices()).toBe(0)
  })
})

describe('the name of a package a page asked for', () => {
  it('stays with the origin that holds it: a page that did not ask for the version held cannot replace it', async () => {
    const made = rig(site())
    heldVersion(made, [scoreDeclaration()], null)
    const page = pageOf(await rootOf(made))
    const result = await replacing(made).install({ hintedUrl: ORIGIN, askedBy: STORE, page })
    expect(heldBack(made, result)).toEqual(['package-name-held'])
    expect(page.sheet).not.toHaveBeenCalled()
    expect(made.integrations.entries().some((entry) => entry.origin === OTHER)).toBe(true)
  })

  it('stays with the origin that holds it when another page asked for the version held', async () => {
    const made = rig(site())
    heldVersion(made, [scoreDeclaration()], 'https://someone-else.example')
    const page = pageOf(await rootOf(made))
    expect(heldBack(made, await replacing(made).install({ hintedUrl: ORIGIN, askedBy: STORE, page }))).toEqual(['package-name-held'])
    expect(page.sheet).not.toHaveBeenCalled()
  })

  it('is passed to the next version when the page that asked for the held one asks, and the held version is taken away after the yes', async () => {
    const made = rig(site())
    heldVersion(made, [scoreDeclaration()])
    const page = pageOf(await rootOf(made))
    expect(await replacing(made).install({ hintedUrl: ORIGIN, askedBy: STORE, page })).toMatchObject({ outcome: 'installed' })
    expect(ask(page).update?.from).toBe('1.0.0')
    expect(made.integrations.entries().some((entry) => entry.origin === OTHER)).toBe(false)
    expect(made.packageNames.of(ORIGIN)).toMatchObject({ name: PACKAGE, askedBy: STORE })
  })

  it('lists only what the held version lacks as new, and the rest as what it already did', async () => {
    const made = rig(site())
    heldVersion(made, [scoreDeclaration()])
    const page = pageOf(await rootOf(made))
    await replacing(made).install({ hintedUrl: ORIGIN, askedBy: STORE, page })
    const update = ask(page).update
    const names = ask(page).content.items.map((item, position) => ({ position, id: item.id }))
    const added = names.filter((each) => update?.newItems.has(each.position)).map((each) => each.id)
    expect(added).toEqual([`${ORIGIN}#search`])
  })

  it('keeps the held version when the person turns the sheet away', async () => {
    const made = rig(site())
    heldVersion(made, [scoreDeclaration()])
    const page = pageOf(await rootOf(made), {}, false)
    expect(await replacing(made).install({ hintedUrl: ORIGIN, askedBy: STORE, page })).toEqual({ outcome: 'cancelled' })
    expect(made.integrations.entries().some((entry) => entry.origin === OTHER)).toBe(true)
    expect(made.integrations.entries().some((entry) => entry.origin === ORIGIN)).toBe(false)
  })

  it('refuses the install, adding nothing, when the held version cannot be taken away', async () => {
    const made = rig(site())
    heldVersion(made, [scoreDeclaration()])
    const page = pageOf(await rootOf(made))
    const stuck = createInstallRunner({ ...made.deps, replace: async () => false })
    expect((await stuck.install({ hintedUrl: ORIGIN, askedBy: STORE, page })).outcome).toBe('refused')
    expect(made.integrations.entries().some((entry) => entry.origin === ORIGIN)).toBe(false)
  })
})

describe('a version that takes the place of the one held', () => {
  it('keeps off what the person switched off, their private window answer and the providers they chose', async () => {
    const made = rig(site())
    heldVersion(made, [scoreDeclaration()])
    const id = `${OTHER}#${scoreDeclaration().id}`
    const [first] = made.integrations.entries().filter((entry) => entry.id === id)
    if (first === undefined) throw new Error('no held row')
    expect(made.integrations.change((rows) => setState(rows, { id, key: first.key }, 'off')).ok).toBe(true)
    expect(made.integrations.setPrivateWindows(id, true).ok).toBe(true)
    made.integrations.grants.put(grantFor(scoreDeclaration(), OTHER, { providerOverrides: { ETH_NET_0_1: 'builtin:helios' } }))
    const page = pageOf(await rootOf(made))
    expect(await replacing(made).install({ hintedUrl: ORIGIN, askedBy: STORE, page })).toMatchObject({ outcome: 'installed' })
    const row = made.integrations.entries().find((entry) => entry.id === `${ORIGIN}#${scoreDeclaration().id}`)
    expect(row).toMatchObject({ state: 'off', privateWindows: true })
    expect(made.integrations.grants.list().find((record) => record.origin === ORIGIN && record.declarationId === scoreDeclaration().id)?.providerOverrides).toEqual({ ETH_NET_0_1: 'builtin:helios' })
  })

  it('moves the extension the held version carried, once the person said yes', async () => {
    const extension = { type: 'extension', id: 'blocker', name: 'Blocker', crx: 'blocker.crx', hash: sha256(CRX) } as Integration
    const made = rig({ site: { manifest: { id: PACKAGE, name: 'Example package' }, integrations: [searchDeclaration(), extension], files: { 'blocker.crx': CRX } }, content: site().content })
    heldVersion(made, [searchDeclaration()])
    const install = vi.fn<SiteExtensions['install']>(async () => ({ installed: true }))
    const runner = createInstallRunner({ ...made.deps, replace: async (origin) => made.integrations.change((rows) => ({ ok: true, entries: rows.filter((row) => row.origin !== origin) })).ok, siteExtensions: { installed: () => [], install, update: async () => ({ kind: 'absent' }), checked: async () => {} } })
    const page = pageOf(await rootOf(made))
    const result = await runner.install({ hintedUrl: ORIGIN, askedBy: STORE, page })
    expect(result).toEqual(expect.objectContaining({ outcome: 'installed' }))
    expect(page.sheet).toHaveBeenCalledOnce()
    expect(install.mock.calls[0]?.[0]).toMatchObject({ origin: ORIGIN, movesFrom: OTHER })
    expect(made.packageNames.of(ORIGIN)?.name).toBe(PACKAGE)
  })
})
