import { describe, expect, it } from 'vitest'
import type { WebContents } from 'electron'
import type { Integration } from '../../../contracts/index.js'
import { makeDefault, move, setState } from '../../../integrations/registry-edit.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import { ipfsClaims } from '../../../packages/ipfs/integration/tests/host-world.test-helpers.js'
import { WEB3_DECLARATION, WEB3_ORIGIN, WEB3_ROW_ID } from '../../../packages/web3/integration/declaration.js'
import { SEARCH_ENGINES, SEARCH_SITE, rowOf as engineRow, searchPacketRows } from '../../../packages/search/main/tests/engine-rows.js'
import { chosenInRegistry, chosenRow, defaultRowId, engineSourceOver, enginesSignature, migratedEngineChoices, searchFactsOf, servedBy, servedOver, settingsFor, web2EnginesOf, web3EnginesOf } from '../builtins/search.js'
import { integrationsDomain } from '../integrations-domain.js'
import { createIntegrationsService } from '../integrations-service.js'
import type { IntegrationsService } from '../integrations-service.js'
import { mirrorBuiltins, seedBuiltins } from '../seed-builtins.js'
import type { MirrorSources } from '../seed-builtins.js'
import { installIpfsPacket } from './ipfs-packet.test-helpers.js'
import { installed, profile } from './support.js'

const SEARCH = engineRow('orivon-search')
const EXPLORE = engineRow('explore')
const DUCK = engineRow('duckduckgo')
const BRAVE = engineRow('brave')
const STARTPAGE = engineRow('startpage')
const SHIPPED_WEB2 = SEARCH_ENGINES.filter((declaration) => declaration.mode !== 'web3')
/** The schemes served once the IPFS package is installed: https and the two its reader claims. */
const serves = servedBy(new Set(ipfsClaims().map((claim) => claim.scheme)))

const SITE = 'https://site.example'
const SITE_ENGINE_ID = `${SITE}#search`
const siteSearch = (over: Record<string, unknown> = {}): Integration =>
  ({ type: 'search', id: 'search', name: 'Site search', url: 'https://search.example/?q=%s', suggest: 'https://search.example/suggest?q=%s', ...over }) as Integration

const open = (): IntegrationsService => {
  const service = createIntegrationsService({ userData: profile(), privateSession: false, log: () => {} })
  seedBuiltins(service, { modules: OFFICIAL_MODULES })
  installIpfsPacket(service)
  for (const row of searchPacketRows()) service.install(row)
  return service
}
/** The sites a build pre-installs, as the choices are read against them: the search package's, which adds every engine. */
const LISTED = [{ origin: SEARCH_SITE, ids: SEARCH_ENGINES.map((declaration) => declaration.id) }]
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
const DEFAULTS = { 'search.mode': 'web3', 'search.web3Engine': EXPLORE, 'search.engine': DUCK, 'network.route.kind': 'nym' }

describe('the engines the browser comes with, once the package\'s site is added', () => {
  it('are one row for each engine, the Web3 ones first, all of the type search under one key and held by one site', () => {
    const rows = open().entries().filter((row) => row.type === 'search')
    expect(rows.map((row) => row.name)).toEqual(['Orivon Search', 'Explore', ...SHIPPED_WEB2.map((declaration) => declaration.name)])
    expect(rows.every((row) => !row.builtIn && row.key === 'search' && row.origin === SEARCH_SITE)).toBe(true)
    expect(new Set(rows.map((row) => row.id)).size).toBe(rows.length)
  })

  it('make the first row the default, and open every engine', () => {
    const service = open()
    expect(defaultOf(service)).toBe(SEARCH)
    expect(web3EnginesOf(service.entries(), serves).map((engine) => engine.id)).toEqual([SEARCH, EXPLORE])
    expect(web2EnginesOf(service.entries(), serves).map((engine) => engine.id)).toEqual(SHIPPED_WEB2.map((declaration) => engineRow(declaration.id)))
  })

  it('read their mode from the declaration, as any site\'s engine\'s is: a copy of a declaration installed from another site is the same engine under its own id', () => {
    const service = open()
    for (const declaration of SEARCH_ENGINES) {
      const copy = installed({ ...declaration, id: 'copy' } as Integration, 'search', SITE)
      expect(service.install(copy).ok, declaration.id).toBe(true)
      const open2 = [...web2EnginesOf(service.entries(), serves), ...web3EnginesOf(service.entries(), serves)]
      const [own] = open2.filter((engine) => engine.id === engineRow(declaration.id))
      const [alike] = open2.filter((engine) => engine.id === `${SITE}#copy`)
      const { id: _a, origin: _b, ...sharedOwn } = own ?? {}
      const { id: _d, origin: _e, ...sharedCopy } = alike ?? {}
      expect(sharedCopy, declaration.id).toEqual(sharedOwn)
      expect(alike?.origin).toBe(SITE)
      expect(own?.origin).toBe(SEARCH_SITE)
      service.uninstall(`${SITE}#copy`)
    }
  })

  it('are drawn with the icon vetted for them, and with none while there is none', () => {
    const service = open()
    const icons = new Map([[SEARCH, 'data:image/svg+xml;base64,AAAA']])
    expect(web3EnginesOf(service.entries(), serves, icons)[0]?.iconUrl).toBe('data:image/svg+xml;base64,AAAA')
    expect(web2EnginesOf(service.entries(), serves, icons).every((engine) => engine.iconUrl === undefined)).toBe(true)
    expect(web3EnginesOf(service.entries(), serves)[0]?.iconUrl).toBeUndefined()
    expect(engineSourceOver(() => service.entries(), () => undefined, () => icons).web3()[0]?.iconUrl).toBe('data:image/svg+xml;base64,AAAA')
  })

  it('are listed only while their address\'s scheme is served: https, a protocol built in, or a scheme an installed protocol claims', () => {
    const service = open()
    expect(servedOver(service.entries(), () => undefined)('web3')).toBe(false)
    expect(service.install(installed(WEB3_DECLARATION, 'web3', WEB3_ORIGIN)).ok).toBe(true)
    const web3 = service.entries().find((row) => row.id === WEB3_ROW_ID)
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
    expect(engines.slice(0, -1).every((engine) => engine.origin === SEARCH_SITE)).toBe(true)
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
    expect(enginesSignature(service.entries(), serves, new Map([[BRAVE, 'data:image/svg+xml;base64,AAAA']]))).not.toBe(before)
    service.install(installed(siteSearch(), 'search', SITE))
    expect(enginesSignature(service.entries(), serves)).not.toBe(before)
  })
})

describe('what the Integrations page is told of a search row', () => {
  it('names the mode, the id Settings keeps (its row\'s) and the address of each engine the browser comes with', () => {
    const service = open()
    const facts = (id: string) => searchFactsOf(rowOf(service, id) as IntegrationEntry, serves)
    for (const declaration of SEARCH_ENGINES) expect(facts(engineRow(declaration.id))).toEqual({ mode: declaration.mode ?? 'web2', engine: engineRow(declaration.id), address: declaration.url })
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
    mirrorBuiltins(service, { settings })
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
    mirrorBuiltins(service, { settings })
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
    mirrorBuiltins(service, { settings })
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
    mirrorBuiltins(service, { settings: readOnly })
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
  const WEB2 = SHIPPED_WEB2.map((declaration) => engineRow(declaration.id))

  it('is not turned off in the Web3, and the row stays on', async () => {
    const service = open()
    expect(await switching(service)(SEARCH, 'off')).toEqual({ ok: true })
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
    expect(await turn(EXPLORE, 'off')).toEqual({ ok: true })
    expect(await turn(SEARCH, 'off')).toEqual({ ok: false, reason: 'last-web3-engine' })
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
    const service = open()
    const other = engineRow('other')
    service.install(installed({ type: 'search', id: 'other', name: 'other', url: 'ipfs://other.eth/?q=%s', mode: 'web3' } as Integration, 'search', SEARCH_SITE))
    const choices = { mode: 'web3', web3Engine: other, engine: DUCK }
    expect(chosenRow(service.entries(), choices)?.id).toBe(other)
    expect(await switching(service)(other, 'off')).toEqual({ ok: true })
    expect(chosenRow(service.entries(), choices)?.id).toBe(SEARCH)
    expect(await switching(service)(SEARCH, 'off')).toEqual({ ok: true })
    expect(chosenRow(service.entries(), choices)?.id).toBe(EXPLORE)
    expect(await switching(service)(EXPLORE, 'off')).toEqual({ ok: false, reason: 'last-web3-engine' })
  })
})

describe('the choices an earlier profile kept, as ids of rows', () => {
  it('turn the short id of an engine a site the build adds declares into the id its row has once added, from the list and not from the rows', () => {
    expect(migratedEngineChoices({ web3Engine: 'explore', engine: 'brave' }, LISTED)).toEqual({ web3Engine: EXPLORE, engine: BRAVE })
    expect(migratedEngineChoices({ web3Engine: '', engine: 'google' }, LISTED)).toEqual({ engine: engineRow('google') })
    expect(migratedEngineChoices({ web3Engine: 'explore', engine: 'brave' }, [{ origin: 'https://other.example', ids: ['explore', 'brave'] }, ...LISTED])).toEqual({ web3Engine: 'https://other.example#explore', engine: 'https://other.example#brave' })
  })

  it('leave a row\'s id, a site\'s engine id, the person\'s own address and nothing as they are', () => {
    expect(migratedEngineChoices({ web3Engine: EXPLORE, engine: BRAVE }, LISTED)).toEqual({})
    expect(migratedEngineChoices({ web3Engine: '', engine: 'custom' }, LISTED)).toEqual({})
    expect(migratedEngineChoices({ web3Engine: '', engine: SITE_ENGINE_ID }, LISTED)).toEqual({})
    expect(migratedEngineChoices({ web3Engine: '', engine: '' }, LISTED)).toEqual({})
  })

  it('empty a short id no site the build adds declares', () => {
    expect(migratedEngineChoices({ web3Engine: 'gone', engine: 'gone' }, LISTED)).toEqual({ web3Engine: '', engine: '' })
    expect(migratedEngineChoices({ web3Engine: 'explore', engine: 'brave' }, [])).toEqual({ web3Engine: '', engine: '' })
  })

  it('are written at the start, before the registry mirrors Settings, so the profile keeps its engines', () => {
    const service = open()
    const settings = settingsOf({ ...DEFAULTS, 'search.mode': 'web2', 'search.web3Engine': 'explore', 'search.engine': 'startpage' })
    mirrorBuiltins(service, { settings, preinstalled: LISTED })
    expect(settings.get('search.web3Engine')).toBe(EXPLORE)
    expect(settings.get('search.engine')).toBe(STARTPAGE)
    expect(defaultOf(service)).toBe(STARTPAGE)
  })

  it('hold on a start where the rows are not there yet, and the engine comes back as the default once they are', () => {
    const service = createIntegrationsService({ userData: profile(), privateSession: false, log: () => {} })
    seedBuiltins(service, { modules: OFFICIAL_MODULES })
    const settings = settingsOf({ ...DEFAULTS, 'search.mode': 'web2', 'search.web3Engine': 'explore', 'search.engine': 'startpage' })
    mirrorBuiltins(service, { settings, preinstalled: LISTED })
    expect(settings.get('search.engine')).toBe(STARTPAGE)
    expect(settings.get('search.web3Engine')).toBe(EXPLORE)
    for (const row of searchPacketRows()) service.install(row)
    expect(defaultOf(service)).toBe(STARTPAGE)
  })

  it('are left as they are when no list of the build\'s sites was handed over', () => {
    const service = open()
    const settings = settingsOf({ ...DEFAULTS, 'search.mode': 'web2', 'search.web3Engine': 'explore', 'search.engine': 'startpage' })
    mirrorBuiltins(service, { settings })
    expect(settings.get('search.engine')).toBe('startpage')
    expect(settings.writes).toEqual([])
  })

  it('keeps an engine that is off as the choice, so it is the default again when it is on', () => {
    const service = open()
    service.change((rows) => setState(rows, { id: BRAVE, key: 'search' }, 'off'))
    const settings = settingsOf({ ...DEFAULTS, 'search.mode': 'web2', 'search.engine': 'brave' })
    mirrorBuiltins(service, { settings, preinstalled: LISTED })
    expect(settings.get('search.engine')).toBe(BRAVE)
    service.change((rows) => setState(rows, { id: BRAVE, key: 'search' }, 'on'))
    expect(defaultOf(service)).toBe(BRAVE)
  })
})
