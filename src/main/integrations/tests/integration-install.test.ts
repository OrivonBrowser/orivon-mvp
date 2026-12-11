import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { appRootDirectoryName } from '../../../loader/index.js'
import { add } from '../../../integrations/registry-edit.js'
import { keysOf } from '../../../integrations/registry-model.js'
import { createIntegrationInstall } from '../integration-install.js'
import { chooseHandler } from '../link-scheme-rows.js'
import { createReleasesOwed } from '../releases-owed.js'
import { createTurns } from '../turns.js'
import { createUpdateKept } from '../update-kept.js'
import { ORIGIN, createRig, scoreDeclaration, searchDeclaration, sha256, standardDeclaration, tradeFile } from './install-rig.js'
import type { Rig } from './install-rig.js'
import { installed as installedRow } from './support.js'
import { updatesRig } from './updates-rig.js'

const rigs: Rig[] = []
afterEach(() => { for (const made of rigs.splice(0)) made.dispose() })

describe('turns', () => {
  it('runs the work in the order it was asked, each after the one before has ended', async () => {
    const turns = createTurns()
    const events: string[] = []
    let release: () => void = () => {}
    const held = new Promise<void>((resolve) => { release = resolve })
    const first = turns(async () => { events.push('first begins'); await held; events.push('first ends') })
    const second = turns(async () => { events.push('second begins') })
    await new Promise<void>((resolve) => { setTimeout(resolve, 0) })
    expect(events).toEqual(['first begins'])
    release()
    await Promise.all([first, second])
    expect(events).toEqual(['first begins', 'first ends', 'second begins'])
  })

  it('lets work that queued meanwhile run while another waits outside its turn, and takes its turn again behind what queued meanwhile', async () => {
    const turns = createTurns()
    const events: string[] = []
    let answer: () => void = () => {}
    const waiting = new Promise<void>((resolve) => { answer = resolve })
    const first = turns(async (turn) => {
      events.push('first begins')
      await turn.outside(async () => { await waiting })
      events.push('first resumes')
    })
    const second = turns(async () => { events.push('second runs') })
    await second
    expect(events).toEqual(['first begins', 'second runs'])
    const third = turns(async () => { events.push('third runs') })
    answer()
    await Promise.all([first, third])
    expect(events).toEqual(['first begins', 'second runs', 'third runs', 'first resumes'])
  })

  it('goes on after work that failed, and gives that failure to whoever asked for it', async () => {
    const turns = createTurns()
    const failed = turns(async () => { throw new Error('no') })
    const next = turns(async () => 'ran')
    await expect(failed).rejects.toThrow('no')
    expect(await next).toBe('ran')
  })
})

describe('the install of a profile', () => {
  it('holds a removal until an install that is waiting for its answer has ended', async () => {
    const made = createRig({ site: { integrations: [searchDeclaration()] } })
    rigs.push(made)
    const service = createIntegrationInstall({ ...made.deps, endHost: async () => {}, refuseStarts: () => {}, allowStarts: () => {}, forgetKept: async () => {}, forgetFiles: async () => {}, forgetWallet: () => 'forgotten' as const })
    const first = await service.install({ hintedUrl: ORIGIN })
    expect(first.outcome).toBe('installed')
    await service.remove(`${ORIGIN}#search`)

    let answer: () => void = () => {}
    const waiting = new Promise<void>((resolve) => { answer = resolve })
    const asking = made.deps.ask as unknown as { mockImplementationOnce: (run: () => Promise<unknown>) => void }
    asking.mockImplementationOnce(async () => { await waiting; return { response: 0, checkboxChecked: false, clicked: true } })
    const installing = service.install({ hintedUrl: ORIGIN })
    await new Promise<void>((resolve) => { setTimeout(resolve, 50) })
    const removing = service.remove(`${ORIGIN}#search`)
    await new Promise<void>((resolve) => { setTimeout(resolve, 50) })
    let removed = false
    void removing.then(() => { removed = true })
    await Promise.resolve()
    expect(removed).toBe(false)
    answer()
    expect((await installing).outcome).toBe('cancelled')
    expect(await removing).toEqual({ ok: false, reason: 'unknown' })
  })

  it('runs a pass of its own once the install under way has ended and never beside it, and hands back what the pass returns', async () => {
    const made = createRig({ site: { integrations: [searchDeclaration()] } })
    rigs.push(made)
    const service = createIntegrationInstall({ ...made.deps, endHost: async () => {}, refuseStarts: () => {}, allowStarts: () => {}, forgetKept: async () => {}, forgetFiles: async () => {}, forgetWallet: () => 'forgotten' as const })
    let answer: () => void = () => {}
    const waiting = new Promise<void>((resolve) => { answer = resolve })
    const asking = made.deps.ask as unknown as { mockImplementationOnce: (run: () => Promise<unknown>) => void }
    const events: string[] = []
    asking.mockImplementationOnce(async () => { await waiting; events.push('answered'); return { response: 0, checkboxChecked: false, clicked: true } })
    const installing = service.install({ hintedUrl: ORIGIN })
    await new Promise<void>((resolve) => { setTimeout(resolve, 50) })
    const pass = service.betweenInstalls(async () => { events.push('pass'); return 7 })
    await new Promise<void>((resolve) => { setTimeout(resolve, 50) })
    expect(events).toEqual([])
    answer()
    expect(await pass).toBe(7)
    expect((await installing).outcome).toBe('cancelled')
    expect(events).toEqual(['answered', 'pass'])
    expect(await service.betweenInstalls(async () => 'again')).toBe('again')
  })

  describe('a release of what a site keeps', () => {
    const wasm = new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00])
    const library = { type: 'library', id: 'adder', name: 'Shared adder', library: 'lib.add@1.0.0', module: 'lib/add.wasm', hash: sha256(wasm) } as unknown as Integration
    const KEPT = 'https://kept.example'
    const libraryRows = (made: Rig): string[] => made.integrations.entries().filter((entry) => entry.type === 'library').map((entry) => entry.id)
    const addLibrary = (made: Rig, origin = ORIGIN): void => { expect(made.integrations.change((rows) => add(rows, installedRow(library, keysOf(library)[0] ?? '', origin))).ok).toBe(true) }
    const lateIn = async <T>(run: Promise<T>): Promise<T | 'waited'> => await Promise.race([run, new Promise<'waited'>((resolve) => { setTimeout(() => { resolve('waited') }, 200) })])
    const serviceOf = (made: Rig, over: Partial<Parameters<typeof createIntegrationInstall>[0]> = {}) => createIntegrationInstall({ ...made.deps, endHost: async () => {}, refuseStarts: () => {}, allowStarts: () => {}, forgetKept: async () => {}, forgetFiles: async () => {}, forgetWallet: () => 'forgotten' as const, ...over })
    const quiet = () => vi.spyOn(console, 'warn').mockImplementation(() => {})

    /** A site whose only integration is gone and whose files are still pinned: what a removal that was cut short leaves. */
    async function filesOnly () {
      const file = tradeFile()
      const made = createRig({ site: { integrations: [standardDeclaration(file)], files: { 'trade.json': file } } })
      rigs.push(made)
      const owed = createReleasesOwed({ userData: undefined })
      const service = serviceOf(made, { owed })
      expect((await service.install({ hintedUrl: ORIGIN })).outcome).toBe('installed')
      const row = made.integrations.entries().find((entry) => !entry.builtIn && entry.origin === ORIGIN)
      expect(made.integrations.uninstall(row?.id ?? '').ok).toBe(true)
      expect(await made.bundles.holdsFiles(ORIGIN)).toBe(true)
      return { made, service, owed }
    }

    /** A service over a site with two integrations, and a removal of one that holds the turn at the end of its host until `open` is called. */
    async function removing () {
      const made = createRig({ site: { integrations: [searchDeclaration(), scoreDeclaration()] } })
      rigs.push(made)
      let open: () => void = () => {}
      const gate = new Promise<void>((resolve) => { open = resolve })
      const service = serviceOf(made, { endHost: async () => { await gate } })
      expect((await service.install({ hintedUrl: ORIGIN })).outcome).toBe('installed')
      const removal = service.remove(`${ORIGIN}#search`)
      await new Promise<void>((resolve) => { setTimeout(resolve, 50) })
      return { made, service, open, removal }
    }

    it('does not wait for a removal or an install holding the turn when the site holds nothing here', async () => {
      const { service, open, removal } = await removing()
      const outcome = await lateIn(service.releaseIfLast('https://nothing.example'))
      open()
      await removal
      expect(outcome).toBe('released')
    })

    it('does not wait either when the site keeps an integration, which is what a Delete that ticked nothing finds', async () => {
      const { made, service, open, removal } = await removing()
      const outcome = await lateIn(service.releaseIfLast(ORIGIN))
      open()
      await removal
      expect(outcome).toBe('stays')
      expect(made.integrations.entries().some((entry) => entry.id === `${ORIGIN}#score`)).toBe(true)
    })

    it('does not count the row that remembers an app chosen for a kind of link: a site with nothing else is answered at once', async () => {
      const made = createRig()
      rigs.push(made)
      expect(made.integrations.change((rows) => chooseHandler(rows, { scheme: 'magnet', origin: ORIGIN, name: 'site.example', now: 7 })).ok).toBe(true)
      expect(await lateIn(serviceOf(made).releaseIfLast(ORIGIN))).toBe('released')
    })

    it('waits its turn when the site holds nothing but a library, so it never runs between the steps of a removal', async () => {
      const { made, service, open, removal } = await removing()
      addLibrary(made, KEPT)
      expect(await lateIn(service.releaseIfLast(KEPT))).toBe('waited')
      open()
      await removal
    })

    it('waits its turn when the site holds nothing but the files it ran from, which an install asking its question may be about to use', async () => {
      const { made, service } = await filesOnly()
      let answer: () => void = () => {}
      const waiting = new Promise<void>((resolve) => { answer = resolve })
      const asking = made.deps.ask as unknown as { mockImplementationOnce: (run: () => Promise<unknown>) => void }
      asking.mockImplementationOnce(async () => { await waiting; return { response: 0, checkboxChecked: false, clicked: true } })
      const installing = service.install({ hintedUrl: ORIGIN })
      await new Promise<void>((resolve) => { setTimeout(resolve, 50) })
      expect(await lateIn(service.releaseIfLast(ORIGIN))).toBe('waited')
      answer()
      await installing
    })

    it('answers a site whose rows were not read whole and that holds a library as stuck and owed, with nothing removed, and one that holds nothing as staying', async () => {
      const made = createRig()
      rigs.push(made)
      addLibrary(made, ORIGIN)
      const owed = createReleasesOwed({ userData: undefined })
      const service = serviceOf(made, { owed, integrations: { ...made.integrations, loadedWholeFor: () => false } })
      expect(await service.releaseIfLast(ORIGIN)).toBe('stuck')
      expect(libraryRows(made)).toEqual([`${ORIGIN}#adder`])
      expect(owed.list()).toEqual([ORIGIN])
      expect(await service.releaseIfLast('https://nothing.example')).toBe('stays')
      expect(owed.list()).toEqual([ORIGIN])
    })

    describe('at the start', () => {
      it('keeps a library added alone from a site the person keeps offline: nothing owes it a release', async () => {
        const made = createRig()
        rigs.push(made)
        addLibrary(made, ORIGIN)
        const owed = createReleasesOwed({ userData: undefined })
        const ANOTHER_OWED = 'https://another-owed.example'
        owed.add(ANOTHER_OWED)
        expect(await serviceOf(made, { owed }).releaseLeftovers()).toEqual([ANOTHER_OWED])
        expect(libraryRows(made)).toEqual([`${ORIGIN}#adder`])
        expect(owed.list()).toEqual([])
      })

      it('keeps the files of every site when the registry holds no row of it, since a registry that did not load looks empty', async () => {
        const { made } = await filesOnly()
        const nothingOwed = serviceOf(made, { owed: createReleasesOwed({ userData: undefined }) })
        expect(await nothingOwed.releaseLeftovers()).toEqual([])
        expect(await made.bundles.holdsFiles(ORIGIN)).toBe(true)
      })

      it('leaves nothing owed by an install that completed, since the site keeps an integration', async () => {
        const file = tradeFile()
        const made = createRig({ site: { integrations: [standardDeclaration(file)], files: { 'trade.json': file } } })
        rigs.push(made)
        const owed = createReleasesOwed({ userData: undefined })
        const service = serviceOf(made, { owed })
        expect((await service.install({ hintedUrl: ORIGIN })).outcome).toBe('installed')
        expect(owed.list()).toEqual([])
        expect(await service.releaseLeftovers()).toEqual([])
        expect(await made.bundles.holdsFiles(ORIGIN)).toBe(true)
      })

      it('releases the sites a release is owed to, and drops each from the list; a site it does not owe stays untouched', async () => {
        const made = createRig()
        rigs.push(made)
        const owed = createReleasesOwed({ userData: undefined })
        addLibrary(made, ORIGIN)
        addLibrary(made, KEPT)
        owed.add(ORIGIN)
        expect(await serviceOf(made, { owed }).releaseLeftovers()).toEqual([ORIGIN])
        expect(libraryRows(made)).toEqual([`${KEPT}#adder`])
        expect(owed.list()).toEqual([])
      })

      it('releases nothing, and keeps the list, while the rows were not read whole', async () => {
        const made = createRig()
        rigs.push(made)
        const owed = createReleasesOwed({ userData: undefined })
        addLibrary(made, ORIGIN)
        owed.add(ORIGIN)
        const service = serviceOf(made, { owed, integrations: { ...made.integrations, loadedWholeFor: () => false } })
        expect(await service.releaseLeftovers()).toEqual([])
        expect(libraryRows(made)).toEqual([`${ORIGIN}#adder`])
        expect(owed.list()).toEqual([ORIGIN])
      })

      it('goes on to the other sites when one of them throws, and keeps that one on the list', async () => {
        const warn = quiet()
        const made = createRig()
        rigs.push(made)
        const owed = createReleasesOwed({ userData: undefined })
        addLibrary(made, ORIGIN)
        addLibrary(made, KEPT)
        owed.add(ORIGIN)
        owed.add(KEPT)
        const uninstall = (id: string) => { if (id.startsWith(ORIGIN)) throw new Error('boom'); return made.integrations.uninstall(id) }
        const service = serviceOf(made, { owed, integrations: { ...made.integrations, uninstall } })
        expect(await service.releaseLeftovers()).toEqual([KEPT])
        warn.mockRestore()
        expect(owed.list()).toEqual([ORIGIN])
      })

      it('is owed again, across a restart, by a release that could not be made', async () => {
        const warn = quiet()
        const userData = mkdtempSync(join(tmpdir(), 'orivon-owed-'))
        try {
          const made = createRig()
          rigs.push(made)
          addLibrary(made, ORIGIN)
          const failing = { ...made.deps.bundles, release: async () => { throw new Error('busy') } }
          const first = serviceOf(made, { owed: createReleasesOwed({ userData, log: () => {} }), bundles: failing })
          expect(await first.releaseIfLast(ORIGIN)).toBe('stuck')
          warn.mockRestore()
          const second = serviceOf(made, { owed: createReleasesOwed({ userData, log: () => {} }) })
          expect(await second.releaseLeftovers()).toEqual([ORIGIN])
          expect(libraryRows(made)).toEqual([])
          expect(createReleasesOwed({ userData, log: () => {} }).list()).toEqual([])
        } finally {
          rmSync(userData, { recursive: true, force: true })
        }
      })

      it('looks at the folder of the files, not only at a pin it can read, so a pin that cannot be read does not make a site look empty', async () => {
        const { made, service } = await filesOnly()
        const folder = join(made.userData, 'integrations', 'bundles', appRootDirectoryName(ORIGIN))
        writeFileSync(join(folder, 'pin.json'), '{ not json')
        expect(await made.bundles.pinnedHash(ORIGIN)).toBeUndefined()
        expect(await service.releaseIfLast(ORIGIN)).toBe('released')
        expect(existsSync(folder)).toBe(false)
      })
    })
  })

  it('forgets the version of a site the person kept when its last integration is removed', async () => {
    const made = createRig({ site: { integrations: [searchDeclaration()] } })
    rigs.push(made)
    const kept = createUpdateKept({ userData: undefined, log: () => {} })
    const { sleep, end, relaunch, publisher } = updatesRig(made)
    const service = createIntegrationInstall({ ...made.deps, publisher, endHost: async () => {}, refuseStarts: () => {}, allowStarts: () => {}, forgetKept: async () => {}, forgetFiles: async () => {}, forgetWallet: () => 'forgotten' as const, updateExtras: { hosts: { sleep, end }, relaunch, publisher, kept, paused: () => false } })
    expect((await service.install({ hintedUrl: ORIGIN })).outcome).toBe('installed')
    kept.keep(ORIGIN, 'root-1')
    expect((await service.remove(`${ORIGIN}#search`)).ok).toBe(true)
    expect(kept.has(ORIGIN, 'root-1')).toBe(false)
  })

  it('lets the browser forget the versions kept, for a site and for all', async () => {
    const made = createRig({ site: { integrations: [searchDeclaration()] } })
    rigs.push(made)
    const kept = createUpdateKept({ userData: undefined, log: () => {} })
    const { sleep, end, relaunch, publisher } = updatesRig(made)
    const service = createIntegrationInstall({ ...made.deps, publisher, endHost: async () => {}, refuseStarts: () => {}, allowStarts: () => {}, forgetKept: async () => {}, forgetFiles: async () => {}, forgetWallet: () => 'forgotten' as const, updateExtras: { hosts: { sleep, end }, relaunch, publisher, kept, paused: () => false } })
    kept.keep(ORIGIN, 'root-1')
    service.updates?.forgetKept(ORIGIN)
    expect(kept.has(ORIGIN, 'root-1')).toBe(false)
    kept.keep(ORIGIN, 'root-2')
    service.updates?.forgetAllKept()
    expect(kept.has(ORIGIN, 'root-2')).toBe(false)
  })
})
