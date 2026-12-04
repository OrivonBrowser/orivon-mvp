// The name a site holds for its package, over a whole install: it is kept with the rows, refused to a second site, passed to the site that holds it, put back
// when nothing is added, moved by an update, and free again once the package is removed.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { holderOfName, liveOriginsOf } from '../package-names.js'
import { removeIntegration } from '../remove-integration.js'
import { ORIGIN, createRig, scoreDeclaration, searchDeclaration } from './install-rig.js'
import type { Rig } from './install-rig.js'
import { installed as installedRow, nodeDeclaration } from './support.js'
import { updatesRig } from './updates-rig.js'

const OTHER = 'https://holder.example'
const NAME = 'com.example.prices'
const rigs: Rig[] = []
const rig = (...args: Parameters<typeof createRig>): Rig => { const made = createRig(...args); rigs.push(made); return made }
afterEach(() => { for (const made of rigs.splice(0)) made.dispose() })

/** A site named `NAME` that offers a score provider, described by a `package` block. */
const prices = (over: Record<string, unknown> = {}): Parameters<typeof createRig>[0] =>
  ({ site: { integrations: [scoreDeclaration()], manifest: { id: NAME, name: 'Prices', package: { summary: 'Coin prices' }, ...over } } })

/** Another site that holds the name already: it has a record and a row. */
function heldBy (made: Rig, name = NAME, origin = OTHER): void {
  expect(made.integrations.install(installedRow(nodeDeclaration('feed', ['BTC_PRICE_0_1']), 'BTC_PRICE_0_1', origin)).ok).toBe(true)
  expect(made.packageNames.keep({ origin, name, title: 'Holder' }, () => true)).toBeDefined()
}

const rowsOf = (made: Rig): string[] => made.integrations.entries().filter((entry) => !entry.builtIn).map((entry) => entry.id)

describe('the name a site takes at install', () => {
  it('is kept with the rows: the name, the title the manifest gave and the package block', async () => {
    const made = rig(prices())
    expect(await made.runner.install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'installed' })
    expect(made.packageNames.of(ORIGIN)).toEqual({ origin: ORIGIN, name: NAME, title: 'Prices', info: { summary: 'Coin prices' } })
  })

  it('is kept in the profile, so a start finds the site holding it', async () => {
    const made = rig(prices())
    await made.runner.install({ hintedUrl: ORIGIN })
    const again = createRig({ userData: made.userData })
    expect(again.packageNames.of(ORIGIN)?.name).toBe(NAME)
  })

  it('is refused to a second site while the first holds it, in words that name the first, and nothing is written', async () => {
    const made = rig(prices())
    heldBy(made)
    const before = rowsOf(made)
    const result = await made.runner.install({ hintedUrl: ORIGIN })
    expect(result).toMatchObject({ outcome: 'refused', refusals: [{ code: 'package-name-held' }] })
    if (result.outcome === 'refused') expect(result.refusals[0]?.words).toContain(OTHER)
    expect(rowsOf(made)).toEqual(before)
    expect(made.packageNames.of(ORIGIN)).toBeUndefined()
    expect(made.packageNames.of(OTHER)?.name).toBe(NAME)
    expect(made.asked).toHaveLength(0)
  })

  it('goes to a second site once the first holds nothing: removing the package frees the name', async () => {
    const made = rig(prices())
    heldBy(made)
    expect(made.integrations.change((rows) => ({ ok: true, entries: rows.filter((row) => row.origin !== OTHER) })).ok).toBe(true)
    expect(await made.runner.install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'installed' })
    expect(made.packageNames.list().map((record) => record.origin)).toEqual([ORIGIN])
  })

  it('is passed to the site that holds it, which adds a second integration to its package', async () => {
    const made = rig({ site: { integrations: [scoreDeclaration()], manifest: { id: NAME, name: 'Prices' } } })
    await made.runner.install({ hintedUrl: ORIGIN })
    made.serve({ integrations: [scoreDeclaration(), searchDeclaration()], manifest: { id: NAME, name: 'Prices', package: { summary: 'Now with search' } } })
    expect(await made.runner.install({ hintedUrl: ORIGIN, ids: ['search'] })).toMatchObject({ outcome: 'installed' })
    expect(made.packageNames.of(ORIGIN)).toMatchObject({ name: NAME, info: { summary: 'Now with search' } })
  })

  it('leaves the list as it was when the person says no', async () => {
    const made = rig(prices())
    made.script.press = 0
    expect(await made.runner.install({ hintedUrl: ORIGIN })).toEqual({ outcome: 'cancelled' })
    expect(made.packageNames.list()).toEqual([])
  })

  it('leaves the name the site held when a later install of it is refused, as an add of what it holds already is', async () => {
    const made = rig(prices())
    await made.runner.install({ hintedUrl: ORIGIN })
    made.serve({ manifest: { id: NAME, name: 'Renamed' } })
    expect(await made.runner.install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'refused' })
    expect(made.packageNames.of(ORIGIN)?.title).toBe('Prices')
  })

  it('is refused for every integration while the file of names cannot be used, and writes nothing', async () => {
    const userData = rig().userData
    mkdirSync(join(userData, 'integrations'), { recursive: true })
    writeFileSync(join(userData, 'integrations', 'package-names.json'), JSON.stringify({ version: 1, packages: [{ origin: 'nonsense' }] }))
    const made = rig({ ...prices(), userData })
    const result = await made.runner.install({ hintedUrl: ORIGIN })
    expect(result).toMatchObject({ outcome: 'refused', refusals: [{ code: 'package-names-unreadable' }] })
    expect(rowsOf(made)).toEqual([])
  })

  it('is not kept in a private window, which adds no integration at all', async () => {
    const made = rig({ ...prices(), privateSession: true })
    expect(await made.runner.install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'refused', refusals: [{ code: 'private-window' }] })
    expect(made.packageNames.list()).toEqual([])
  })

  it('stays while any integration of the package is left and is free once the last is removed', async () => {
    const made = rig({ site: { integrations: [scoreDeclaration(), searchDeclaration()], manifest: { id: NAME, name: 'Prices' } } })
    await made.runner.install({ hintedUrl: ORIGIN })
    const deps = { integrations: made.integrations, bundles: made.bundles, registry: made.registry, use: made.use, broker: made.broker, endHost: async () => {}, forgetKept: async () => {}, forgetFiles: async () => {}, forgetWallet: () => 'forgotten' as const, refuseStarts: () => {}, allowStarts: () => {} }
    const holder = (): string | undefined => holderOfName(made.packageNames, liveOriginsOf(made.integrations), NAME)
    await removeIntegration(deps, `${ORIGIN}#search`)
    expect(holder()).toBe(ORIGIN)
    await removeIntegration(deps, `${ORIGIN}#score`)
    expect(holder()).toBeUndefined()
  })
})

describe('the name a site takes at an update', () => {
  const both = (over: Record<string, unknown> = {}): Parameters<typeof createRig>[0] => ({ site: { integrations: [scoreDeclaration(), searchDeclaration()], manifest: { id: NAME, name: 'Prices', package: { summary: 'Coin prices' }, ...over } } })

  it('moves with the rows: the new title and block replace the old', async () => {
    const made = rig(both())
    const up = updatesRig(made)
    await up.runner.install({ hintedUrl: ORIGIN })
    made.serve({ integrations: [scoreDeclaration(), searchDeclaration({ background: true })], manifest: { id: NAME, name: 'Prices 2', package: { summary: 'Better prices' } } })
    expect(await up.updates.check(ORIGIN)).toMatchObject({ outcome: 'updated' })
    expect(made.packageNames.of(ORIGIN)).toMatchObject({ name: NAME, title: 'Prices 2', info: { summary: 'Better prices' } })
  })

  it('is not offered when the new version takes a name another site holds', async () => {
    const made = rig(both())
    const up = updatesRig(made)
    await up.runner.install({ hintedUrl: ORIGIN })
    heldBy(made, 'com.example.other')
    made.serve({ integrations: [scoreDeclaration(), searchDeclaration({ background: true })], manifest: { id: 'com.example.other', name: 'Prices' } })
    made.asked.length = 0
    expect(await up.updates.check(ORIGIN)).toEqual({ outcome: 'none' })
    expect(made.asked).toHaveLength(0)
    expect(made.packageNames.of(ORIGIN)?.name).toBe(NAME)
  })
})
