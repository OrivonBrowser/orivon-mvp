import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { add } from '../../../integrations/registry-edit.js'
import { keysOf } from '../../../integrations/registry-model.js'
import { createIntegrationInstall } from '../integration-install.js'
import { createIntegrationsService } from '../integrations-service.js'
import { migrateScoreProvider } from '../migrate-score-provider.js'
import { builtinEnv, seedBuiltins } from '../seed-builtins.js'
import { createReleasesOwed } from '../releases-owed.js'
import { ORIGIN, createRig, scoreDeclaration, searchDeclaration, sha256 } from './install-rig.js'
import type { Rig } from './install-rig.js'
import { ALICE, BOB, ens, updatesRig } from './updates-rig.js'
import { installed as installedRow, profile } from './support.js'

// Every writer of the three files of the registry, over a profile whose file a newer version wrote: it asks nothing, pins nothing, stops nothing,
// and leaves each file byte for byte as it was.

const NEWER_ROWS = JSON.stringify({ version: 2, entries: [{ id: 'https://newer.example#thing', origin: 'https://newer.example', future: true }] })
const NEWER_CHOICES = JSON.stringify({ version: 2, entries: [] })
const NEWER_GRANTS = JSON.stringify({ version: 2, grants: [{ principal: 'integration:https://newer.example#thing', future: true }] })

const rigs: Rig[] = []
afterEach(() => { for (const made of rigs.splice(0)) made.dispose() })
const track = (made: Rig): Rig => { rigs.push(made); return made }

const dirOf = (userData: string): string => join(userData, 'integrations')
const snapshotOf = (userData: string): Record<string, string> =>
  Object.fromEntries(readdirSync(dirOf(userData)).filter((name) => !name.endsWith('.corrupt')).sort().map((name) => [name, readFileSync(join(dirOf(userData), name), 'utf8')]))

/** The site's integrations, and the same site with a search engine that now asks to run in the background: an update that is asked. */
const SERVED = [scoreDeclaration(), searchDeclaration()]
const SERVED_NEXT = [scoreDeclaration(), searchDeclaration({ background: true })]

/** A profile with the score provider and the search engine installed from the site, and nothing blocked yet. */
async function installedProfile (): Promise<string> {
  const first = track(createRig({ site: { integrations: SERVED } }))
  const publishing = updatesRig(first)
  publishing.publishes(ens(ALICE))
  expect((await publishing.runner.install({ hintedUrl: ORIGIN })).outcome).toBe('installed')
  return first.userData
}

/** The same profile, with `name` replaced by what a newer version writes; the site now offers the update. */
function blockedOver (userData: string, name: string, text: string): Rig {
  writeFileSync(join(dirOf(userData), name), text)
  return track(createRig({ userData, site: { integrations: SERVED_NEXT, version: '2.0.0' } }))
}

describe('an update while a file of the registry cannot be used', () => {
  it.each([
    ['installed.json', NEWER_ROWS],
    ['grants.json', NEWER_GRANTS],
    ['builtins.json', NEWER_CHOICES]
  ])('offers nothing, stops no host and writes nothing when %s is a newer version\'s', async (name, text) => {
    const userData = await installedProfile()
    const made = blockedOver(userData, name, text)
    const rig = updatesRig(made)
    rig.publishes(ens(ALICE))
    const before = snapshotOf(userData)
    const outcome = await rig.updates.check(ORIGIN)
    expect(outcome).toEqual({ outcome: 'none' })
    expect(made.asked).toEqual([])
    expect(rig.sleep).not.toHaveBeenCalled()
    expect(rig.end).not.toHaveBeenCalled()
    expect(snapshotOf(userData)).toEqual(before)
  })

  it('is made, as the control, when no file is blocked: the same site offers the same update', async () => {
    const userData = await installedProfile()
    const made = track(createRig({ userData, site: { integrations: SERVED_NEXT, version: '2.0.0' } }))
    const rig = updatesRig(made)
    rig.publishes(ens(ALICE))
    expect(await rig.updates.check(ORIGIN)).toMatchObject({ outcome: 'updated' })
    expect(made.asked).toHaveLength(1)
  })

  it('asks nothing of an install that would update first, and leaves the files as they are', async () => {
    const userData = await installedProfile()
    const made = blockedOver(userData, 'grants.json', NEWER_GRANTS)
    const rig = updatesRig(made)
    rig.publishes(ens(ALICE))
    const before = snapshotOf(userData)
    const outcome = await rig.updates.beforeInstall(ORIGIN)
    expect(outcome).toBe('none')
    expect(made.asked).toEqual([])
    expect(snapshotOf(userData)).toEqual(before)
  })
})

describe('a change of who publishes a site while a file of the registry cannot be used', () => {
  it.each([
    ['installed.json', NEWER_ROWS],
    ['grants.json', NEWER_GRANTS]
  ])('stops nothing and accepts nothing when %s is a newer version\'s', async (name, text) => {
    const first = track(createRig({ site: { integrations: [scoreDeclaration()] } }))
    const publishing = updatesRig(first)
    publishing.publishes(ens(ALICE))
    expect((await publishing.runner.install({ hintedUrl: ORIGIN })).outcome).toBe('installed')
    const userData = first.userData
    writeFileSync(join(dirOf(userData), name), text)
    const made = track(createRig({ userData, site: { integrations: [scoreDeclaration()] } }))
    const rig = updatesRig(made)
    rig.publishes(ens(BOB))
    const before = snapshotOf(userData)
    const checked = await rig.updates.check(ORIGIN)
    expect(checked).toEqual({ outcome: 'none' })
    expect(await rig.updates.review(`${ORIGIN}#score`)).toEqual({ outcome: 'unknown' })
    expect(rig.sleep).not.toHaveBeenCalled()
    expect(made.integrations.grants.list().filter((grant) => grant.stopped !== undefined)).toEqual([])
    expect(snapshotOf(userData)).toEqual(before)
  })
})

describe('the release of what a site left, while builtins.json cannot be used', () => {
  const wasm = new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00])
  const library = { type: 'library', id: 'adder', name: 'Shared adder', library: 'lib.add@1.0.0', module: 'lib/add.wasm', hash: sha256(wasm) } as unknown as Integration

  async function leftWithLibrary (): Promise<{ made: Rig, service: ReturnType<typeof createIntegrationInstall>, owed: ReturnType<typeof createReleasesOwed>, calls: string[], before: Record<string, string> }> {
    const first = track(createRig({ site: { integrations: [library], files: { 'lib/add.wasm': wasm } } }))
    expect(first.integrations.change((rows) => add(rows, installedRow(library, keysOf(library)[0] ?? '', ORIGIN))).ok).toBe(true)
    writeFileSync(join(dirOf(first.userData), 'builtins.json'), NEWER_CHOICES)
    const made = track(createRig({ userData: first.userData, site: { integrations: [library], files: { 'lib/add.wasm': wasm } } }))
    const owed = createReleasesOwed({ userData: undefined })
    const calls: string[] = []
    const use = { ...made.use, forgetPrincipal: (principal: string) => { calls.push(`forget ${principal}`); made.use.forgetPrincipal(principal) } }
    const bundles = { ...made.bundles, release: async (origin: string) => { calls.push(`release ${origin}`); await made.bundles.release(origin) } }
    const service = createIntegrationInstall({ ...made.deps, use, bundles, owed, endHost: async () => {}, refuseStarts: () => {}, allowStarts: () => {}, forgetKept: async () => {}, forgetFiles: async () => {}, forgetWallet: () => 'forgotten' as const })
    return { made, service, owed, calls, before: snapshotOf(first.userData) }
  }

  it('releases no files and forgets no grant, and answers that it is stuck for a start that can write', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { made, service, owed, calls, before } = await leftWithLibrary()
    expect(made.integrations.blockedFiles()).toEqual(['builtins.json'])
    expect(await service.releaseIfLast(ORIGIN)).toBe('stuck')
    expect(calls).toEqual([])
    expect(made.integrations.entries().filter((entry) => entry.type === 'library').map((entry) => entry.id)).toEqual([`${ORIGIN}#adder`])
    expect(owed.list()).toEqual([ORIGIN])
    expect(snapshotOf(made.userData)).toEqual(before)
  })

  it('does the same at every start, and answers at once for a site that holds nothing', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { made, service, owed, calls } = await leftWithLibrary()
    owed.add(ORIGIN)
    expect(await service.releaseLeftovers()).toEqual([])
    expect(await service.releaseLeftovers()).toEqual([])
    expect(calls).toEqual([])
    expect(owed.list()).toEqual([ORIGIN])
    expect(await service.releaseIfLast('https://nothing.example')).toBe('stays')
    expect(made.integrations.entries().filter((entry) => entry.type === 'library')).toHaveLength(1)
  })
})

describe('the Web3 Score provider the settings file held, while a file of the registry cannot be used', () => {
  const settingsHolding = (value: unknown) => {
    let held = value
    let dropped = false
    return { retiredValue: () => held, dropRetired: () => { held = undefined; dropped = true }, dropped: () => dropped }
  }
  const startOver = (files: Readonly<Record<string, string>>) => {
    const userData = profile()
    mkdirSync(dirOf(userData), { recursive: true })
    for (const [name, text] of Object.entries(files)) writeFileSync(join(dirOf(userData), name), text)
    const service = createIntegrationsService({ userData, privateSession: false, log: () => {} })
    seedBuiltins(service, builtinEnv())
    return { userData, service }
  }

  it.each([
    ['installed.json', NEWER_ROWS],
    ['builtins.json', NEWER_CHOICES]
  ])('keeps the key and changes no row when %s is a newer version\'s', (name, text) => {
    for (const value of ['', 'https://scores.example/score']) {
      const { userData, service } = startOver({ [name]: text })
      const settings = settingsHolding(value)
      const before = service.entries()
      const result = migrateScoreProvider({ service, settings, listed: { holds: () => false, declarations: [] }, isDevEthName: () => false, now: () => 5, log: () => {} })
      expect(result.outcome).toBe('refused')
      expect(settings.dropped()).toBe(false)
      expect(service.entries().map((row) => [row.id, row.state])).toEqual(before.map((row) => [row.id, row.state]))
      expect(readFileSync(join(dirOf(userData), name), 'utf8')).toBe(text)
    }
  })
})
