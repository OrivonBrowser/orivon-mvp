// A profile's copy of a site the build carries, moved to the files a newer build holds: over the real install runner, registry, grant store and bundle store, with no network.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { Integration } from '../../../contracts/index.js'
import { setState } from '../../../integrations/registry-edit.js'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import type { NewProblem } from '../../diagnostics/problem-notes.js'
import { createTurns } from '../../integrations/turns.js'
import { ORIGIN, createRig, searchDeclaration, standardDeclaration, tradeFile } from '../../integrations/tests/install-rig.js'
import type { Rig } from '../../integrations/tests/install-rig.js'
import type { MoveExtras } from '../carried-move.js'
import type { ListedSite } from '../listed.js'
import { startPreinstalls } from '../start.js'
import { listedFrom } from './site-fixture.js'

const rigs: Rig[] = []
const noted: NewProblem[] = []
afterEach(() => {
  for (const made of rigs.splice(0)) made.dispose()
  noted.length = 0
  setProblemNoter(() => undefined)
})
const rig = (...args: Parameters<typeof createRig>): Rig => { const made = createRig(...args); rigs.push(made); return made }

const trade = { integrations: [standardDeclaration()], files: { 'trade.json': tradeFile() } }
const principal = integrationPrincipal(ORIGIN, 'trade') ?? ''

/** What a build lists of `site`, as a packet of its own store is listed. */
async function build (ids: readonly string[], site: NonNullable<Parameters<typeof createRig>[0]>['site']): Promise<ListedSite> {
  return { ...await listedFrom(rig(site === undefined ? {} : { site }), ids), declarations: site?.integrations ?? [], fromBuild: true as const }
}

const extras = (more: Partial<MoveExtras> = {}): MoveExtras => ({ hosts: { sleep: async () => {}, end: async () => {} }, relaunch: async () => {}, ...more })

async function firstStart (made: Rig, listed: ListedSite): Promise<void> {
  const results = await startPreinstalls({ install: made.deps, turns: createTurns(), userData: made.userData, privateSession: false, sites: [listed], testHosts: 'not-for-carried', packageOrigins: new Set([ORIGIN]) })
  expect(results).toEqual([{ origin: ORIGIN, outcome: 'installed' }])
}

/** A start of a build that lists `listed`, with every route of the network gone; true when the pinned files moved. */
async function laterStart (made: Rig, listed: ListedSite, moves: MoveExtras = extras(), privateSession = false): Promise<boolean> {
  setProblemNoter((problem) => { noted.push(problem) })
  for (const url of Object.keys(made.routes)) delete made.routes[url]
  const before = await made.bundles.pinnedHash(ORIGIN)
  await startPreinstalls({ install: made.deps, turns: createTurns(), userData: made.userData, privateSession, sites: [listed], testHosts: 'not-for-carried', packageOrigins: new Set([ORIGIN]), moves })
  return await made.bundles.pinnedHash(ORIGIN) !== before
}

const versionHeld = (made: Rig): string | undefined => made.integrations.grants.get(principal)?.version

describe('a copy an earlier build added', () => {
  const newer = async (): Promise<ListedSite> => await build(['trade'], { ...trade, version: '1.1.0' })

  it('moves to the build\'s files with no network, keeping its row and its record, and asks the person nothing', async () => {
    const made = rig()
    await firstStart(made, await build(['trade'], trade))
    const ids = made.integrations.entries().filter((row) => !row.builtIn).map((row) => row.id)
    const grants = made.integrations.grants.get(principal)?.grants
    const listed = await newer()
    expect(await laterStart(made, listed)).toBe(true)
    expect(await made.bundles.pinnedHash(ORIGIN)).toBe(listed.site.bundleHash)
    expect(made.integrations.grants.get(principal)?.bundleHash).toBe(listed.site.bundleHash)
    expect(versionHeld(made)).toBe('1.1.0')
    expect(made.integrations.entries().filter((row) => !row.builtIn).map((row) => row.id)).toEqual(ids)
    expect(made.integrations.grants.get(principal)?.grants).toEqual(grants)
    expect(made.asked).toEqual([])
    expect(noted).toEqual([])
  })

  it('stays switched off when the person switched it off', async () => {
    const made = rig()
    await firstStart(made, await build(['trade'], trade))
    const row = made.integrations.entries().find((entry) => !entry.builtIn)!
    made.integrations.change((entries) => setState(entries, { id: row.id, key: row.key }, 'off', { enforced: true }))
    expect(await laterStart(made, await newer())).toBe(true)
    expect(made.integrations.entries().find((entry) => !entry.builtIn)?.state).toBe('off')
  })

  it('stays removed when the person removed it', async () => {
    const made = rig()
    await firstStart(made, await build(['trade'], trade))
    made.integrations.change((entries) => ({ ok: true, entries: entries.filter((entry) => entry.builtIn) }))
    for (const grant of made.integrations.grants.list()) made.integrations.grants.delete(grant.principal)
    expect(await laterStart(made, await newer())).toBe(false)
    expect(made.integrations.entries().filter((entry) => !entry.builtIn)).toEqual([])
    expect(noted).toEqual([])
  })

  it('is moved once for each build, so a later version from its own site is not taken back', async () => {
    const made = rig()
    await firstStart(made, await build(['trade'], trade))
    const listed = await newer()
    await laterStart(made, listed)
    const read = vi.fn(listed.read)
    const grant = made.integrations.grants.get(principal)!
    made.integrations.grants.put({ ...grant, bundleHash: 'from the site since' })
    expect(await laterStart(made, { ...listed, read })).toBe(false)
    expect(read).not.toHaveBeenCalled()
  })

  it('does not take back a version newer than the build\'s', async () => {
    const made = rig()
    await firstStart(made, await build(['trade'], { ...trade, version: '2.0.0' }))
    const held = await made.bundles.pinnedHash(ORIGIN)
    expect(await laterStart(made, await newer())).toBe(false)
    expect(await made.bundles.pinnedHash(ORIGIN)).toBe(held)
    expect(versionHeld(made)).toBe('2.0.0')
  })

  it('keeps working as it was when its publisher is not the build\'s, and is not stopped', async () => {
    const made = rig()
    await firstStart(made, await build(['trade'], trade))
    const held = await made.bundles.pinnedHash(ORIGIN)
    const grant = made.integrations.grants.get(principal)!
    made.integrations.grants.put({ ...grant, publisher: { kind: 'dnslink', key: 'another' } })
    expect(await laterStart(made, await newer())).toBe(false)
    expect(await made.bundles.pinnedHash(ORIGIN)).toBe(held)
    expect(made.integrations.grants.stopped().has(principal)).toBe(false)
    expect(noted.map((problem) => problem.code)).toEqual(['carried-copy-kept'])
  })

  it('keeps the earlier copy when the new files cannot be read, and tries again at the next start', async () => {
    const made = rig()
    await firstStart(made, await build(['trade'], trade))
    const held = await made.bundles.pinnedHash(ORIGIN)
    const listed = await newer()
    expect(await laterStart(made, { ...listed, read: async () => { throw new Error('damaged') } })).toBe(false)
    expect(await made.bundles.pinnedHash(ORIGIN)).toBe(held)
    expect(await laterStart(made, listed)).toBe(true)
  })

  it('leaves a private session alone', async () => {
    const made = rig()
    await firstStart(made, await build(['trade'], trade))
    const held = await made.bundles.pinnedHash(ORIGIN)
    expect(await laterStart(made, await newer(), extras(), true)).toBe(false)
    expect(await made.bundles.pinnedHash(ORIGIN)).toBe(held)
  })

  it('moves a declaration that changed, answering the update question as drawn', async () => {
    const made = rig()
    await firstStart(made, await build(['search'], { integrations: [searchDeclaration()] }))
    const changed: Integration = searchDeclaration({ url: 'https://other.example/?q=%s' })
    await laterStart(made, await build(['search'], { integrations: [changed], version: '1.1.0' }))
    expect(noted.map((problem) => problem.detail)).toEqual([])
    expect(made.integrations.entries().find((entry) => !entry.builtIn)?.declaration).toMatchObject({ url: 'https://other.example/?q=%s' })
  })
})

describe('a copy that provides the Crypto a coin uses', () => {
  const coin: Integration = { type: 'crypto', id: 'coin', name: 'Coin', codes: ['ETH_0_1'], entry: 'crypto.html' } as Integration
  const site = (words: string, version: string) => ({ integrations: [coin], files: { 'crypto.html': `<!doctype html><title>${words}</title>` }, version })

  async function activeCoin (): Promise<{ made: Rig, held: string | undefined, listed: ListedSite }> {
    const made = rig()
    await firstStart(made, await build(['coin'], site('one', '1.0.0')))
    const row = made.integrations.entries().find((entry) => !entry.builtIn)!
    expect(made.integrations.change((entries) => setState(entries, { id: row.id, key: row.key }, 'on', { enforced: true })).ok).toBe(true)
    return { made, held: await made.bundles.pinnedHash(ORIGIN), listed: await build(['coin'], site('two', '1.1.0')) }
  }

  it('is put back when a connected site\'s address would change under the new one', async () => {
    const { made, held, listed } = await activeCoin()
    // The addresses are read of the copy in place, and compared once the new one is.
    const pinned: Array<string | undefined> = []
    const addressesKept = vi.fn(async () => {
      pinned.push(await made.bundles.pinnedHash(ORIGIN))
      return async () => {
        pinned.push(await made.bundles.pinnedHash(ORIGIN))
        return { site: 'dapp.example', kind: 'moved' as const }
      }
    })
    await laterStart(made, listed, extras({ addressesKept }))
    expect(addressesKept).toHaveBeenCalledWith(expect.objectContaining({ type: 'crypto', key: 'ETH_0_1' }))
    expect(pinned).toEqual([held, listed.site.bundleHash])
    expect(await made.bundles.pinnedHash(ORIGIN)).toBe(held)
    expect(noted.map((problem) => problem.detail)).toEqual([expect.stringContaining('dapp.example')])
  })

  it('stays moved when every connected site keeps its address', async () => {
    const { made, listed } = await activeCoin()
    expect(await laterStart(made, listed, extras({ addressesKept: async () => async () => undefined }))).toBe(true)
    expect(await made.bundles.pinnedHash(ORIGIN)).toBe(listed.site.bundleHash)
  })

})
