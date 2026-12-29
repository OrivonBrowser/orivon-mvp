import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { Integration } from '../../../contracts/index.js'
import { add, addWidget } from '../../../integrations/registry-edit.js'
import { keysOf } from '../../../integrations/registry-model.js'
import { appRootDirectoryName } from '../../../loader/index.js'
import { oweBeforePin, releaseIfLast, removeIntegration } from '../remove-integration.js'
import type { RemoveDeps } from '../remove-integration.js'
import { chooseHandler } from '../link-scheme-rows.js'
import { createReleasesOwed } from '../releases-owed.js'
import { createUpdateKept } from '../update-kept.js'
import { ORIGIN, TRADE, createRig, scoreDeclaration, searchDeclaration, sha256, standardDeclaration, tradeFile } from './install-rig.js'
import type { Rig } from './install-rig.js'
import { builtIn, installed as installedRow } from './support.js'

const rigs: Rig[] = []
const rig = (...args: Parameters<typeof createRig>): Rig => { const made = createRig(...args); rigs.push(made); return made }
afterEach(() => { for (const made of rigs.splice(0)) made.dispose() })

const SEARCH = `${ORIGIN}#search`
const TRADE_ID = `${ORIGIN}#trade`
const principalOf = (id: string): string => integrationPrincipal(ORIGIN, id) ?? ''
const bundleDirectory = (made: Rig): string => join(made.userData, 'integrations', 'bundles', appRootDirectoryName(ORIGIN))

const depsOf = (made: Rig, endHost: RemoveDeps['endHost'] = async () => {}, forgetKept: RemoveDeps['forgetKept'] = async () => {}, starts: Pick<RemoveDeps, 'refuseStarts' | 'allowStarts'> = { refuseStarts: () => {}, allowStarts: () => {} }): RemoveDeps =>
  ({ integrations: made.integrations, bundles: made.bundles, registry: made.registry, use: made.use, broker: made.broker, endHost, forgetKept, forgetFiles: async () => {}, forgetWallet: () => 'forgotten' as const, ...starts })

async function installed (...kinds: ('search' | 'trade' | 'score')[]): Promise<Rig> {
  const file = tradeFile()
  const declarations = { search: searchDeclaration({ uses: [{ code: 'ETH_NET_0_1_READONLY', why: 'To read.' }] }), trade: standardDeclaration(file), score: scoreDeclaration() }
  const made = rig({ site: { integrations: kinds.map((kind) => declarations[kind]), files: kinds.includes('trade') ? { 'trade.json': file } : {} } })
  const result = await made.runner.install({ hintedUrl: ORIGIN })
  expect(result.outcome).toBe('installed')
  return made
}

describe('removing an installed integration', () => {
  it('clears its rows, its record and its code grants, and leaves its site\'s own grants', async () => {
    const made = await installed('search')
    made.use.grant(ORIGIN, made.use.plan(ORIGIN, ['ETH_NET_0_1_READONLY']), { decision: 'remembered', groups: [{ code: 'ETH_NET_0_1_READONLY', groups: ['read'] }] })
    expect(made.ledger.has(principalOf('search'), 'ETH_NET_0_1_READONLY', 'read')).toBe(true)
    expect(await removeIntegration(depsOf(made), SEARCH)).toEqual({ ok: true, bundleReleased: true })
    expect(made.integrations.entries().filter((entry) => !entry.builtIn)).toEqual([])
    expect(made.integrations.grants.get(principalOf('search'))).toBeUndefined()
    expect(made.ledger.granted(principalOf('search'))).toEqual([])
    expect(made.ledger.has(ORIGIN, 'ETH_NET_0_1_READONLY', 'read')).toBe(true)
  })

  it('hands nothing to a reinstall: the question is asked again and the grants start from what is answered', async () => {
    const made = await installed('search')
    await removeIntegration(depsOf(made), SEARCH)
    made.script.on = (spec) => spec.choices?.filter((choice) => choice.fixed === true).map((choice) => choice.id) ?? []
    expect((await made.runner.install({ hintedUrl: ORIGIN })).outcome).toBe('installed')
    expect(made.asked).toHaveLength(2)
  })

  it('asks what an Account serves only for an Account, and ends it only when the Account is removed', async () => {
    const made = await installed('search')
    const end = vi.fn()
    const accountServed = vi.fn(async () => end)
    await removeIntegration({ ...depsOf(made), accountServed }, SEARCH)
    expect(accountServed).not.toHaveBeenCalled()
    const second = await installed('search')
    const asAccountToo = { ...second.integrations, entries: () => second.integrations.entries().map((entry) => entry.id === SEARCH ? { ...entry, type: 'account' as const } : entry) }
    expect(await removeIntegration({ ...depsOf(second, async () => { throw new Error('still running') }), integrations: asAccountToo, accountServed }, SEARCH)).toEqual({ ok: false, reason: 'host-running' })
    expect(end).not.toHaveBeenCalled()
    const third = await installed('search')
    const asThird = { ...third.integrations, entries: () => third.integrations.entries().map((entry) => entry.id === SEARCH ? { ...entry, type: 'account' as const } : entry) }
    await removeIntegration({ ...depsOf(third), integrations: asThird, accountServed }, SEARCH)
    expect(end).toHaveBeenCalledTimes(1)
  })

  it('ends the host first, and touches nothing until it is gone', async () => {
    const made = await installed('search')
    const seen: string[] = []
    const endHost = vi.fn(async () => {
      seen.push(`rows ${String(made.integrations.entries().filter((entry) => !entry.builtIn).length)}`)
      seen.push(`record ${String(made.integrations.grants.get(principalOf('search')) !== undefined)}`)
      seen.push(`grants ${String(made.ledger.granted(principalOf('search')).length)}`)
      await new Promise((resolve) => setTimeout(resolve, 10))
      seen.push(`record after wait ${String(made.integrations.grants.get(principalOf('search')) !== undefined)}`)
    })
    await removeIntegration(depsOf(made, endHost), SEARCH)
    expect(endHost).toHaveBeenCalledWith(principalOf('search'))
    expect(seen).toEqual(['rows 1', 'record true', 'grants 1', 'record after wait true'])
  })

  it('keeps everything when the host does not stop', async () => {
    const made = await installed('search')
    const result = await removeIntegration(depsOf(made, async () => { throw new Error('still running') }), SEARCH)
    expect(result).toEqual({ ok: false, reason: 'host-running' })
    expect(made.integrations.entries().some((entry) => entry.id === SEARCH)).toBe(true)
    expect(made.integrations.grants.get(principalOf('search'))).toBeDefined()
    expect(made.ledger.granted(principalOf('search'))).not.toEqual([])
  })

  it('lets go of what the integration kept once its host has ended, its row is unlisted and its grants are gone', async () => {
    const made = await installed('search')
    const seen: string[] = []
    const endHost = vi.fn(async () => { seen.push('host ended') })
    const forgetKept = vi.fn(async () => { seen.push(`kept forgotten, rows ${String(made.integrations.entries().filter((entry) => !entry.builtIn).length)}, grants ${String(made.ledger.granted(principalOf('search')).length)}`) })
    expect(await removeIntegration(depsOf(made, endHost, forgetKept), SEARCH)).toEqual({ ok: true, bundleReleased: true })
    expect(forgetKept).toHaveBeenCalledExactlyOnceWith(principalOf('search'))
    expect(seen).toEqual(['host ended', 'kept forgotten, rows 0, grants 0'])
  })

  it('removes the integration anyway, and says so, when the node cannot let go of what it kept', async () => {
    const made = await installed('search')
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const result = await removeIntegration(depsOf(made, undefined, async () => { throw new Error('a partition could not be named anew') }), SEARCH)
    expect(result).toEqual({ ok: true, bundleReleased: true, keptFilesRemain: true })
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('a partition could not be named anew'))
    warn.mockRestore()
    expect(made.integrations.entries().filter((entry) => !entry.builtIn)).toEqual([])
    expect(made.ledger.granted(principalOf('search'))).toEqual([])
  })

  it('forgets the version of the site that was kept with the last integration of the site, and not before', async () => {
    const made = await installed('search', 'score')
    const updateKept = createUpdateKept({ userData: undefined, log: () => {} })
    updateKept.keep(ORIGIN, 'root-1')
    expect((await removeIntegration({ ...depsOf(made), updateKept }, SEARCH)).ok).toBe(true)
    expect(updateKept.has(ORIGIN, 'root-1')).toBe(true)
    expect((await removeIntegration({ ...depsOf(made), updateKept }, `${ORIGIN}#score`)).ok).toBe(true)
    expect(updateKept.has(ORIGIN, 'root-1')).toBe(false)
  })

  it('keeps the version that was kept when the removal does not go through', async () => {
    const made = await installed('search')
    const updateKept = createUpdateKept({ userData: undefined, log: () => {} })
    updateKept.keep(ORIGIN, 'root-1')
    expect(await removeIntegration({ ...depsOf(made, async () => { throw new Error('still running') }), updateKept }, SEARCH)).toEqual({ ok: false, reason: 'host-running' })
    expect(updateKept.has(ORIGIN, 'root-1')).toBe(true)
  })

  it('asks about the kept files of nothing it does not remove', async () => {
    const made = await installed('search')
    const forgetKept = vi.fn(async () => {})
    expect(await removeIntegration(depsOf(made, async () => { throw new Error('still running') }, forgetKept), SEARCH)).toEqual({ ok: false, reason: 'host-running' })
    expect(await removeIntegration(depsOf(made, undefined, forgetKept), `${ORIGIN}#nothing`)).toEqual({ ok: false, reason: 'unknown' })
    expect(forgetKept).not.toHaveBeenCalled()
  })

  it('takes every principal\'s grants on a removed standard, so a redefinition meets none', async () => {
    const made = await installed('trade')
    made.use.grant('https://s.example', made.use.plan('https://s.example', [TRADE]), { decision: 'remembered', groups: [{ code: TRADE, groups: ['read'] }] })
    made.use.grant(ORIGIN, made.use.plan(ORIGIN, [TRADE]), { decision: 'remembered', groups: [{ code: TRADE, groups: ['read'] }] })
    expect(made.ledger.has('https://s.example', TRADE, 'read')).toBe(true)
    expect((await removeIntegration(depsOf(made), TRADE_ID)).ok).toBe(true)
    expect(made.ledger.has('https://s.example', TRADE, 'read')).toBe(false)
    expect(made.ledger.has(ORIGIN, TRADE, 'read')).toBe(false)
    expect(made.registry.view.lookup(TRADE)).toBeNull()
  })

  it('takes the grants on a profile of the removed code and on a lower minor it served, so a redefinition meets none', async () => {
    const host = new URL(ORIGIN).hostname
    const file = tradeFile('TRADE_1_2')
    const code = `TRADE_1_2@${host}`
    const made = rig({ site: { integrations: [standardDeclaration(file, { code })], files: { 'trade.json': file } } })
    expect((await made.runner.install({ hintedUrl: ORIGIN })).outcome).toBe('installed')
    for (const row of [code, `TRADE_1_2_READ@${host}`, `TRADE_1_0@${host}`, `TRADE_1_1_READ@${host}`, `TRADE_1_3@${host}`]) made.ledger.grant('https://s.example', row, ['read'], { duration: 'remembered' })
    expect((await removeIntegration(depsOf(made), TRADE_ID)).ok).toBe(true)
    expect(made.ledger.granted('https://s.example').map((row) => row.code)).toEqual([`TRADE_1_3@${host}`])
  })

  it('keeps the integration listed and its standard defined when the grants on its code cannot all be removed, and a retry finishes', async () => {
    const made = await installed('trade')
    made.ledger.grant('https://s.example', TRADE, ['read'], { duration: 'remembered' })
    let refusing = true
    const use = { ...made.use, forgetCodeEverywhere: (code: string) => { if (refusing) throw new Error('EACCES'); made.use.forgetCodeEverywhere(code) } }
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(await removeIntegration({ ...depsOf(made), use }, TRADE_ID)).toEqual({ ok: false, reason: 'not-saved' })
    expect(made.integrations.entries().some((entry) => entry.id === TRADE_ID)).toBe(true)
    expect(made.registry.view.lookup(TRADE)).not.toBeNull()
    refusing = false
    expect(await removeIntegration({ ...depsOf(made), use }, TRADE_ID)).toEqual({ ok: true, bundleReleased: true })
    warn.mockRestore()
    expect(made.ledger.has('https://s.example', TRADE, 'read')).toBe(false)
    expect(made.registry.view.lookup(TRADE)).toBeNull()
  })

  it('answers with a result, not an exception, when the files cannot be removed', async () => {
    const made = await installed('search')
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const bundles = { ...made.bundles, release: async () => { throw new Error('EBUSY') } } as RemoveDeps['bundles']
    const result = await removeIntegration({ ...depsOf(made), bundles }, SEARCH)
    warn.mockRestore()
    expect(result).toEqual({ ok: true, bundleReleased: false })
    expect(made.integrations.entries().filter((entry) => !entry.builtIn)).toEqual([])
  })

  it('refuses an integration that is not installed', async () => {
    const made = await installed('search')
    expect(await removeIntegration(depsOf(made), `${ORIGIN}#nothing`)).toEqual({ ok: false, reason: 'unknown' })
  })
})

describe('the standard an integration defined', () => {
  it('goes from the live registry with its integration', async () => {
    const made = await installed('trade')
    expect(made.registry.view.lookup(TRADE)).not.toBeNull()
    await removeIntegration(depsOf(made), TRADE_ID)
    expect(made.registry.view.lookup(TRADE)).toBeNull()
  })

  it('does not take away a code of Orivon\'s own', async () => {
    const made = await installed('search')
    await removeIntegration(depsOf(made), SEARCH)
    expect(made.registry.view.lookup('ETH_NET_0_1_READONLY')).not.toBeNull()
  })
})

describe('the site\'s files held for its integrations', () => {
  it('stay while another integration of the site remains, and go with the last', async () => {
    const made = await installed('search', 'trade')
    expect(existsSync(join(bundleDirectory(made), 'pin.json'))).toBe(true)
    expect(await removeIntegration(depsOf(made), TRADE_ID)).toEqual({ ok: true, bundleReleased: false })
    expect(existsSync(join(bundleDirectory(made), 'pin.json'))).toBe(true)
    expect(await removeIntegration(depsOf(made), SEARCH)).toEqual({ ok: true, bundleReleased: true })
    expect(existsSync(bundleDirectory(made))).toBe(false)
    expect(await made.bundles.pinnedHash(ORIGIN)).toBeUndefined()
  })
})

describe('keeping the host from starting while the integration is removed', () => {
  /** What the removal asked of the host, in order, with the rows and grants as they stood at each step. */
  function startsOf (made: Rig, events: string[]): Pick<RemoveDeps, 'refuseStarts' | 'allowStarts'> {
    const state = (): string => `rows ${String(made.integrations.entries().filter((entry) => !entry.builtIn).length)}, grants ${String(made.ledger.granted(principalOf('search')).length)}`
    return {
      refuseStarts: (principal) => { events.push(`refuse ${principal === principalOf('search') ? 'search' : principal}, ${state()}`) },
      allowStarts: (principal) => { events.push(`allow ${principal === principalOf('search') ? 'search' : principal}, ${state()}`) }
    }
  }

  it('refuses a start before the host is told to end, and allows it again only once the row and the grants are gone', async () => {
    const made = await installed('search')
    const events: string[] = []
    const endHost = vi.fn(async () => { events.push('host ended') })
    const forgetKept = vi.fn(async () => { events.push('kept forgotten') })
    expect(await removeIntegration(depsOf(made, endHost, forgetKept, startsOf(made, events)), SEARCH)).toEqual({ ok: true, bundleReleased: true })
    expect(events).toEqual(['refuse search, rows 1, grants 1', 'host ended', 'kept forgotten', 'allow search, rows 0, grants 0'])
  })

  it('allows it again when the host does not stop, because the integration stays', async () => {
    const made = await installed('search')
    const events: string[] = []
    const result = await removeIntegration(depsOf(made, async () => { throw new Error('still running') }, undefined, startsOf(made, events)), SEARCH)
    expect(result).toEqual({ ok: false, reason: 'host-running' })
    expect(events).toEqual(['refuse search, rows 1, grants 1', 'allow search, rows 1, grants 1'])
  })

  it('allows it again when the grants cannot be removed, because the host is ended and the integration stays', async () => {
    const made = await installed('search')
    const events: string[] = []
    const use = { ...made.use, forgetPrincipal: () => { throw new Error('EACCES') } }
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const endHost = vi.fn(async () => { events.push('host ended') })
    expect(await removeIntegration({ ...depsOf(made, endHost, undefined, startsOf(made, events)), use }, SEARCH)).toEqual({ ok: false, reason: 'not-saved' })
    warn.mockRestore()
    expect(events).toEqual(['refuse search, rows 1, grants 1', 'host ended', 'allow search, rows 1, grants 1'])
  })

  it('asks nothing of the host for a built-in, an unknown id, or a widget', async () => {
    const made = await installed('search')
    made.integrations.seedBuiltIns([builtIn('helios', 'web3-score', 'web3-score')])
    expect(made.integrations.change((rows) => addWidget(rows, { origin: ORIGIN, widget: { id: 'weather', name: 'Weather', entry: 'weather.html' }, installedAt: 5 })).ok).toBe(true)
    const events: string[] = []
    const starts = startsOf(made, events)
    await removeIntegration(depsOf(made, undefined, undefined, starts), 'builtin:helios')
    await removeIntegration(depsOf(made, undefined, undefined, starts), `${ORIGIN}#nothing`)
    await removeIntegration(depsOf(made, undefined, undefined, starts), `${ORIGIN}#widget:weather`)
    expect(events).toEqual([])
  })
})

describe('a widget', () => {
  it('is removed with its row alone: it holds no grant and no files of its own', async () => {
    const made = await installed('search')
    const widget = { id: 'weather', name: 'Weather', entry: 'weather.html' }
    expect(made.integrations.change((rows) => addWidget(rows, { origin: ORIGIN, widget, installedAt: 5 })).ok).toBe(true)
    const kept = existsSync(bundleDirectory(made))
    const endHost = vi.fn(async () => {})
    expect(await removeIntegration(depsOf(made, endHost), `${ORIGIN}#widget:weather`)).toEqual({ ok: true, bundleReleased: false })
    expect(endHost).not.toHaveBeenCalled()
    expect(made.integrations.entries().some((entry) => entry.widget !== undefined)).toBe(false)
    expect(made.integrations.entries().some((entry) => entry.id === SEARCH)).toBe(true)
    expect(existsSync(bundleDirectory(made))).toBe(kept)
  })
})

describe('the last row of a site', () => {
  const wasm = new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00])
  const library = { type: 'library', id: 'adder', name: 'Shared adder', library: 'lib.add@1.0.0', module: 'lib/add.wasm', hash: sha256(wasm) } as unknown as Integration
  const WEATHER = `${ORIGIN}#widget:weather`
  const weather = { id: 'weather', name: 'Weather', entry: 'weather.html' }
  const libraryRows = (made: Rig): string[] => made.integrations.entries().filter((entry) => entry.type === 'library').map((entry) => entry.id)

  async function withLibraryAndWidget (): Promise<Rig> {
    const made = rig({ site: { integrations: [searchDeclaration({ uses: [{ code: 'ETH_NET_0_1_READONLY', why: 'To read.' }] }), library], files: { 'lib/add.wasm': wasm } }, libraries: { keep: async () => ({ ok: true as const, stored: true }) } })
    expect((await made.runner.install({ hintedUrl: ORIGIN })).outcome).toBe('installed')
    expect(made.integrations.change((rows) => addWidget(rows, { origin: ORIGIN, widget: weather, installedAt: 6 })).ok).toBe(true)
    return made
  }

  it('takes the library and the files of the site when a widget is the last row to go', async () => {
    const made = await withLibraryAndWidget()
    expect(await removeIntegration(depsOf(made), SEARCH)).toEqual({ ok: true, bundleReleased: false })
    expect(libraryRows(made)).toEqual([`${ORIGIN}#adder`])
    expect(existsSync(bundleDirectory(made))).toBe(true)
    expect(await removeIntegration(depsOf(made), WEATHER)).toEqual({ ok: true, bundleReleased: true })
    expect(libraryRows(made)).toEqual([])
    expect(made.integrations.entries().filter((entry) => !entry.builtIn)).toEqual([])
    expect(existsSync(bundleDirectory(made))).toBe(false)
  })

  it('forgets the version of the site the person kept when a widget is the last row to go', async () => {
    const made = await withLibraryAndWidget()
    const forget = vi.fn()
    const deps = { ...depsOf(made), updateKept: { forget } }
    await removeIntegration(deps, SEARCH)
    expect(forget).not.toHaveBeenCalled()
    await removeIntegration(deps, WEATHER)
    expect(forget).toHaveBeenCalledExactlyOnceWith(ORIGIN)
  })

  it('keeps the library while the widget stays', async () => {
    const made = await withLibraryAndWidget()
    expect(await releaseIfLast(depsOf(made), ORIGIN)).toBe('stays')
    await removeIntegration(depsOf(made), SEARCH)
    expect(await releaseIfLast(depsOf(made), ORIGIN)).toBe('stays')
    expect(libraryRows(made)).toEqual([`${ORIGIN}#adder`])
  })

  it('sweeps a site whose only row is a library, and says the files went', async () => {
    const made = rig()
    expect(made.integrations.change((rows) => add(rows, installedRow(library, keysOf(library)[0] ?? '', ORIGIN))).ok).toBe(true)
    expect(libraryRows(made)).toEqual([`${ORIGIN}#adder`])
    expect(await releaseIfLast(depsOf(made), ORIGIN)).toBe('released')
    expect(libraryRows(made)).toEqual([])
  })

  it('says stuck, and keeps the library, when its grants cannot be removed', async () => {
    const made = rig()
    expect(made.integrations.change((rows) => add(rows, installedRow(library, keysOf(library)[0] ?? '', ORIGIN))).ok).toBe(true)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const use = { ...made.use, forgetPrincipal: () => { throw new Error('disk') } }
    expect(await releaseIfLast({ ...depsOf(made), use, owed: createReleasesOwed({ userData: undefined }) }, ORIGIN)).toBe('stuck')
    warn.mockRestore()
    expect(libraryRows(made)).toEqual([`${ORIGIN}#adder`])
  })

  it('holds back the kept version while something of the site could not be removed, whichever step it was', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const forget = vi.fn()
    const grants = rig()
    expect(grants.integrations.change((rows) => add(rows, installedRow(library, keysOf(library)[0] ?? '', ORIGIN))).ok).toBe(true)
    const use = { ...grants.use, forgetPrincipal: () => { throw new Error('disk') } }
    expect(await releaseIfLast({ ...depsOf(grants), use, updateKept: { forget }, owed: createReleasesOwed({ userData: undefined }) }, ORIGIN)).toBe('stuck')
    const files = rig()
    expect(files.integrations.change((rows) => add(rows, installedRow(library, keysOf(library)[0] ?? '', ORIGIN))).ok).toBe(true)
    const bundles = { release: async () => { throw new Error('busy') }, holdsFiles: async () => false }
    expect(await releaseIfLast({ ...depsOf(files), bundles, updateKept: { forget }, owed: createReleasesOwed({ userData: undefined }) }, ORIGIN)).toBe('stuck')
    warn.mockRestore()
    expect(forget).not.toHaveBeenCalled()
    expect(await releaseIfLast({ ...depsOf(files), updateKept: { forget } }, ORIGIN)).toBe('released')
    expect(forget).toHaveBeenCalledExactlyOnceWith(ORIGIN)
  })

  it('leaves the library of another site alone', async () => {
    const made = rig()
    const OTHER = 'https://other.example'
    expect(made.integrations.change((rows) => add(rows, installedRow(library, keysOf(library)[0] ?? '', ORIGIN))).ok).toBe(true)
    expect(made.integrations.change((rows) => add(rows, installedRow(library, keysOf(library)[0] ?? '', OTHER))).ok).toBe(true)
    expect(await releaseIfLast(depsOf(made), ORIGIN)).toBe('released')
    expect(made.integrations.entries().filter((entry) => entry.type === 'library').map((entry) => entry.id)).toEqual([`${OTHER}#adder`])
  })

  it('does not count the row that remembers an app chosen for a kind of link, which no Delete lists, so the site is released without it', async () => {
    const made = await withLibraryAndWidget()
    expect(made.integrations.change((rows) => chooseHandler(rows, { scheme: 'magnet', origin: ORIGIN, name: 'site.example', now: 7 })).ok).toBe(true)
    expect(await removeIntegration(depsOf(made), SEARCH)).toEqual({ ok: true, bundleReleased: false })
    expect(await removeIntegration(depsOf(made), WEATHER)).toEqual({ ok: true, bundleReleased: true })
    expect(libraryRows(made)).toEqual([])
    expect(made.integrations.entries().some((entry) => entry.type === 'link-scheme' && entry.origin === ORIGIN)).toBe(true)
    expect(existsSync(bundleDirectory(made))).toBe(false)
  })

  it('ignores a built-in even when it names the site as its origin', async () => {
    const uninstall = vi.fn(() => ({ ok: true as const }))
    const entries = [{ builtIn: true, id: 'builtin:sample', origin: ORIGIN, type: 'search', key: 'search', name: 'SAMPLE' }]
    const release = vi.fn(async () => {})
    const result = await releaseIfLast({ integrations: { entries: () => entries, privateSession: false, loadedWholeFor: () => true, holdsUnreadable: () => false, blockedFiles: () => [], noteBlocked: () => undefined, uninstall } as never, bundles: { release, holdsFiles: async () => false }, use: { forgetPrincipal: () => {} } as never, broker: { forgetOrigin: async () => {} }, forgetFiles: async () => {}, forgetWallet: () => 'forgotten' as const }, ORIGIN)
    expect(result).toBe('released')
    expect(uninstall).not.toHaveBeenCalled()
    expect(release).toHaveBeenCalledExactlyOnceWith(ORIGIN)
  })

  it('goes through the files before the libraries, so a step that cannot be made leaves the site where it is found again', async () => {
    const made = rig()
    expect(made.integrations.change((rows) => add(rows, installedRow(library, keysOf(library)[0] ?? '', ORIGIN))).ok).toBe(true)
    const calls: string[] = []
    const bundles = { release: async (origin: string) => { calls.push(`files ${origin}`) }, holdsFiles: async () => false }
    const use = { ...made.use, forgetPrincipal: (principal: string) => { calls.push(`grants ${principal}`); made.use.forgetPrincipal(principal) } }
    expect(await releaseIfLast({ ...depsOf(made), bundles, use }, ORIGIN)).toBe('released')
    expect(calls[0]).toBe(`files ${ORIGIN}`)
    expect(calls.slice(1).every((call) => call.startsWith('grants '))).toBe(true)
  })

  describe('the releases a site is owed', () => {
    const owedRig = () => {
      const owed = createReleasesOwed({ userData: undefined })
      const made = rig()
      expect(made.integrations.change((rows) => add(rows, installedRow(library, keysOf(library)[0] ?? '', ORIGIN))).ok).toBe(true)
      return { made, owed }
    }

    it('is written down when the files cannot be removed or the grants cannot be taken, and dropped once the site was released', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      const { made, owed } = owedRig()
      const files = { release: async () => { throw new Error('busy') }, holdsFiles: async () => false }
      expect(await releaseIfLast({ ...depsOf(made), bundles: files, owed }, ORIGIN)).toBe('stuck')
      expect(owed.list()).toEqual([ORIGIN])
      const grants = { ...made.use, forgetPrincipal: () => { throw new Error('disk') } }
      expect(await releaseIfLast({ ...depsOf(made), use: grants, owed }, ORIGIN)).toBe('stuck')
      expect(owed.list()).toEqual([ORIGIN])
      warn.mockRestore()
      expect(await releaseIfLast({ ...depsOf(made), owed }, ORIGIN)).toBe('released')
      expect(owed.list()).toEqual([])
    })

    it('is written again by each answer of stuck, so a write that was not saved before the release began is tried once more', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      const { made, owed } = owedRig()
      let refusals = 1
      const flaky = { ...owed, add: (origin: string): boolean => refusals-- > 0 ? false : owed.add(origin) }
      const files = { release: async () => { throw new Error('busy') }, holdsFiles: async () => false }
      expect(await releaseIfLast({ ...depsOf(made), bundles: files, owed: flaky }, ORIGIN)).toBe('stuck')
      warn.mockRestore()
      expect(owed.list()).toEqual([ORIGIN])
    })

    it('is dropped when the site has an integration again, since there is nothing left to owe', async () => {
      const { made, owed } = owedRig()
      owed.add(ORIGIN)
      expect(made.integrations.change((rows) => add(rows, installedRow(searchDeclaration(), 'search', ORIGIN))).ok).toBe(true)
      expect(await releaseIfLast({ ...depsOf(made), owed }, ORIGIN)).toBe('stays')
      expect(owed.list()).toEqual([])
    })

    it('is written down by a removal whose release could not be made', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      const owed = createReleasesOwed({ userData: undefined })
      const made = await installed('search')
      const files = { release: async () => { throw new Error('busy') }, holdsFiles: async () => false }
      expect(await removeIntegration({ ...depsOf(made), bundles: files, owed }, SEARCH)).toEqual({ ok: true, bundleReleased: false })
      warn.mockRestore()
      expect(owed.list()).toEqual([ORIGIN])
    })
  })

  describe('while the rows were not read whole', () => {
    const unreadOf = (made: Rig) => ({ ...made.integrations, loadedWholeFor: () => false })

    it('removes nothing, and answers stuck and owed for a site that holds a library: a row it does not see may be the site\'s', async () => {
      const made = rig()
      expect(made.integrations.change((rows) => add(rows, installedRow(library, keysOf(library)[0] ?? '', ORIGIN))).ok).toBe(true)
      const release = vi.fn(async () => {})
      const owed = createReleasesOwed({ userData: undefined })
      expect(await releaseIfLast({ ...depsOf(made), integrations: unreadOf(made), bundles: { release, holdsFiles: async () => false }, owed }, ORIGIN)).toBe('stuck')
      expect(release).not.toHaveBeenCalled()
      expect(libraryRows(made)).toEqual([`${ORIGIN}#adder`])
      expect(owed.list()).toEqual([ORIGIN])
    })

    it('answers stuck and owed for a site that holds only its files, and removes nothing', async () => {
      const made = rig()
      const release = vi.fn(async () => {})
      const owed = createReleasesOwed({ userData: undefined })
      expect(await releaseIfLast({ ...depsOf(made), integrations: unreadOf(made), bundles: { release, holdsFiles: async () => true }, owed }, ORIGIN)).toBe('stuck')
      expect(release).not.toHaveBeenCalled()
      expect(owed.list()).toEqual([ORIGIN])
    })

    it('answers staying, and writes nothing down, for a site that holds nothing', async () => {
      const made = rig()
      const owed = createReleasesOwed({ userData: undefined })
      expect(await releaseIfLast({ ...depsOf(made), integrations: unreadOf(made), bundles: { release: async () => {}, holdsFiles: async () => false }, owed }, ORIGIN)).toBe('stays')
      expect(owed.list()).toEqual([])
    })
  })

  describe('the release an install writes down before it pins files', () => {
    it('is written for a site that holds no row, once, and says it wrote it', () => {
      const made = rig()
      const owed = createReleasesOwed({ userData: undefined })
      expect(oweBeforePin({ integrations: made.integrations, owed }, ORIGIN)).toBe(true)
      expect(oweBeforePin({ integrations: made.integrations, owed }, ORIGIN)).toBe(false)
      expect(owed.list()).toEqual([ORIGIN])
    })

    it('is not written for a site that holds a row, a library kept alone included', () => {
      const made = rig()
      const owed = createReleasesOwed({ userData: undefined })
      expect(made.integrations.change((rows) => add(rows, installedRow(library, keysOf(library)[0] ?? '', ORIGIN))).ok).toBe(true)
      expect(oweBeforePin({ integrations: made.integrations, owed }, ORIGIN)).toBe(false)
      expect(owed.list()).toEqual([])
    })

    it('is not written, and says so, when the list could not be saved, so the install does not take back an entry that is not there', () => {
      const made = rig()
      const owed = { list: () => [] as string[], add: () => false, drop: () => true, holds: () => false }
      expect(oweBeforePin({ integrations: made.integrations, owed }, ORIGIN)).toBe(false)
    })

    it('is not written while the rows were not read whole: a row that was not read may be the site\'s own', () => {
      const made = rig()
      const owed = createReleasesOwed({ userData: undefined })
      expect(oweBeforePin({ integrations: { ...made.integrations, loadedWholeFor: () => false }, owed }, ORIGIN)).toBe(false)
      expect(owed.list()).toEqual([])
    })

    it('is written for a site whose only row is the one that remembers a chosen app, which holds nothing of the site\'s', () => {
      const made = rig()
      const owed = createReleasesOwed({ userData: undefined })
      expect(made.integrations.change((rows) => chooseHandler(rows, { scheme: 'magnet', origin: ORIGIN, name: 'site.example', now: 7 })).ok).toBe(true)
      expect(oweBeforePin({ integrations: made.integrations, owed }, ORIGIN)).toBe(true)
    })
  })

  describe('a release that knows which libraries the person was told of', () => {
    const library2 = { type: 'library', id: 'adder2', name: 'Second adder', library: 'lib.add2@1.0.0', module: 'lib/add.wasm', hash: sha256(wasm) } as unknown as Integration
    const KNOWN = new Set([`${ORIGIN}#adder`])

    function twoLibraries () {
      const made = rig()
      expect(made.integrations.change((rows) => add(rows, installedRow(library, keysOf(library)[0] ?? '', ORIGIN))).ok).toBe(true)
      expect(made.integrations.change((rows) => add(rows, installedRow(library2, keysOf(library2)[0] ?? '', ORIGIN))).ok).toBe(true)
      return made
    }

    it('lets go of the ones it was told of and the files, and leaves one added since, which a start must not find owed', async () => {
      const made = twoLibraries()
      const release = vi.fn(async () => {})
      const forget = vi.fn()
      const owed = createReleasesOwed({ userData: undefined })
      owed.add(ORIGIN)
      expect(await releaseIfLast({ ...depsOf(made), bundles: { release, holdsFiles: async () => true }, updateKept: { forget }, owed }, ORIGIN, KNOWN)).toBe('released')
      expect(libraryRows(made)).toEqual([`${ORIGIN}#adder2`])
      expect(release).toHaveBeenCalledWith(ORIGIN)
      expect(forget).toHaveBeenCalledWith(ORIGIN)
      expect(owed.list()).toEqual([])
    })

    it('takes the files and everything with it when it was told of every library the site holds', async () => {
      const made = twoLibraries()
      const release = vi.fn(async () => {})
      expect(await releaseIfLast({ ...depsOf(made), bundles: { release, holdsFiles: async () => true } }, ORIGIN, new Set([`${ORIGIN}#adder`, `${ORIGIN}#adder2`]))).toBe('released')
      expect(libraryRows(made)).toEqual([])
      expect(release).toHaveBeenCalledWith(ORIGIN)
    })

    it('leaves a library alone that it was told of nothing, since the person added it after', async () => {
      const made = rig()
      expect(made.integrations.change((rows) => add(rows, installedRow(library2, keysOf(library2)[0] ?? '', ORIGIN))).ok).toBe(true)
      const release = vi.fn(async () => {})
      expect(await releaseIfLast({ ...depsOf(made), bundles: { release, holdsFiles: async () => true } }, ORIGIN, new Set())).toBe('released')
      expect(libraryRows(made)).toEqual([`${ORIGIN}#adder2`])
      expect(release).toHaveBeenCalledWith(ORIGIN)
    })

    it('removes nothing, and says stuck, when the site cannot come off the list that would have it released at the next start', async () => {
      const made = twoLibraries()
      const release = vi.fn(async () => {})
      const owed = { list: () => [ORIGIN], add: () => true, drop: () => false, holds: () => true }
      expect(await releaseIfLast({ ...depsOf(made), bundles: { release, holdsFiles: async () => true }, owed }, ORIGIN, KNOWN)).toBe('stuck')
      expect(libraryRows(made).sort()).toEqual([`${ORIGIN}#adder`, `${ORIGIN}#adder2`])
      expect(release).not.toHaveBeenCalled()
    })

    it('does not write the site down again when it is cut short, since a start would release the library added since', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {})
      const made = twoLibraries()
      const owed = createReleasesOwed({ userData: undefined })
      const files = { release: async () => { throw new Error('busy') }, holdsFiles: async () => true }
      expect(await releaseIfLast({ ...depsOf(made), bundles: files, owed }, ORIGIN, KNOWN)).toBe('unfinished')
      expect(owed.list()).toEqual([])
      expect(libraryRows(made).sort()).toEqual([`${ORIGIN}#adder`, `${ORIGIN}#adder2`])
    })

    it('says unfinished, not stuck, when a library of the site could not be removed and the site is not to be written down', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {})
      const made = twoLibraries()
      const grants = { ...made.use, forgetPrincipal: () => { throw new Error('disk') } }
      expect(await releaseIfLast({ ...depsOf(made), use: grants, owed: createReleasesOwed({ userData: undefined }) }, ORIGIN, KNOWN)).toBe('unfinished')
    })

    it('says stuck when the entry that a failed removal needs could be written, and unfinished when it could not', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {})
      const made = twoLibraries()
      const files = { release: async () => { throw new Error('busy') }, holdsFiles: async () => true }
      const unsaved = { list: () => [] as string[], add: () => false, drop: () => true, holds: () => false }
      expect(await releaseIfLast({ ...depsOf(made), bundles: files, owed: unsaved }, ORIGIN)).toBe('unfinished')
      expect(await releaseIfLast({ ...depsOf(made), bundles: files, owed: createReleasesOwed({ userData: undefined }) }, ORIGIN)).toBe('stuck')
    })

    it('keeps the site off the list, and removes nothing, while the rows were not read whole and a library was added since', async () => {
      const made = twoLibraries()
      const release = vi.fn(async () => {})
      const owed = createReleasesOwed({ userData: undefined })
      expect(await releaseIfLast({ ...depsOf(made), integrations: { ...made.integrations, loadedWholeFor: () => false }, bundles: { release, holdsFiles: async () => true }, owed }, ORIGIN, KNOWN)).toBe('unfinished')
      expect(owed.list()).toEqual([])
      expect(release).not.toHaveBeenCalled()
      expect(libraryRows(made).sort()).toEqual([`${ORIGIN}#adder`, `${ORIGIN}#adder2`])
    })

    it('says unfinished, and not that a start will try again, when a site that was not read whole could not be written down', async () => {
      const made = twoLibraries()
      const unsaved = { list: () => [] as string[], add: () => false, drop: () => true, holds: () => false }
      expect(await releaseIfLast({ ...depsOf(made), integrations: { ...made.integrations, loadedWholeFor: () => false }, owed: unsaved }, ORIGIN)).toBe('unfinished')
      expect(libraryRows(made).sort()).toEqual([`${ORIGIN}#adder`, `${ORIGIN}#adder2`])
    })

    it('takes a site that is on the list off it when the rows were not read whole and a library was added since, so the answer is true', async () => {
      const made = twoLibraries()
      const release = vi.fn(async () => {})
      const owed = createReleasesOwed({ userData: undefined })
      owed.add(ORIGIN)
      expect(await releaseIfLast({ ...depsOf(made), integrations: { ...made.integrations, loadedWholeFor: () => false }, bundles: { release, holdsFiles: async () => true }, owed }, ORIGIN, KNOWN)).toBe('unfinished')
      expect(owed.list()).toEqual([])
      expect(release).not.toHaveBeenCalled()
      expect(libraryRows(made).sort()).toEqual([`${ORIGIN}#adder`, `${ORIGIN}#adder2`])
    })

    it('says stuck, and leaves the site on the list, when the rows were not read whole, a library was added since and the site cannot come off it', async () => {
      const made = twoLibraries()
      const owed = { list: () => [ORIGIN], add: () => true, drop: () => false, holds: () => true }
      expect(await releaseIfLast({ ...depsOf(made), integrations: { ...made.integrations, loadedWholeFor: () => false }, bundles: { release: async () => {}, holdsFiles: async () => true }, owed }, ORIGIN, KNOWN)).toBe('stuck')
    })

    it('says unfinished, not stuck, when there is no list of releases owed for a start to ask again by', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {})
      const made = twoLibraries()
      const files = { release: async () => { throw new Error('busy') }, holdsFiles: async () => true }
      expect(await releaseIfLast({ ...depsOf(made), bundles: files }, ORIGIN)).toBe('unfinished')
      expect(await releaseIfLast({ ...depsOf(made), integrations: { ...made.integrations, loadedWholeFor: () => false }, bundles: { release: async () => {}, holdsFiles: async () => true } }, ORIGIN)).toBe('unfinished')
      expect(libraryRows(made).sort()).toEqual([`${ORIGIN}#adder`, `${ORIGIN}#adder2`])
    })

    it('keeps the library added since when the removal of an integration is the one that reaches the last row', async () => {
      const made = await installed('search')
      expect(made.integrations.change((rows) => add(rows, installedRow(library, keysOf(library)[0] ?? '', ORIGIN))).ok).toBe(true)
      expect(made.integrations.change((rows) => add(rows, installedRow(library2, keysOf(library2)[0] ?? '', ORIGIN))).ok).toBe(true)
      expect(await removeIntegration(depsOf(made), SEARCH, KNOWN)).toEqual({ ok: true, bundleReleased: true })
      expect(libraryRows(made)).toEqual([`${ORIGIN}#adder2`])
      expect(existsSync(bundleDirectory(made))).toBe(false)
    })
  })

  it('does nothing in a private window, and nothing for a site that holds nothing but a built-in', async () => {
    expect(await releaseIfLast(depsOf(rig({ privateSession: true })), ORIGIN)).toBe('stays')
    const made = rig()
    made.integrations.seedBuiltIns([builtIn('helios', 'web3-score', 'web3-score')])
    expect(await releaseIfLast(depsOf(made), ORIGIN)).toBe('released')
    expect(made.integrations.entries().filter((entry) => entry.builtIn)).toHaveLength(1)
  })
})

describe('a built-in', () => {
  it('survives every way of removing it', async () => {
    const made = await installed('search')
    made.integrations.seedBuiltIns([builtIn('helios', 'web3-score', 'web3-score')])
    const before = made.integrations.entries().filter((entry) => entry.builtIn)
    expect(before).toHaveLength(1)
    expect(await removeIntegration(depsOf(made), 'builtin:helios')).toEqual({ ok: false, reason: 'built-in' })
    expect(made.integrations.uninstall('builtin:helios')).toEqual({ ok: false, reason: 'built-in' })
    expect(made.integrations.change((rows) => ({ ok: true, entries: rows.filter((entry) => !entry.builtIn) }))).toEqual({ ok: false, reason: 'built-in' })
    await removeIntegration(depsOf(made), SEARCH)
    expect(made.integrations.entries().filter((entry) => entry.builtIn)).toEqual(before)
  })
})

describe('a private window', () => {
  it('removes nothing', async () => {
    const made = rig({ privateSession: true })
    expect(await removeIntegration(depsOf(made), SEARCH)).toEqual({ ok: false, reason: 'private-session' })
  })
})
