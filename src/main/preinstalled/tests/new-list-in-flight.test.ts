// "Start with a new list" while a pass that adds a listed resolver is under way: the pass ends after the record was set aside, and what it writes is nothing, so the next start finds a new
// list and no record that says the packet was added, and the namespace stays closed until the packet is added again.
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { InstallRunner, InstallRunResult } from '../../integrations/install-runner.js'
import { createIntegrationsService } from '../../integrations/integrations-service.js'
import { createRig, standardDeclaration, tradeFile } from '../../integrations/tests/install-rig.js'
import type { Rig } from '../../integrations/tests/install-rig.js'
import { resolverDeclaration } from '../../integrations/tests/support.js'
import { setAsideList } from '../../integrations/set-aside-list.js'
import { resolverPacketsOf } from '../pending.js'
import { registryOf } from '../pending-seed.js'
import { PREINSTALLED_FILE, createPreinstallRecord } from '../record.js'
import { createPreinstaller } from '../run.js'
import { listedFrom } from './site-fixture.js'

const ORIGIN = 'https://app.example.com'
const installed: InstallRunResult = { outcome: 'installed', ids: [`${ORIGIN}#names`], bundleHash: undefined }
const AT = Date.UTC(2026, 11, 5, 8, 0, 0)
const rigs: Rig[] = []
const dirs: string[] = []
afterEach(() => {
  for (const made of rigs.splice(0)) made.dispose()
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

/** A profile whose list another version wrote, so it cannot be used. */
function blockedProfile (): string {
  const userData = mkdtempSync(join(tmpdir(), 'orivon-in-flight-'))
  dirs.push(userData)
  mkdirSync(join(userData, 'integrations'), { recursive: true })
  writeFileSync(join(userData, 'integrations', 'installed.json'), '{"version":2,"entries":[]}')
  return userData
}

describe('a pass that is under way when the list is set aside', () => {
  it('writes nothing afterwards, so the next start has no record that says the packet was added and its namespace stays closed', async () => {
    const made = createRig({ site: { integrations: [resolverDeclaration('names', ['.eth']), standardDeclaration()], files: { 'trade.json': tradeFile() } } })
    rigs.push(made)
    const listed = await listedFrom(made, ['names', 'trade'])
    const userData = blockedProfile()
    let reached: () => void = () => {}
    const underWay = new Promise<void>((resolve) => { reached = resolve })
    let release: () => void = () => {}
    const held = new Promise<void>((resolve) => { release = resolve })
    const runner: InstallRunner = { install: async () => { reached(); await held; return installed } }
    const record = createPreinstallRecord({ userData, log: () => {} })
    const pass = createPreinstaller({ sites: [listed], record, privateSession: false, runnerFor: () => runner, log: () => {} }).run()
    await underWay
    expect(createPreinstallRecord({ userData, log: () => {} }).outcomeOf(ORIGIN), 'the try is written down as started').toBe('started')
    expect(setAsideList(userData, 'installed.json', AT)).toMatchObject({ ok: true })
    release()
    await pass
    expect(existsSync(join(userData, 'integrations', PREINSTALLED_FILE)), 'the pass did not write the record back').toBe(false)
    expect(createPreinstallRecord({ userData, log: () => {} }).added(ORIGIN)).toBe(false)

    const restarted = createIntegrationsService({ userData, privateSession: false, log: () => {} })
    expect(restarted.blockedFiles(), 'the new list can be read').toEqual([])
    const packets = resolverPacketsOf([listed], userData, false, registryOf(restarted))
    expect(await packets.closed()).toEqual(['.eth'])
    expect((await packets.pending()).map(({ namespace, state }) => [namespace, state])).toEqual([['.eth', 'installing']])
    expect(await packets.canTryAgain(ORIGIN)).toBe(true)
  })

  it('is told nothing was written: a record opened before the list was set aside refuses every write, and one opened after takes them', () => {
    const userData = blockedProfile()
    const before = createPreinstallRecord({ userData, log: () => {} })
    expect(before.start(ORIGIN)).toBe(true)
    expect(setAsideList(userData, 'installed.json', AT)).toMatchObject({ ok: true })
    expect(before.finish(ORIGIN, 'installed', true)).toBe(false)
    expect(before.start('https://other.example')).toBe(false)
    expect(existsSync(join(userData, 'integrations', PREINSTALLED_FILE))).toBe(false)
    const after = createPreinstallRecord({ userData, log: () => {} })
    expect(after.start(ORIGIN)).toBe(true)
    expect(after.finish(ORIGIN, 'installed', true)).toBe(true)
    expect(createPreinstallRecord({ userData, log: () => {} }).added(ORIGIN)).toBe(true)
  })
})
