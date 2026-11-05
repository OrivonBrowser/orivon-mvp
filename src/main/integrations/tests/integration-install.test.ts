import { afterEach, describe, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { add } from '../../../integrations/registry-edit.js'
import { keysOf } from '../../../integrations/registry-model.js'
import { createIntegrationInstall } from '../integration-install.js'
import { createTurns } from '../turns.js'
import { createUpdateKept } from '../update-kept.js'
import { ORIGIN, createRig, scoreDeclaration, searchDeclaration, sha256 } from './install-rig.js'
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
    await Promise.resolve()
    expect(events).toEqual(['first begins'])
    release()
    await Promise.all([first, second])
    expect(events).toEqual(['first begins', 'first ends', 'second begins'])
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
    const service = createIntegrationInstall({ ...made.deps, endHost: async () => {}, refuseStarts: () => {}, allowStarts: () => {}, forgetKept: async () => {} })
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

  describe('a release of what a site keeps', () => {
    const wasm = new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00])
    const library = { type: 'library', id: 'adder', name: 'Shared adder', library: 'lib.add@1.0.0', module: 'lib/add.wasm', hash: sha256(wasm) } as unknown as Integration
    const libraryRows = (made: Rig): string[] => made.integrations.entries().filter((entry) => entry.type === 'library').map((entry) => entry.id)
    const addLibrary = (made: Rig, origin = ORIGIN): void => { expect(made.integrations.change((rows) => add(rows, installedRow(library, keysOf(library)[0] ?? '', origin))).ok).toBe(true) }
    const lateIn = async <T>(run: Promise<T>): Promise<T | 'waited'> => await Promise.race([run, new Promise<'waited'>((resolve) => { setTimeout(() => { resolve('waited') }, 200) })])

    /** A service over a site with two integrations, and a removal of one that holds the turn at the end of its host until `open` is called. */
    async function removing () {
      const made = createRig({ site: { integrations: [searchDeclaration(), scoreDeclaration()] } })
      rigs.push(made)
      let open: () => void = () => {}
      const gate = new Promise<void>((resolve) => { open = resolve })
      const service = createIntegrationInstall({ ...made.deps, endHost: async () => { await gate }, refuseStarts: () => {}, allowStarts: () => {}, forgetKept: async () => {} })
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

    it('waits its turn when the site holds something here, so it never runs between the steps of a removal', async () => {
      const { service, open, removal } = await removing()
      expect(await lateIn(service.releaseIfLast(ORIGIN))).toBe('waited')
      open()
      await removal
    })

    it('releases the sites a Delete left with nothing but a library, and none that still has another row', async () => {
      const made = createRig()
      rigs.push(made)
      const service = createIntegrationInstall({ ...made.deps, endHost: async () => {}, refuseStarts: () => {}, allowStarts: () => {}, forgetKept: async () => {} })
      addLibrary(made, ORIGIN)
      addLibrary(made, 'https://kept.example')
      expect(made.integrations.change((rows) => add(rows, installedRow(searchDeclaration(), 'search', 'https://kept.example'))).ok).toBe(true)
      expect(await service.releaseLeftovers()).toEqual([ORIGIN])
      expect(made.integrations.entries().filter((entry) => !entry.builtIn).map((entry) => entry.id)).toEqual(['https://kept.example#adder', 'https://kept.example#search'])
    })
  })

  it('forgets the version of a site the person kept when its last integration is removed', async () => {
    const made = createRig({ site: { integrations: [searchDeclaration()] } })
    rigs.push(made)
    const kept = createUpdateKept({ userData: undefined, log: () => {} })
    const { sleep, end, relaunch, publisher } = updatesRig(made)
    const service = createIntegrationInstall({ ...made.deps, publisher, endHost: async () => {}, refuseStarts: () => {}, allowStarts: () => {}, forgetKept: async () => {}, updateExtras: { hosts: { sleep, end }, relaunch, publisher, kept, paused: () => false } })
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
    const service = createIntegrationInstall({ ...made.deps, publisher, endHost: async () => {}, refuseStarts: () => {}, allowStarts: () => {}, forgetKept: async () => {}, updateExtras: { hosts: { sleep, end }, relaunch, publisher, kept, paused: () => false } })
    kept.keep(ORIGIN, 'root-1')
    service.updates?.forgetKept(ORIGIN)
    expect(kept.has(ORIGIN, 'root-1')).toBe(false)
    kept.keep(ORIGIN, 'root-2')
    service.updates?.forgetAllKept()
    expect(kept.has(ORIGIN, 'root-2')).toBe(false)
  })
})
