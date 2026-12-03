import { describe, expect, it } from 'vitest'
import type { WebContents } from 'electron'
import type { Integration } from '../../../contracts/index.js'
import { makeDefault, move, setState } from '../../../integrations/registry-edit.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import { SEARCH_ROWS } from '../../../packages/search/main/index.js'
import { chosenInRegistry, chosenRow, defaultRowId, engineSourceOver, enginesSignature, migratedEngineChoices, searchFactsOf, searchSource, servedBy, servedOver, settingsFor, web2EnginesOf, web3EnginesOf } from '../builtins/search.js'
import { integrationsDomain } from '../integrations-domain.js'
import { createIntegrationsService } from '../integrations-service.js'
import type { IntegrationsService } from '../integrations-service.js'
import { mirrorBuiltins, seedBuiltins } from '../seed-builtins.js'
import type { MirrorSources } from '../seed-builtins.js'
import type { NewBuiltIn } from '../../../integrations/registry-edit.js'
import { builtIn, installed, profile } from './support.js'

const EXPLORE = 'builtin:search-web3-explore'
const DUCK = 'builtin:search-duckduckgo'
const BRAVE = 'builtin:search-brave'
const STARTPAGE = 'builtin:search-startpage'
const SHIPPED_WEB2 = SEARCH_ROWS.filter((row) => row.declaration.mode !== 'web3')
/** The schemes served with no protocol integration installed: https and the protocols built in. */
const serves = servedBy(new Set())

const SITE = 'https://site.example'
const SITE_ENGINE_ID = `${SITE}#search`
const siteSearch = (over: Record<string, unknown> = {}): Integration =>
  ({ type: 'search', id: 'search', name: 'Site search', url: 'https://search.example/?q=%s', suggest: 'https://search.example/suggest?q=%s', ...over }) as Integration

const open = (): IntegrationsService => {
  const service = createIntegrationsService({ userData: profile(), privateSession: false, log: () => {} })
  seedBuiltins(service, { modules: OFFICIAL_MODULES })
  return service
}
const rowOf = (service: IntegrationsService, id: string): IntegrationEntry | undefined => service.entries().find((row) => row.id === id)
const defaultOf = (service: IntegrationsService): string | undefined => defaultRowId(service.entries())

/** Settings the mirrors read and write, with the means to change them from outside. */
function settingsOf (values: Record<string, unknown>): MirrorSources['settings'] & { change: (key: string, value: unknown) => void, writes: Array<[string, string]> } {
  const listeners = new Set<(change: { key: string }) => void>()
  const writes: Array<[string, string]> = []
  const change = (key: string, value: unknown): void => { values[key] = value; for (const listener of [...listeners]) listener({ key }) }
  return {
    get: (key) => values[key],
    set: (key, value) => { writes.push([key, value]); change(key, value) },
    onChange: (listener) => { listeners.add(listener); return () => { listeners.delete(listener) } },
    change,
    writes
  }
}
const noExtensions: MirrorSources['extensions'] = { list: () => [], onChange: () => () => {} }
const DEFAULTS = { 'search.mode': 'web3', 'search.web3Engine': EXPLORE, 'search.engine': DUCK, 'network.route.kind': 'nym' }

describe('the search rows Orivon ships', () => {
  it('are one for each engine, the Web3 ones first, all of the type search under one key', () => {
    const rows = searchSource()
    expect(rows.map((row) => row.name)).toEqual(['Explore', ...SHIPPED_WEB2.map((row) => row.declaration.name)])
    expect(rows.every((row) => row.builtIn && row.type === 'search' && row.key === 'search')).toBe(true)
    expect(new Set(rows.map((row) => row.id)).size).toBe(rows.length)
  })

  it('are described as rows that run no files, from the declarations their package keeps, each with its mark', () => {
    for (const row of searchSource()) {
      const shipped = SEARCH_ROWS.find((each) => each.rowId === row.id)
      expect(row.hosted?.declaration, row.id).toBe(shipped?.declaration)
      expect(row.hosted?.bundleHash, row.id).toBeUndefined()
      expect(row.icon, row.id).toBe(shipped?.icon)
    }
  })

  it('make the first row the default, and open every engine', () => {
    const service = open()
    expect(defaultOf(service)).toBe(EXPLORE)
    expect(web3EnginesOf(service.entries(), serves).map((engine) => engine.id)).toEqual([EXPLORE])
    expect(web2EnginesOf(service.entries(), serves).map((engine) => engine.id)).toEqual(SHIPPED_WEB2.map((row) => row.rowId))
  })

  it('read their mode from the declaration, as a site\'s engine\'s is: a copy of a shipped declaration installed from a site is the same engine under its own id', () => {
    const service = open()
    for (const row of SEARCH_ROWS) {
      const copy = installed({ ...row.declaration, id: 'copy' } as Integration, 'search', SITE)
      expect(service.install(copy).ok, row.rowId).toBe(true)
      const [shipped] = [...web2EnginesOf(service.entries(), serves), ...web3EnginesOf(service.entries(), serves)].filter((engine) => engine.id === row.rowId)
      const [alike] = [...web2EnginesOf(service.entries(), serves), ...web3EnginesOf(service.entries(), serves)].filter((engine) => engine.id === `${SITE}#copy`)
      const { id: _a, origin: _b, icon: _c, ...sharedShipped } = shipped ?? {}
      const { id: _d, origin: _e, icon: _f, ...sharedCopy } = alike ?? {}
      expect(sharedCopy, row.rowId).toEqual(sharedShipped)
      expect(alike?.origin).toBe(SITE)
      expect(shipped?.origin).toBeUndefined()
      service.uninstall(`${SITE}#copy`)
    }
  })

  it('are listed only while their address\'s scheme is served: https, a protocol built in, or a scheme an installed protocol claims', () => {
    const service = open()
    const web3 = service.entries().find((row) => row.type === 'protocol' && row.builtIn)
    expect(web3).toBeDefined()
    const rows = service.entries()
    expect(servedOver(rows, () => undefined)('https')).toBe(true)
    expect(servedOver(rows, () => undefined)('ipfs')).toBe(true)
    expect(servedOver(rows, () => undefined)('web3')).toBe(true)
    expect(servedOver(rows, (row) => row.id === web3?.id ? 'revoked' : undefined)('web3')).toBe(false)
    expect(servedOver(rows, () => undefined)('nothing')).toBe(false)
    service.install(installed(siteSearch({ id: 'odd', url: 'nothing://engine/?q=%s' }), 'search', SITE))
    expect(web2EnginesOf(service.entries(), serves).some((engine) => engine.id === `${SITE}#odd`)).toBe(false)
    expect(web2EnginesOf(service.entries(), servedBy(new Set(['nothing']))).some((engine) => engine.id === `${SITE}#odd`)).toBe(true)
  })
})

describe('the engines a site added', () => {
  it('are open once installed, named by their offering site, with their suggestion address', () => {
    const service = open()
    expect(service.install(installed(siteSearch(), 'search', SITE)).ok).toBe(true)
    const engines = web2EnginesOf(service.entries(), serves)
    expect(engines.at(-1)).toEqual({ id: SITE_ENGINE_ID, label: 'Site search', template: 'https://search.example/?q=%s', suggestUrl: 'https://search.example/suggest?q=%s', origin: SITE })
    expect(engines.slice(0, -1).every((engine) => engine.origin === undefined && engine.icon !== undefined)).toBe(true)
    expect(engineSourceOver(() => service.entries(), () => undefined).web2().map((engine) => engine.id)).toContain(SITE_ENGINE_ID)
  })

  it.each([
    'https://192.168.1.1/x?q=%s', 'https://localhost:8443/?q=%s', 'https://[::1]/?q=%s', 'https://10.0.0.5/s?q=%s', 'https://search.example/suggest?q=', 'http://search.example/s?q=%s'
  ])('offer no suggestions at %s, but still search', (suggest) => {
    const service = open()
    service.install(installed(siteSearch({ suggest }), 'search', SITE))
    const engine = web2EnginesOf(service.entries(), serves).find((candidate) => candidate.id === SITE_ENGINE_ID)
    expect(engine?.template).toBe('https://search.example/?q=%s')
    expect(engine?.suggestUrl).toBeUndefined()
  })

  it('are left out while off, and when their address can no longer be searched with', () => {
    const service = open()
    service.install(installed(siteSearch(), 'search', SITE))
    service.change((rows) => setState(rows, { id: SITE_ENGINE_ID, key: 'search' }, 'off'))
    expect(web2EnginesOf(service.entries(), serves).some((engine) => engine.id === SITE_ENGINE_ID)).toBe(false)
    service.change((rows) => setState(rows, { id: SITE_ENGINE_ID, key: 'search' }, 'on'))
    const bad = siteSearch({ id: 'bad', url: 'http://plain.example/?q=%s' })
    service.install(installed(bad, 'search', SITE))
    expect(web2EnginesOf(service.entries(), serves).some((engine) => engine.id === `${SITE}#bad`)).toBe(false)
  })

  it('stay in the order the person gave the rows', () => {
    const service = open()
    service.install(installed(siteSearch(), 'search', SITE))
    service.change((rows) => move(rows, { id: SITE_ENGINE_ID, key: 'search' }, 1))
    expect(web2EnginesOf(service.entries(), serves)[0]?.id).toBe(SITE_ENGINE_ID)
  })

  it('change the signature the listeners watch only when the open engines change', () => {
    const service = open()
    const before = enginesSignature(service.entries(), serves)
    service.change((rows) => makeDefault(rows, { id: BRAVE, key: 'search' }))
    expect(enginesSignature(service.entries(), serves)).toBe(before)
    service.install(installed(siteSearch(), 'search', SITE))
    expect(enginesSignature(service.entries(), serves)).not.toBe(before)
  })
})

describe('what the Integrations page is told of a search row', () => {
  it('names the mode, the id Settings keeps (its row\'s) and the address of each engine Orivon ships', () => {
    const service = open()
    const facts = (id: string) => searchFactsOf(rowOf(service, id) as IntegrationEntry, serves)
    for (const row of SEARCH_ROWS) expect(facts(row.rowId)).toEqual({ mode: row.declaration.mode ?? 'web2', engine: row.rowId, address: row.declaration.url })
  })

  it('names a site\'s engine by its own id and the address its declaration gives, and no address once that cannot be searched with', () => {
    const service = open()
    service.install(installed(siteSearch(), 'search', SITE))
    service.install(installed(siteSearch({ id: 'bad', url: 'http://plain.example/?q=%s' }), 'search', SITE))
    expect(searchFactsOf(rowOf(service, SITE_ENGINE_ID) as IntegrationEntry, serves)).toEqual({ mode: 'web2', engine: SITE_ENGINE_ID, address: 'https://search.example/?q=%s' })
    expect(searchFactsOf(rowOf(service, `${SITE}#bad`) as IntegrationEntry, serves)).toEqual({ mode: 'web2', engine: `${SITE}#bad` })
  })

  it('says nothing of a row of another type', () => {
    const other = open().entries().find((row) => row.type !== 'search') as IntegrationEntry
    expect(searchFactsOf(other, serves)).toBeUndefined()
  })
})

describe('the row the settings name', () => {
  it('is the Web3 engine in the Web3 mode and the Web2 engine in the Web2 mode', () => {
    const entries = open().entries()
    expect(chosenRow(entries, { mode: 'web3', web3Engine: EXPLORE, engine: BRAVE })?.id).toBe(EXPLORE)
    expect(chosenRow(entries, { mode: 'web2', web3Engine: EXPLORE, engine: BRAVE })?.id).toBe(BRAVE)
  })

  it('is the first engine open of the mode when the setting names none, and none for the person\'s own address', () => {
    const entries = open().entries()
    expect(chosenRow(entries, { mode: 'web2', web3Engine: EXPLORE, engine: 'https://gone.example#search' })?.id).toBe(DUCK)
    expect(chosenRow(entries, { mode: 'web2', web3Engine: EXPLORE, engine: '' })?.id).toBe(DUCK)
    expect(chosenRow(entries, { mode: 'web2', web3Engine: EXPLORE, engine: 'custom' })).toBeUndefined()
  })

  it('writes the engine of its mode, and that mode', () => {
    const service = open()
    service.install(installed(siteSearch(), 'search', SITE))
    expect(settingsFor(rowOf(service, EXPLORE)!)).toEqual({ mode: 'web3', key: 'search.web3Engine', engine: EXPLORE })
    expect(settingsFor(rowOf(service, BRAVE)!)).toEqual({ mode: 'web2', key: 'search.engine', engine: BRAVE })
    expect(settingsFor(rowOf(service, SITE_ENGINE_ID)!)).toEqual({ mode: 'web2', key: 'search.engine', engine: SITE_ENGINE_ID })
  })

  it('is a choice in the registry only when the default moved off a row that is still open', () => {
    const service = open()
    service.install(installed(siteSearch(), 'search', SITE))
    const seen = BRAVE
    const brave = makeDefault(service.entries(), { id: seen, key: 'search' })
    if (!brave.ok) throw new Error(brave.reason)
    expect(chosenInRegistry(brave.entries, seen)).toBeUndefined()
    const made = makeDefault(brave.entries, { id: SITE_ENGINE_ID, key: 'search' })
    if (!made.ok) throw new Error(made.reason)
    expect(chosenInRegistry(made.entries, seen)?.id).toBe(SITE_ENGINE_ID)
    expect(chosenInRegistry(made.entries, undefined)).toBeUndefined()
    const off = setState(made.entries, { id: seen, key: 'search' }, 'off')
    if (!off.ok) throw new Error(off.reason)
    expect(chosenInRegistry(off.entries, seen)).toBeUndefined()
  })
})

describe('the default search row, mirrored with the settings', () => {
  it('follows the mode and the engine chosen in Settings', () => {
    const service = open()
    const settings = settingsOf({ ...DEFAULTS })
    mirrorBuiltins(service, { settings, extensions: noExtensions })
    expect(defaultOf(service)).toBe(EXPLORE)
    settings.change('search.mode', 'web2')
    expect(defaultOf(service)).toBe(DUCK)
    settings.change('search.engine', STARTPAGE)
    expect(defaultOf(service)).toBe(STARTPAGE)
    settings.change('search.engine', 'custom')
    expect(defaultOf(service)).toBe(STARTPAGE)
    settings.change('search.engine', '')
    expect(defaultOf(service)).toBe(DUCK)
    expect(settings.writes).toEqual([])
  })

  it('writes the engine and the mode a default made in the registry stands for, once', () => {
    const service = open()
    service.install(installed(siteSearch(), 'search', SITE))
    const settings = settingsOf({ ...DEFAULTS })
    mirrorBuiltins(service, { settings, extensions: noExtensions })
    expect(service.change((rows) => makeDefault(rows, { id: SITE_ENGINE_ID, key: 'search' })).ok).toBe(true)
    expect(settings.writes).toEqual([['search.engine', SITE_ENGINE_ID], ['search.mode', 'web2']])
    expect(defaultOf(service)).toBe(SITE_ENGINE_ID)
    expect(service.change((rows) => makeDefault(rows, { id: EXPLORE, key: 'search' })).ok).toBe(true)
    expect(settings.writes.slice(2)).toEqual([['search.web3Engine', EXPLORE], ['search.mode', 'web3']])
    expect(defaultOf(service)).toBe(EXPLORE)
  })

  it('does not write Settings when the engine that was the default is uninstalled, or turned off', () => {
    const service = open()
    service.install(installed(siteSearch(), 'search', SITE))
    const settings = settingsOf({ ...DEFAULTS, 'search.mode': 'web2', 'search.engine': SITE_ENGINE_ID })
    mirrorBuiltins(service, { settings, extensions: noExtensions })
    expect(defaultOf(service)).toBe(SITE_ENGINE_ID)
    expect(service.uninstall(SITE_ENGINE_ID).ok).toBe(true)
    expect(settings.writes).toEqual([])
    expect(settings.get('search.mode')).toBe('web2')
    expect(defaultOf(service)).toBe(DUCK)
    service.change((rows) => setState(rows, { id: DUCK, key: 'search' }, 'off'))
    expect(settings.writes).toEqual([])
    expect(rowOf(service, DUCK)?.state).toBe('off')
  })

  it('leaves Settings alone when it is not handed a way to write', () => {
    const service = open()
    const { set: _, ...readOnly } = settingsOf({ ...DEFAULTS })
    mirrorBuiltins(service, { settings: readOnly, extensions: noExtensions })
    service.change((rows) => makeDefault(rows, { id: BRAVE, key: 'search' }))
    expect(defaultOf(service)).toBe(EXPLORE)
  })
})

describe('the last engine of a mode', () => {
  /** What the Integrations page sends to switch a row, answered by the domain the page asks. */
  const switching = (service: IntegrationsService) => {
    const domain = integrationsDomain({ service, modules: [], remove: async () => ({ ok: false, reason: 'unknown' }) })
    return async (id: string, state: 'on' | 'off'): Promise<unknown> => await domain.handle({ type: 'setState', id, key: 'search', state }, { page: 'settings', contents: {} as WebContents })
  }
  const WEB2 = SHIPPED_WEB2.map((row) => row.rowId)

  it('is not turned off in the Web3, and the row stays on', async () => {
    const service = open()
    expect(await switching(service)(EXPLORE, 'off')).toEqual({ ok: false, reason: 'last-web3-engine' })
    expect(rowOf(service, EXPLORE)?.state).toBe('on')
    expect(web3EnginesOf(service.entries(), serves).map((engine) => engine.id)).toEqual([EXPLORE])
  })

  it('is not turned off in the Web2 either, whatever order the others went off in, and the Web3 is left alone', async () => {
    const service = open()
    const turn = switching(service)
    for (const id of [...WEB2.slice(1)].reverse()) expect(await turn(id, 'off')).toEqual({ ok: true })
    expect(await turn(WEB2[0] as string, 'off')).toEqual({ ok: false, reason: 'last-web2-engine' })
    expect(web2EnginesOf(service.entries(), serves).map((engine) => engine.id)).toEqual([WEB2[0]])
    expect(await turn(EXPLORE, 'off')).toEqual({ ok: false, reason: 'last-web3-engine' })
    expect(await turn(WEB2[1] as string, 'on')).toEqual({ ok: true })
    expect(await turn(WEB2[0] as string, 'off')).toEqual({ ok: true })
  })

  it('counts a site\'s engine as a Web2 engine that can be the last', async () => {
    const service = open()
    service.install(installed(siteSearch(), 'search', SITE))
    const turn = switching(service)
    for (const id of WEB2) expect(await turn(id, 'off')).toEqual({ ok: true })
    expect(await turn(SITE_ENGINE_ID, 'off')).toEqual({ ok: false, reason: 'last-web2-engine' })
    expect(web2EnginesOf(service.entries(), serves).map((engine) => engine.id)).toEqual([SITE_ENGINE_ID])
  })

  it('moves the choice of a mode to the first engine on when the chosen one is turned off, and keeps what Settings holds', async () => {
    const service = open()
    const choices = { mode: 'web2', web3Engine: EXPLORE, engine: BRAVE }
    expect(chosenRow(service.entries(), choices)?.id).toBe(BRAVE)
    expect(await switching(service)(BRAVE, 'off')).toEqual({ ok: true })
    expect(chosenRow(service.entries(), choices)?.id).toBe(DUCK)
    expect(await switching(service)(DUCK, 'off')).toEqual({ ok: true })
    expect(chosenRow(service.entries(), choices)?.id).toBe(WEB2[1])
  })

  it('moves the Web3 choice the same way', async () => {
    const service = createIntegrationsService({ userData: profile(), privateSession: false, log: () => {} })
    const web3 = (name: string): NewBuiltIn => builtIn(`search-web3-${name}`, 'search', 'search', {
      hosted: { origin: 'https://search.orivon.invalid', declaration: { type: 'search', id: name, name, url: `ipfs://${name}.eth/?q=%s`, mode: 'web3' }, declarationHash: 'a'.repeat(64) }
    })
    service.seedBuiltIns([web3('explore'), web3('other'), builtIn('search-duckduckgo', 'search', 'search')])
    const choices = { mode: 'web3', web3Engine: 'builtin:search-web3-other', engine: DUCK }
    expect(chosenRow(service.entries(), choices)?.id).toBe('builtin:search-web3-other')
    expect(await switching(service)('builtin:search-web3-other', 'off')).toEqual({ ok: true })
    expect(chosenRow(service.entries(), choices)?.id).toBe(EXPLORE)
    expect(await switching(service)(EXPLORE, 'off')).toEqual({ ok: false, reason: 'last-web3-engine' })
  })
})

describe('the choices an earlier profile kept, as ids of rows', () => {
  it('turn the short id of an engine of the browser\'s own into the id of its row, in the mode it is chosen for', () => {
    const entries = open().entries()
    expect(migratedEngineChoices(entries, { web3Engine: 'explore', engine: 'brave' })).toEqual({ web3Engine: EXPLORE, engine: BRAVE })
    expect(migratedEngineChoices(entries, { web3Engine: 'duckduckgo', engine: 'explore' })).toEqual({ web3Engine: '', engine: '' })
  })

  it('leave a row\'s id, a site\'s engine id, the person\'s own address and nothing as they are', () => {
    const entries = open().entries()
    expect(migratedEngineChoices(entries, { web3Engine: EXPLORE, engine: BRAVE })).toEqual({})
    expect(migratedEngineChoices(entries, { web3Engine: '', engine: 'custom' })).toEqual({})
    expect(migratedEngineChoices(entries, { web3Engine: '', engine: SITE_ENGINE_ID })).toEqual({})
  })

  it('empty a short id no engine of the browser\'s own declares, and let a site\'s engine of that id alone', () => {
    const service = open()
    service.install(installed(siteSearch({ id: 'gone' }), 'search', SITE))
    expect(migratedEngineChoices(service.entries(), { web3Engine: 'gone', engine: 'gone' })).toEqual({ web3Engine: '', engine: '' })
  })

  it('are written at the start, before the registry mirrors Settings, so the profile keeps its engines', () => {
    const service = open()
    const settings = settingsOf({ ...DEFAULTS, 'search.mode': 'web2', 'search.web3Engine': 'explore', 'search.engine': 'startpage' })
    mirrorBuiltins(service, { settings, extensions: noExtensions })
    expect(settings.get('search.web3Engine')).toBe(EXPLORE)
    expect(settings.get('search.engine')).toBe(STARTPAGE)
    expect(defaultOf(service)).toBe(STARTPAGE)
  })

  it('keeps an engine that is off as the choice, so it is the default again when it is on', () => {
    const service = open()
    service.change((rows) => setState(rows, { id: BRAVE, key: 'search' }, 'off'))
    const settings = settingsOf({ ...DEFAULTS, 'search.mode': 'web2', 'search.engine': 'brave' })
    mirrorBuiltins(service, { settings, extensions: noExtensions })
    expect(settings.get('search.engine')).toBe(BRAVE)
    service.change((rows) => setState(rows, { id: BRAVE, key: 'search' }, 'on'))
    expect(defaultOf(service)).toBe(BRAVE)
  })
})
