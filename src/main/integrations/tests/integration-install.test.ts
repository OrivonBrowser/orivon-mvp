import { afterEach, describe, expect, it } from 'vitest'
import { createIntegrationInstall } from '../integration-install.js'
import { createTurns } from '../turns.js'
import { createUpdateKept } from '../update-kept.js'
import { ORIGIN, createRig, searchDeclaration } from './install-rig.js'
import type { Rig } from './install-rig.js'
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
