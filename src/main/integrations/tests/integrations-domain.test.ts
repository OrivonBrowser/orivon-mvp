import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WebContents } from 'electron'
import type { Integration } from '../../../contracts/index.js'
import { integrationsDomain } from '../integrations-domain.js'
import type { DomainReply, IntegrationsDomainDeps } from '../integrations-domain.js'
import type { IntegrationHealth } from '../../../integrations/health.js'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import type { NewProblem } from '../../diagnostics/problem-notes.js'
import { integrationNotes } from '../integration-problems.js'
import { createIntegrationsService } from '../integrations-service.js'
import type { IntegrationsService } from '../integrations-service.js'
import { defaultHealth } from '../page-rows.js'
import type { ModuleFacts, PageList } from '../page-rows.js'
import { askEachTimeRow, linkSchemesSource } from '../builtins/link-schemes.js'
import { loadOrderOf, loadingSource } from '../builtins/loading.js'
import { chooseHandler } from '../link-scheme-rows.js'
import { addExtension, addWidget } from '../../../integrations/registry-edit.js'
import { entriesOf } from '../../../integrations/registry-model.js'
import { DEFAULT_LOAD_ORDER } from '../../../protocols/resolution/load-order.js'
import { createPaymentRulesSettings } from '../../payments/payment-rules-settings.js'
import { createPaymentRulesStore } from '../../payments/payment-rules-store.js'
import { builtIn, cryptoDeclaration, grantFor, installed, nodeDeclaration, profile } from './support.js'

const caller = { page: 'settings' as const, contents: {} as WebContents }
const MODULES: readonly ModuleFacts[] = [{ code: 'IPFS_0_1', title: 'IPFS', kind: 'network-node' }]
const quiet = (): void => {}

const IPFS = builtIn('ipfs-node', 'network-node', 'IPFS_0_1')
const SWARM = builtIn('swarm-node', 'network-node', 'IPFS_0_1')
const ENS = builtIn('ens', 'name-resolution', '.eth')
const MINE = nodeDeclaration('mine', ['IPFS_0_1'])

function open (userData = profile(), privateSession = false): IntegrationsService {
  const service = createIntegrationsService({ userData, privateSession, log: quiet })
  service.seedBuiltIns([IPFS, SWARM, ENS])
  return service
}

function domainOver (service: IntegrationsService, extra: Partial<IntegrationsDomainDeps> = {}) {
  const remove: IntegrationsDomainDeps['remove'] = async (id) => {
    const result = service.uninstall(id)
    return result.ok ? { ok: true, bundleReleased: false } : { ok: false, reason: result.reason === 'unknown-entry' ? 'unknown' : result.reason as 'built-in' }
  }
  const domain = integrationsDomain({ service, modules: MODULES, remove, ...extra })
  return async (command: unknown): Promise<unknown> => await domain.handle(command, caller)
}

const pagesOf = (service: IntegrationsService): readonly string[] => integrationsDomain({ service, modules: MODULES, remove: async () => ({ ok: false, reason: 'unknown' }) }).pages

const listOf = async (ask: (command: unknown) => Promise<unknown>): Promise<PageList> => await ask({ type: 'list' }) as PageList
const namesIn = (list: PageList, key: string): string[] => list.rows.filter((row) => row.key === key).map((row) => row.name)
const withMine = (): IntegrationsService => {
  const service = open()
  expect(service.install(installed(MINE, 'IPFS_0_1')).ok).toBe(true)
  return service
}

describe('the integrations domain: what it lists', () => {
  it('says whether this is a private window and which controls the build has', async () => {
    const ask = domainOver(open())
    expect(await ask({ type: 'context' })).toEqual({ isPrivate: false, canAddFromSite: false, canFindOne: false, canFindSource: false, canReportProblem: false })
    const equipped = domainOver(open(), { installFrom: async () => ({ ok: true }), findOne: () => {}, findSource: () => {}, openReport: () => {} })
    expect(await equipped({ type: 'context' })).toEqual({ isPrivate: false, canAddFromSite: true, canFindOne: true, canFindSource: true, canReportProblem: true })
  })

  it('answers the Settings page and no other', () => {
    expect(pagesOf(open())).toEqual(['settings'])
  })

  it('offers no add from a site in a private window, whatever the build has', async () => {
    const ask = domainOver(open(profile(), true), { installFrom: async () => ({ ok: true }) })
    expect(await ask({ type: 'context' })).toMatchObject({ isPrivate: true, canAddFromSite: false })
  })

  it('lists every row in the person\'s order, with its group', async () => {
    const list = await listOf(domainOver(withMine()))
    expect(namesIn(list, 'IPFS_0_1')).toEqual(['IPFS-NODE', 'SWARM-NODE', 'MINE'])
    expect(list.groups.find((group) => group.key === 'IPFS_0_1')).toMatchObject({ heading: 'IPFS · IPFS_0_1', kind: 'ordered', empty: false })
  })

  it('sends the icons main vetted by row id, and none when there are none or the read fails', async () => {
    const service = withMine()
    const id = service.entries().find((row) => !row.builtIn)?.id ?? ''
    const url = 'data:image/png;base64,iVBORw0KGgo='
    const iconsOf = vi.fn(async () => new Map([[id, url]]))
    expect((await listOf(domainOver(service, { iconsOf }))).icons).toEqual({ [id]: url })
    expect(iconsOf).toHaveBeenCalledWith(service.entries())
    expect(await listOf(domainOver(service))).not.toHaveProperty('icons')
    expect(await listOf(domainOver(service, { iconsOf: async () => new Map() }))).not.toHaveProperty('icons')
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const failing = await listOf(domainOver(service, { iconsOf: async () => { throw new Error('disk gone') } }))
    expect(failing).not.toHaveProperty('icons')
    expect(failing.rows.length).toBeGreaterThan(0)
    warn.mockRestore()
  })

  it('marks an installed Crypto or Address list whose tests at install all passed as verified, and nothing else', async () => {
    const service = open()
    const verified = cryptoDeclaration('verified', ['NOSTR_0_1'])
    const refused = cryptoDeclaration('failing', ['NOSTR_0_1'])
    const unchecked = cryptoDeclaration('unchecked', ['NOSTR_0_1'])
    const lists: Integration = { type: 'address-list', id: 'lists', name: 'LISTS', codes: ['ETH_0_1'] }
    const elsewhere = cryptoDeclaration('elsewhere', ['XMR_0_1'])
    for (const declaration of [verified, refused, unchecked, lists]) expect(service.install(installed(declaration, declaration.type === 'crypto' ? 'NOSTR_0_1' : 'ETH_0_1')).ok).toBe(true)
    expect(service.install(installed(elsewhere, 'XMR_0_1')).ok).toBe(true)
    const ran = { at: 1, skipped: 0 }
    // A Crypto for a coin the wallet does not ask it for earns no claim, whatever its tests found.
    service.grants.put(grantFor(elsewhere, undefined, { conformance: { ...ran, ran: 3, passed: 3, answered: 3, failed: [] } }))
    service.grants.put(grantFor(verified, undefined, { conformance: { ...ran, ran: 12, passed: 12, answered: 8, failed: [] } }))
    service.grants.put(grantFor(refused, undefined, { conformance: { ...ran, ran: 12, passed: 9, answered: 6, failed: [{ fn: 'prepare', reason: 'wrong' }] } }))
    service.grants.put(grantFor(lists, undefined, { conformance: { ...ran, ran: 1, passed: 1, answered: 1, failed: [] } }))
    const list = await listOf(domainOver(service))
    expect(list.rows.filter((row) => row.verified === true).map((row) => row.name)).toEqual(['VERIFIED', 'LISTS'])
  })

  it('answers nothing to a command it does not have, and to one that is not an object', async () => {
    const ask = domainOver(open())
    expect(await ask({ type: 'nope' })).toBeUndefined()
    expect(await ask('list')).toBeUndefined()
    expect(await ask(null)).toBeUndefined()
  })
})

describe('the integrations domain: moving and switching', () => {
  it('moves a row to a place in its group', async () => {
    const ask = domainOver(withMine())
    expect(await ask({ type: 'move', id: 'https://site.example#mine', key: 'IPFS_0_1', toIndex: 0 })).toEqual({ ok: true })
    expect(namesIn(await listOf(ask), 'IPFS_0_1')).toEqual(['MINE', 'IPFS-NODE', 'SWARM-NODE'])
  })

  it.each([
    ['a negative place', { toIndex: -1 }],
    ['a fraction', { toIndex: 1.5 }],
    ['a word', { toIndex: 'first' }],
    ['no place', {}],
    ['a place beyond any list', { toIndex: 5000 }]
  ])('refuses a move to %s without changing anything', async (_name, fields) => {
    const ask = domainOver(withMine())
    expect(await ask({ type: 'move', id: 'builtin:ipfs-node', key: 'IPFS_0_1', ...fields })).toEqual({ ok: false, reason: 'invalid-request' })
    expect(namesIn(await listOf(ask), 'IPFS_0_1')).toEqual(['IPFS-NODE', 'SWARM-NODE', 'MINE'])
  })

  it('refuses a row that is not there, and an id or key that is no text', async () => {
    const ask = domainOver(open())
    expect(await ask({ type: 'move', id: 'builtin:nobody', key: 'IPFS_0_1', toIndex: 0 })).toEqual({ ok: false, reason: 'unknown-entry' })
    expect(await ask({ type: 'move', id: 7, key: 'IPFS_0_1', toIndex: 0 })).toEqual({ ok: false, reason: 'invalid-request' })
    expect(await ask({ type: 'move', id: 'builtin:ipfs-node', key: '', toIndex: 0 })).toEqual({ ok: false, reason: 'invalid-request' })
    expect(await ask({ type: 'setState', id: 'x'.repeat(2000), key: 'IPFS_0_1', state: 'on' })).toEqual({ ok: false, reason: 'invalid-request' })
  })

  it('switches a row off and on, and refuses a state the group does not have', async () => {
    const ask = domainOver(open())
    expect(await ask({ type: 'setState', id: 'builtin:ipfs-node', key: 'IPFS_0_1', state: 'off' })).toEqual({ ok: true })
    expect((await listOf(ask)).rows.find((row) => row.id === 'builtin:ipfs-node')).toMatchObject({ state: 'off', health: { status: 'off' } })
    expect(await ask({ type: 'setState', id: 'builtin:ipfs-node', key: 'IPFS_0_1', state: 'idle' })).toEqual({ ok: false, reason: 'wrong-state' })
    expect(await ask({ type: 'setState', id: 'builtin:ipfs-node', key: 'IPFS_0_1', state: 'maybe' })).toEqual({ ok: false, reason: 'invalid-request' })
  })

  it('makes a row the active one of an exclusive group and the default of a key that keeps one, and nothing of an ordered group', async () => {
    const service = open()
    service.seedBuiltIns([IPFS, SWARM, ENS, builtIn('a', 'dashboard', 'dashboard'), builtIn('l1', 'address-list', 'BTC_0_1'), builtIn('l2', 'address-list', 'BTC_0_1')])
    const ask = domainOver(service)
    expect(await ask({ type: 'makeDefault', id: 'builtin:l2', key: 'BTC_0_1' })).toEqual({ ok: true })
    expect((await listOf(ask)).rows.filter((row) => row.key === 'BTC_0_1').map((row) => [row.name, row.isDefault])).toEqual([['L1', false], ['L2', true]])
    expect(await ask({ type: 'makeDefault', id: 'builtin:ipfs-node', key: 'IPFS_0_1' })).toEqual({ ok: false, reason: 'no-default' })
  })

  it('hands an exclusive group to the row asked for and leaves the one that was active idle', async () => {
    const service = open()
    service.seedBuiltIns([builtIn('first', 'dashboard', 'dashboard'), builtIn('second', 'dashboard', 'dashboard')])
    const ask = domainOver(service)
    expect(await ask({ type: 'makeDefault', id: 'builtin:second', key: 'dashboard' })).toEqual({ ok: true })
    expect((await listOf(ask)).rows.filter((row) => row.type === 'dashboard').map((row) => [row.name, row.state])).toEqual([['FIRST', 'idle'], ['SECOND', 'on']])
  })

  it('switches a widget on and off without asking which dashboard a new tab opens, and leaves the dashboard as it is', async () => {
    const service = open()
    service.seedBuiltIns([builtIn('home', 'dashboard', 'dashboard')])
    const widget = { id: 'weather', name: 'Weather', entry: 'weather.html' }
    expect(service.change((rows) => addWidget(rows, { origin: 'https://weather.eth', widget, installedAt: 3 })).ok).toBe(true)
    const useDashboard = vi.fn(async () => ({ ok: true as const }))
    const ask = domainOver(service, { useDashboard })
    const ref = { id: 'https://weather.eth#widget:weather', key: 'widget:weather' }
    expect(await ask({ type: 'setState', ...ref, state: 'off' })).toEqual({ ok: true })
    expect(await ask({ type: 'setState', ...ref, state: 'on' })).toEqual({ ok: true })
    expect(await ask({ type: 'makeDefault', ...ref })).toMatchObject({ ok: false })
    expect(useDashboard).not.toHaveBeenCalled()
    expect((await listOf(ask)).rows.filter((row) => row.type === 'dashboard').map((row) => [row.key, row.state])).toEqual([['dashboard', 'on'], ['widget:weather', 'on']])
  })
})

describe('the integrations domain: choosing an AI agent', () => {
  const helper: Integration = { type: 'ai-agent', id: 'helper', name: 'Helper', entry: 'agent.html', panel: 'panel.html' }
  const second: Integration = { type: 'ai-agent', id: 'second', name: 'Second', entry: 'agent.html', panel: 'panel.html' }
  const SECOND = { id: 'https://other.example#second', key: 'ai-agent' }

  function withTwo (): IntegrationsService {
    const service = open()
    expect(service.install(installed(helper, 'ai-agent')).ok).toBe(true)
    expect(service.install(installed(second, 'ai-agent', 'https://other.example')).ok).toBe(true)
    return service
  }

  it('hands a switch on and a Make default of an agent to the question that asks first, and changes nothing itself', async () => {
    const service = withTwo()
    const useAgent = vi.fn(async () => ({ ok: false as const, reason: 'declined' as const, detail: 'Helper stays as it was: you did not replace it.' }))
    const ask = domainOver(service, { useAgent })
    expect(await ask({ type: 'setState', ...SECOND, state: 'on' })).toEqual({ ok: false, reason: 'declined', detail: 'Helper stays as it was: you did not replace it.' })
    expect(await ask({ type: 'makeDefault', ...SECOND })).toMatchObject({ ok: false, reason: 'declined' })
    expect(useAgent).toHaveBeenCalledTimes(2)
    expect(useAgent).toHaveBeenCalledWith(SECOND, caller)
    expect(entriesOf(service.entries(), 'ai-agent', 'ai-agent').map((row) => [row.name, row.state])).toEqual([['Helper', 'on'], ['Second', 'idle']])
  })

  it('asks nothing to switch an agent off, and chooses one like any exclusive row in a build with no question', async () => {
    const service = withTwo()
    const useAgent = vi.fn(async () => ({ ok: true as const }))
    const ask = domainOver(service, { useAgent })
    expect(await ask({ type: 'setState', id: 'https://site.example#helper', key: 'ai-agent', state: 'off' })).toEqual({ ok: true })
    expect(useAgent).not.toHaveBeenCalled()
    expect(await domainOver(service)({ type: 'makeDefault', ...SECOND })).toEqual({ ok: true })
    expect(entriesOf(service.entries(), 'ai-agent', 'ai-agent').map((row) => [row.name, row.state])).toEqual([['Helper', 'off'], ['Second', 'on']])
  })
})

describe('the integrations domain: a row Orivon turned off', () => {
  const REASON = 'It sent addresses away.'
  const MINE_ID = 'https://site.example#mine'
  const turnedOff = { revocationOf: (entry: { id: string }) => entry.id === MINE_ID ? REASON : undefined }

  it('lists the reason on that row alone', async () => {
    const list = await listOf(domainOver(withMine(), turnedOff))
    expect(list.rows.filter((row) => row.key === 'IPFS_0_1').map((row) => [row.name, row.turnedOff])).toEqual([['IPFS-NODE', undefined], ['SWARM-NODE', undefined], ['MINE', REASON]])
  })

  it('lists no reason when the build has no kill switch', async () => {
    expect((await listOf(domainOver(withMine()))).rows.every((row) => row.turnedOff === undefined)).toBe(true)
  })

  it('refuses to switch it on, ask first or make it the default, and still lets it be switched off', async () => {
    const service = withMine()
    const ask = domainOver(service, turnedOff)
    await ask({ type: 'setState', id: MINE_ID, key: 'IPFS_0_1', state: 'off' })
    expect(await ask({ type: 'setState', id: MINE_ID, key: 'IPFS_0_1', state: 'on' })).toEqual({ ok: false, reason: 'turned-off' })
    expect(await ask({ type: 'setState', id: MINE_ID, key: 'IPFS_0_1', state: 'ask' })).toEqual({ ok: false, reason: 'turned-off' })
    expect(await ask({ type: 'setState', id: MINE_ID, key: 'IPFS_0_1', state: 'off' })).toEqual({ ok: true })
    expect(service.entries().find((entry) => entry.id === MINE_ID)?.state).toBe('off')
  })

  it('refuses to make it the active row of an exclusive group', async () => {
    const service = open()
    service.seedBuiltIns([builtIn('first', 'dashboard', 'dashboard'), builtIn('second', 'dashboard', 'dashboard')])
    const ask = domainOver(service, { revocationOf: (entry) => entry.id === 'builtin:second' ? REASON : undefined })
    expect(await ask({ type: 'makeDefault', id: 'builtin:second', key: 'dashboard' })).toEqual({ ok: false, reason: 'turned-off' })
    expect((await listOf(ask)).rows.filter((row) => row.type === 'dashboard').map((row) => [row.name, row.state, row.turnedOff])).toEqual([['FIRST', 'on', undefined], ['SECOND', 'idle', REASON]])
  })

  it('removes it like any installed integration', async () => {
    const ask = domainOver(withMine(), turnedOff)
    expect(await ask({ type: 'remove', id: MINE_ID })).toEqual({ ok: true })
    expect(namesIn(await listOf(ask), 'IPFS_0_1')).toEqual(['IPFS-NODE', 'SWARM-NODE'])
  })

  it('removes through the install\'s removal, so grants, host and standards go too, and says why it refused', async () => {
    const remove = vi.fn(async () => ({ ok: false as const, reason: 'host-running' as const }))
    const ask = domainOver(withMine(), { remove })
    expect(await ask({ type: 'remove', id: MINE_ID })).toEqual({ ok: false, reason: 'host-running' })
    expect(remove).toHaveBeenCalledWith(MINE_ID)
    const bare = integrationsDomain({ service: withMine(), modules: MODULES })
    expect(await bare.handle({ type: 'remove', id: MINE_ID }, caller)).toEqual({ ok: false, reason: 'unavailable' })
  })

  it('never removes a built-in it turned off', async () => {
    const ask = domainOver(open(), { revocationOf: (entry) => entry.id === 'builtin:ipfs-node' ? REASON : undefined })
    expect(await ask({ type: 'remove', id: 'builtin:ipfs-node' })).toEqual({ ok: false, reason: 'built-in' })
    expect((await listOf(ask)).rows.find((row) => row.id === 'builtin:ipfs-node')?.turnedOff).toBe(REASON)
  })
})

describe('the integrations domain: link schemes', () => {
  const APP = 'https://torrent.example'
  const OTHER = 'https://wallet.example'
  const TORRENT = { type: 'link-scheme' as const, id: 'torrent', name: 'Torrent', schemes: ['magnet'] }
  const rowsOfMagnet = (service: IntegrationsService): string[] => entriesOf(service.entries(), 'link-scheme', 'magnet').map((row) => `${row.name}:${row.state}`)

  function chosenOver (): IntegrationsService {
    const service = open()
    service.seedBuiltIns([askEachTimeRow('magnet')])
    expect(service.install(installed(TORRENT, 'magnet', APP)).ok).toBe(true)
    expect(service.change((entries) => chooseHandler(entries, { scheme: 'magnet', origin: OTHER, name: 'wallet.example', now: 5 })).ok).toBe(true)
    return service
  }

  it('drops the row made to remember a choice once another app is made the default', async () => {
    const service = chosenOver()
    expect(rowsOfMagnet(service)).toEqual(['Ask each time:idle', 'Torrent:idle', 'wallet.example:on'])
    expect(await domainOver(service)({ type: 'makeDefault', id: `${APP}#torrent`, key: 'magnet' })).toEqual({ ok: true })
    expect(rowsOfMagnet(service)).toEqual(['Ask each time:idle', 'Torrent:on'])
  })

  it('goes back to asking each time and forgets an app that was only chosen', async () => {
    const service = chosenOver()
    expect(await domainOver(service)({ type: 'backToBuiltIn', kind: 'link-scheme', key: 'magnet' })).toEqual({ ok: true })
    expect(rowsOfMagnet(service)).toEqual(['Ask each time:on', 'Torrent:idle'])
  })

  it('goes back to the first built-in when two built-ins share the key and the second is active', async () => {
    const service = open()
    service.seedBuiltIns([...linkSchemesSource({ modules: [] }).filter((row) => row.key === 'bitcoin')])
    expect(await domainOver(service)({ type: 'makeDefault', id: 'builtin:ask-bitcoin', key: 'bitcoin' })).toEqual({ ok: true })
    expect(await domainOver(service)({ type: 'backToBuiltIn', kind: 'link-scheme', key: 'bitcoin' })).toEqual({ ok: true })
    expect(entriesOf(service.entries(), 'link-scheme', 'bitcoin').map((row) => `${row.name}:${row.state}`)).toEqual(['Orivon payment sheet (built in):on', 'Ask each time:idle'])
  })
})

describe('the integrations domain: back to the built-in', () => {
  it('turns the built-ins of an ordered group back on', async () => {
    const service = withMine()
    const ask = domainOver(service)
    await ask({ type: 'setState', id: 'builtin:ipfs-node', key: 'IPFS_0_1', state: 'off' })
    expect((await listOf(ask)).groups.find((group) => group.key === 'IPFS_0_1')?.canGoBack).toBe(true)
    expect(await ask({ type: 'backToBuiltIn', kind: 'network-node', key: 'IPFS_0_1' })).toEqual({ ok: true })
    const list = await listOf(ask)
    expect(list.rows.filter((row) => row.key === 'IPFS_0_1').map((row) => row.state)).toEqual(['on', 'on', 'on'])
    expect(list.groups.find((group) => group.key === 'IPFS_0_1')?.canGoBack).toBe(false)
  })

  it('refuses a type that is none and an additive group, which has nothing to go back to', async () => {
    const ask = domainOver(open())
    expect(await ask({ type: 'backToBuiltIn', kind: 'nothing', key: 'x' })).toEqual({ ok: false, reason: 'invalid-request' })
    expect(await ask({ type: 'backToBuiltIn', kind: 'extension', key: 'extension' })).toEqual({ ok: false, reason: 'not-switchable' })
  })
})

describe('the integrations domain: removing', () => {
  it('removes an installed integration and its record, and leaves the built-ins', async () => {
    const userData = profile()
    const service = open(userData)
    service.install(installed(MINE, 'IPFS_0_1'))
    const ask = domainOver(service)
    expect(await ask({ type: 'remove', id: 'https://site.example#mine' })).toEqual({ ok: true })
    expect(namesIn(await listOf(ask), 'IPFS_0_1')).toEqual(['IPFS-NODE', 'SWARM-NODE'])
    expect(JSON.parse(readFileSync(join(userData, 'integrations', 'installed.json'), 'utf8')).entries).toEqual([])
  })

  it('never removes a built-in: the command refuses it and the row stays on the list and on disk', async () => {
    const userData = profile()
    const service = open(userData)
    const ask = domainOver(service)
    await ask({ type: 'setState', id: 'builtin:swarm-node', key: 'IPFS_0_1', state: 'off' })
    expect(await ask({ type: 'remove', id: 'builtin:ipfs-node' })).toEqual({ ok: false, reason: 'built-in' })
    expect(namesIn(await listOf(ask), 'IPFS_0_1')).toContain('IPFS-NODE')
    expect(JSON.parse(readFileSync(join(userData, 'integrations', 'builtins.json'), 'utf8')).entries.map((entry: { id: string }) => entry.id)).toContain('builtin:ipfs-node')
  })

  it('refuses an id that names nothing, and an id that is no text', async () => {
    const ask = domainOver(open())
    expect(await ask({ type: 'remove', id: 'https://nobody.example#none' })).toEqual({ ok: false, reason: 'unknown-entry' })
    expect(await ask({ type: 'remove', id: undefined })).toEqual({ ok: false, reason: 'invalid-request' })
  })
})

describe('the integrations domain: adding from a site', () => {
  it('hands the address, trimmed, to the build\'s installer and answers what it answers', async () => {
    const installFrom = vi.fn(async (): Promise<DomainReply> => ({ ok: false, reason: 'failed', detail: 'This site declares no integrations' }))
    const ask = domainOver(open(), { installFrom })
    expect(await ask({ type: 'installFrom', address: '  https://bisq.eth  ' })).toEqual({ ok: false, reason: 'failed', detail: 'This site declares no integrations' })
    expect(installFrom).toHaveBeenCalledWith('https://bisq.eth', caller)
  })

  it('says it is unavailable when the build has no installer, and checks the address first', async () => {
    const ask = domainOver(open())
    expect(await ask({ type: 'installFrom', address: 'https://bisq.eth' })).toEqual({ ok: false, reason: 'unavailable' })
    expect(await ask({ type: 'installFrom', address: '' })).toEqual({ ok: false, reason: 'invalid-request' })
    expect(await ask({ type: 'installFrom', address: 'x'.repeat(3000) })).toEqual({ ok: false, reason: 'invalid-request' })
  })

  it('refuses in a private window before the installer is asked', async () => {
    const installFrom = vi.fn(async (): Promise<DomainReply> => ({ ok: true }))
    const ask = domainOver(open(profile(), true), { installFrom })
    expect(await ask({ type: 'installFrom', address: 'https://bisq.eth' })).toEqual({ ok: false, reason: 'private-session' })
    expect(installFrom).not.toHaveBeenCalled()
  })

  it('asks the build to find a provider for a code, when it can', async () => {
    const findOne = vi.fn()
    expect(await domainOver(open(), { findOne })({ type: 'findOne', code: 'XMR_0_1' })).toEqual({ ok: true })
    expect(findOne).toHaveBeenCalledWith('XMR_0_1', caller)
    expect(await domainOver(open())({ type: 'findOne', code: 'XMR_0_1' })).toEqual({ ok: false, reason: 'unavailable' })
  })

  it('asks the build to find a source for a record type a site can be loaded from, when it can', async () => {
    const findSource = vi.fn()
    expect(await domainOver(open(), { findSource })({ type: 'findSource', recordType: 'arw' })).toEqual({ ok: true })
    expect(findSource).toHaveBeenCalledWith('arw', caller)
    expect(await domainOver(open())({ type: 'findSource', recordType: 'arw' })).toEqual({ ok: false, reason: 'unavailable' })
  })

  it.each([
    ['a record type that is not one a site loads from', { recordType: 'ddoc' }],
    ['a made-up record type', { recordType: 'nothing' }],
    ['a name off the prototype', { recordType: 'constructor' }],
    ['no record type', {}],
    ['a record type that is not text', { recordType: 7 }],
    ['an empty record type', { recordType: '' }]
  ])('refuses to find a source for %s, and asks the build nothing', async (_, body) => {
    const findSource = vi.fn()
    expect(await domainOver(open(), { findSource })({ type: 'findSource', ...body })).toEqual({ ok: false, reason: 'invalid-request' })
    expect(findSource).not.toHaveBeenCalled()
  })
})

describe('the integrations domain: the setup of an installed Account', () => {
  it('says how many accounts an Account lists, and null where this window offers it no setup', async () => {
    const accounts = vi.fn(async (id: string) => id === 'https://site.example#ledger' ? 2 : null)
    const ask = domainOver(open(), { accountSetup: { accounts, open: () => ({ ok: true }) } })
    expect(await ask({ type: 'setup', id: 'https://site.example#ledger' })).toEqual({ ok: true, accounts: 2 })
    expect(await ask({ type: 'setup', id: 'https://site.example#other' })).toEqual({ ok: true, accounts: null })
    expect(await domainOver(open())({ type: 'setup', id: 'https://site.example#ledger' })).toEqual({ ok: true, accounts: null })
  })

  it('opens the setup for the page that asked, and is unavailable in a build without it', async () => {
    const opened = vi.fn((): DomainReply => ({ ok: true }))
    expect(await domainOver(open(), { accountSetup: { accounts: async () => 0, open: opened } })({ type: 'openSetup', id: 'https://site.example#ledger' })).toEqual({ ok: true })
    expect(opened).toHaveBeenCalledWith('https://site.example#ledger', caller)
    expect(await domainOver(open())({ type: 'openSetup', id: 'https://site.example#ledger' })).toEqual({ ok: false, reason: 'unavailable' })
  })

  it('passes on the refusal of a setup this window does not offer', async () => {
    const ask = domainOver(open(), { accountSetup: { accounts: async () => null, open: () => ({ ok: false, reason: 'unavailable' }) } })
    expect(await ask({ type: 'openSetup', id: 'https://site.example#ledger' })).toEqual({ ok: false, reason: 'unavailable' })
  })

  it.each([['no id', {}], ['an id that is not text', { id: 7 }], ['an empty id', { id: '' }]])('refuses to ask for or open a setup with %s', async (_, body) => {
    const opener = vi.fn((): DomainReply => ({ ok: true }))
    const ask = domainOver(open(), { accountSetup: { accounts: async () => 0, open: opener } })
    expect(await ask({ type: 'setup', ...body })).toEqual({ ok: false, reason: 'invalid-request' })
    expect(await ask({ type: 'openSetup', ...body })).toEqual({ ok: false, reason: 'invalid-request' })
    expect(opener).not.toHaveBeenCalled()
  })
})

describe('the integrations domain: mixing several Web3 Score providers', () => {
  const switchOf = (on: boolean, accepts = true): NonNullable<IntegrationsDomainDeps['scoreMix']> & { now: () => boolean } => {
    const state = { on }
    return { now: () => state.on, get: () => state.on, set: (next) => { if (accepts) state.on = next; return accepts } }
  }

  it('lists whether mixing is on when the build has the switch, and says nothing of it when it has not', async () => {
    expect(await listOf(domainOver(open(), { scoreMix: switchOf(true) }))).toMatchObject({ scoreMix: true })
    expect(await listOf(domainOver(open(), { scoreMix: switchOf(false) }))).toMatchObject({ scoreMix: false })
    expect('scoreMix' in await listOf(domainOver(open()))).toBe(false)
  })

  it('turns mixing on and off, and lists it as it was set', async () => {
    const mixing = switchOf(true)
    const ask = domainOver(open(), { scoreMix: mixing })
    expect(await ask({ type: 'setScoreMix', on: false })).toEqual({ ok: true })
    expect(mixing.now()).toBe(false)
    expect(await listOf(ask)).toMatchObject({ scoreMix: false })
    expect(await ask({ type: 'setScoreMix', on: true })).toEqual({ ok: true })
    expect(mixing.now()).toBe(true)
  })

  it('refuses a value that is not true or false, and changes nothing', async () => {
    const mixing = switchOf(true)
    const ask = domainOver(open(), { scoreMix: mixing })
    for (const on of [undefined, 'false', 0, null, {}]) expect(await ask({ type: 'setScoreMix', on })).toEqual({ ok: false, reason: 'invalid-request' })
    expect(mixing.now()).toBe(true)
  })

  it('says the control is unavailable in a build without the switch, and failed when the setting would not take it', async () => {
    expect(await domainOver(open())({ type: 'setScoreMix', on: false })).toEqual({ ok: false, reason: 'unavailable' })
    expect(await domainOver(open(), { scoreMix: switchOf(true, false) })({ type: 'setScoreMix', on: false })).toEqual({ ok: false, reason: 'failed' })
  })
})

describe('the integrations domain: the switch for AI agents', () => {
  const switchOf = (on: boolean, accepts = true): NonNullable<IntegrationsDomainDeps['agentSwitch']> & { now: () => boolean } => {
    const state = { on }
    return { now: () => state.on, get: () => state.on, set: (next) => { if (accepts) state.on = next; return accepts } }
  }

  it('lists whether AI agents are on when the build has the switch, and says nothing of it when it has not', async () => {
    expect(await listOf(domainOver(open(), { agentSwitch: switchOf(true) }))).toMatchObject({ agentsOn: true })
    expect(await listOf(domainOver(open(), { agentSwitch: switchOf(false) }))).toMatchObject({ agentsOn: false })
    expect('agentsOn' in await listOf(domainOver(open()))).toBe(false)
  })

  it('turns AI agents on and off, and lists them as they were set', async () => {
    const agents = switchOf(false)
    const ask = domainOver(open(), { agentSwitch: agents })
    expect(await ask({ type: 'setAgentsOn', on: true })).toEqual({ ok: true })
    expect(agents.now()).toBe(true)
    expect(await listOf(ask)).toMatchObject({ agentsOn: true })
    expect(await ask({ type: 'setAgentsOn', on: false })).toEqual({ ok: true })
    expect(agents.now()).toBe(false)
  })

  it('refuses a value that is not true or false, and changes nothing', async () => {
    const agents = switchOf(false)
    const ask = domainOver(open(), { agentSwitch: agents })
    for (const on of [undefined, 'true', 1, null, {}]) expect(await ask({ type: 'setAgentsOn', on })).toEqual({ ok: false, reason: 'invalid-request' })
    expect(agents.now()).toBe(false)
  })

  it('says the control is unavailable in a build without the switch, and failed when the setting would not take it', async () => {
    expect(await domainOver(open())({ type: 'setAgentsOn', on: true })).toEqual({ ok: false, reason: 'unavailable' })
    expect(await domainOver(open(), { agentSwitch: switchOf(false, false) })({ type: 'setAgentsOn', on: true })).toEqual({ ok: false, reason: 'failed' })
  })
})

describe('the integrations domain: the rules for each payment type', () => {
  const DIRECT = builtIn('direct-transfer', 'payment', 'payment')
  const OTHER = builtIn('other-payer', 'payment', 'payment')
  const never = { kind: 'never-custodial' }

  function rules (shielding: readonly string[] = [], privateSession = false) {
    const service = createIntegrationsService({ userData: profile(), privateSession, log: quiet })
    service.seedBuiltIns([DIRECT, OTHER])
    const store = createPaymentRulesStore({ path: null })
    const paymentRules = createPaymentRulesSettings({ store, facilitatorIds: () => service.entries().map((row) => row.id), shielding: () => shielding })
    return domainOver(service, { paymentRules })
  }

  it('lists the rules and the protocols a facilitator can shield through, and sets and clears one rule at a time', async () => {
    const ask = rules(['railgun'])
    expect(await ask({ type: 'paymentRules' })).toEqual({ ok: true, rules: { ethereum: [], 'bitcoin-onchain': [], lightning: [] }, shielding: ['railgun'] })
    expect(await ask({ type: 'setPaymentRule', paymentType: 'ethereum', kind: 'never-custodial', rule: never })).toEqual({ ok: true })
    expect(await ask({ type: 'setPaymentRule', paymentType: 'ethereum', kind: 'only-facilitators', rule: { kind: 'only-facilitators', ids: ['builtin:other-payer'] } })).toEqual({ ok: true })
    expect(await ask({ type: 'setPaymentRule', paymentType: 'ethereum', kind: 'always-shield-through', rule: { kind: 'always-shield-through', protocol: 'railgun' } })).toEqual({ ok: true })
    expect(await ask({ type: 'paymentRules' })).toMatchObject({ rules: { ethereum: [never, { kind: 'only-facilitators', ids: ['builtin:other-payer'] }, { kind: 'always-shield-through', protocol: 'railgun' }] } })
    expect(await ask({ type: 'setPaymentRule', paymentType: 'ethereum', kind: 'never-custodial', rule: null })).toEqual({ ok: true })
    expect(await ask({ type: 'paymentRules' })).toMatchObject({ rules: { ethereum: [{ kind: 'only-facilitators' }, { kind: 'always-shield-through' }] } })
  })

  it.each([
    ['a payment type that does not exist', { paymentType: 'monero', kind: 'never-custodial', rule: never }],
    ['a kind that does not exist', { paymentType: 'ethereum', kind: 'always-cheap', rule: never }],
    ['a rule of another kind than the one named', { paymentType: 'ethereum', kind: 'max-fee', rule: never }],
    ['a facilitator that has no row', { paymentType: 'ethereum', kind: 'only-facilitators', rule: { kind: 'only-facilitators', ids: ['builtin:nobody'] } }],
    ['a shielding protocol no facilitator offers', { paymentType: 'ethereum', kind: 'always-shield-through', rule: { kind: 'always-shield-through', protocol: 'railgun' } }],
    ['a fee limit of zero', { paymentType: 'ethereum', kind: 'max-fee', rule: { kind: 'max-fee', limit: '0', unit: 'USD' } }],
    ['no rule field, which is no way to clear one', { paymentType: 'ethereum', kind: 'never-custodial' }]
  ])('refuses %s, and changes nothing', async (_, body) => {
    const ask = rules()
    expect(await ask({ type: 'setPaymentRule', ...body })).toEqual({ ok: false, reason: 'invalid-request' })
    expect(await ask({ type: 'paymentRules' })).toMatchObject({ rules: { ethereum: [], 'bitcoin-onchain': [], lightning: [] } })
  })

  it('sets no rule in a private window, where no payment is made', async () => {
    expect(await rules([], true)({ type: 'setPaymentRule', paymentType: 'ethereum', kind: 'never-custodial', rule: never })).toEqual({ ok: false, reason: 'private-session' })
  })

  it('says the rules are unavailable in a build without them', async () => {
    expect(await domainOver(open())({ type: 'paymentRules' })).toEqual({ ok: false, reason: 'unavailable' })
    expect(await domainOver(open())({ type: 'setPaymentRule', paymentType: 'ethereum', kind: 'never-custodial', rule: never })).toEqual({ ok: false, reason: 'unavailable' })
  })
})

describe('the integrations domain: the block list of each Web3 Score provider', () => {
  const ATTILA = builtIn('attila', 'web3-score', 'web3-score')
  const KANN: Integration = { type: 'web3-score', id: 'kann', name: 'Kann', address: 'https://kann.example/score' }
  const KANN_ID = 'https://site.example#kann'

  /** A registry with two providers, and the switch state a settings key would hold. */
  function providers () {
    const service = open()
    service.seedBuiltIns([ATTILA])
    expect(service.install(installed(KANN, 'web3-score')).ok).toBe(true)
    const off = new Set<string>()
    const notes = new Map<string, string>([['builtin:attila', '1,203 rules']])
    const scoreFilters = {
      isOn: (id: string) => !off.has(id),
      noteOf: (id: string) => notes.get(id),
      set: vi.fn((id: string, on: boolean) => { if (on) off.delete(id); else off.add(id); return true })
    }
    return { service, scoreFilters, off }
  }
  const rowOf = (list: PageList, id: string) => list.rows.find((row) => row.id === id)

  it('lists whether each provider\'s block list is used, with what the browser holds of it, and nothing on any other row', async () => {
    const { service, scoreFilters, off } = providers()
    off.add(KANN_ID)
    const list = await listOf(domainOver(service, { scoreFilters }))
    expect(rowOf(list, 'builtin:attila')).toMatchObject({ blockList: { on: true, note: '1,203 rules' } })
    expect(rowOf(list, KANN_ID)?.blockList).toEqual({ on: false })
    expect(list.rows.filter((row) => row.type !== 'web3-score').some((row) => 'blockList' in row)).toBe(false)
  })

  it('lists no switch in a build without it', async () => {
    const { service } = providers()
    const row = rowOf(await listOf(domainOver(service)), 'builtin:attila')
    expect(row).toBeDefined()
    expect('blockList' in row!).toBe(false)
  })

  it('turns a provider\'s block list off and on, and lists it as it was set', async () => {
    const { service, scoreFilters } = providers()
    const ask = domainOver(service, { scoreFilters })
    expect(await ask({ type: 'setScoreFilter', id: KANN_ID, on: false })).toEqual({ ok: true })
    expect(scoreFilters.set).toHaveBeenCalledWith(KANN_ID, false)
    expect(rowOf(await listOf(ask), KANN_ID)?.blockList?.on).toBe(false)
    expect(await ask({ type: 'setScoreFilter', id: KANN_ID, on: true })).toEqual({ ok: true })
    expect(rowOf(await listOf(ask), KANN_ID)?.blockList?.on).toBe(true)
  })

  it('refuses a request that names no provider\'s row, or a value that is not true or false, and changes nothing', async () => {
    const { service, scoreFilters } = providers()
    const ask = domainOver(service, { scoreFilters })
    for (const body of [{ id: KANN_ID }, { id: KANN_ID, on: 'false' }, { id: '', on: false }, { id: 7, on: false }, { on: false }]) {
      expect(await ask({ type: 'setScoreFilter', ...body })).toEqual({ ok: false, reason: 'invalid-request' })
    }
    expect(await ask({ type: 'setScoreFilter', id: 'builtin:ipfs-node', on: false })).toEqual({ ok: false, reason: 'unknown-entry' })
    expect(await ask({ type: 'setScoreFilter', id: 'https://nobody.example#gone', on: false })).toEqual({ ok: false, reason: 'unknown-entry' })
    expect(scoreFilters.set).not.toHaveBeenCalled()
  })

  it('says the control is unavailable in a build without the switch, and failed when the setting would not take it', async () => {
    const { service, scoreFilters } = providers()
    expect(await domainOver(service)({ type: 'setScoreFilter', id: KANN_ID, on: false })).toEqual({ ok: false, reason: 'unavailable' })
    scoreFilters.set.mockReturnValue(false)
    expect(await domainOver(service, { scoreFilters })({ type: 'setScoreFilter', id: KANN_ID, on: false })).toEqual({ ok: false, reason: 'failed' })
  })
})

describe('the integrations domain: in a private window', () => {
  /** A profile with the built-ins and one installed integration the person allowed there, opened as a private session over a copy. */
  function privateOver (): { ask: (command: unknown) => Promise<unknown>, userData: string } {
    const userData = profile()
    const normal = open(userData)
    normal.install(installed(MINE, 'IPFS_0_1'))
    normal.setPrivateWindows('https://site.example#mine', true)
    return { ask: domainOver(open(userData, true)), userData }
  }

  it('lists the built-ins and the integration that was let in', async () => {
    const { ask } = privateOver()
    expect(namesIn(await listOf(ask), 'IPFS_0_1')).toEqual(['IPFS-NODE', 'SWARM-NODE', 'MINE'])
  })

  it('refuses to remove, and keeps order and state changes in memory only', async () => {
    const { ask, userData } = privateOver()
    const before = readFileSync(join(userData, 'integrations', 'installed.json'), 'utf8')
    expect(await ask({ type: 'remove', id: 'https://site.example#mine' })).toEqual({ ok: false, reason: 'private-session' })
    expect(await ask({ type: 'move', id: 'https://site.example#mine', key: 'IPFS_0_1', toIndex: 0 })).toEqual({ ok: true })
    expect(await ask({ type: 'setState', id: 'builtin:ipfs-node', key: 'IPFS_0_1', state: 'off' })).toEqual({ ok: true })
    const list = await listOf(ask)
    expect(namesIn(list, 'IPFS_0_1')).toEqual(['MINE', 'IPFS-NODE', 'SWARM-NODE'])
    expect(list.rows.find((row) => row.id === 'builtin:ipfs-node')?.state).toBe('off')
    expect(readFileSync(join(userData, 'integrations', 'installed.json'), 'utf8')).toBe(before)
  })
})

describe('the integrations domain: the load order', () => {
  const seededLoading = (): IntegrationsService => {
    const service = createIntegrationsService({ userData: profile(), privateSession: false, log: quiet })
    service.seedBuiltIns(loadingSource())
    return service
  }
  const idsOf = (service: IntegrationsService): string[] => loadOrderOf(service.entries()).map((row) => row.id)

  it('moves a row to a place among all the rows, whatever their record types', async () => {
    const service = seededLoading()
    const ask = domainOver(service)
    expect(await ask({ type: 'moveInList', id: 'builtin:load-https', key: 'https', toIndex: 1 })).toEqual({ ok: true })
    expect(idsOf(service)).toEqual(['owner', 'https', 'ipfs-node', 'swarm-node', 'ethfs', 'ipfs-gateways', 'http'])
  })

  it('refuses a place that is no place, a row that is not there, and an id or key that is no text', async () => {
    const service = seededLoading()
    const ask = domainOver(service)
    expect(await ask({ type: 'moveInList', id: 'builtin:load-https', key: 'https', toIndex: -1 })).toEqual({ ok: false, reason: 'invalid-request' })
    expect(await ask({ type: 'moveInList', id: 'builtin:load-https', key: 'https', toIndex: 1.5 })).toEqual({ ok: false, reason: 'invalid-request' })
    expect(await ask({ type: 'moveInList', id: 'builtin:load-nope', key: 'https', toIndex: 0 })).toEqual({ ok: false, reason: 'unknown-entry' })
    expect(await ask({ type: 'moveInList', id: 7, key: 'https', toIndex: 0 })).toEqual({ ok: false, reason: 'invalid-request' })
    expect(idsOf(service)).toEqual(DEFAULT_LOAD_ORDER.map((row) => row.id))
  })

  it('refuses a place among the rows of a type that is ordered key by key', async () => {
    const service = open()
    expect(await domainOver(service)({ type: 'moveInList', id: 'builtin:ipfs-node', key: 'IPFS_0_1', toIndex: 1 })).toEqual({ ok: false, reason: 'not-switchable' })
  })

  it('arranges the rows it names in the modes it gives them, and puts them in the places the named rows held, and leaves the others where they are', async () => {
    const service = seededLoading()
    const ask = domainOver(service)
    const rows = [{ id: 'http', mode: 'on' }, { id: 'owner', mode: 'on' }, { id: 'ipfs-node', mode: 'ask' }]
    expect(await ask({ type: 'arrangeLoading', rows })).toEqual({ ok: true })
    expect(loadOrderOf(service.entries())).toEqual([{ id: 'http', mode: 'on' }, { id: 'owner', mode: 'on' }, { id: 'swarm-node', mode: 'on' }, { id: 'ethfs', mode: 'on' }, { id: 'ipfs-gateways', mode: 'ask' }, { id: 'https', mode: 'on' }, { id: 'ipfs-node', mode: 'ask' }])
  })

  it('refuses to arrange a row that is not there, a mode its row does not allow, and a request that is no list of rows', async () => {
    const service = seededLoading()
    const ask = domainOver(service)
    expect(await ask({ type: 'arrangeLoading', rows: [{ id: 'torrent', mode: 'on' }] })).toEqual({ ok: false, reason: 'unknown-entry' })
    expect(await ask({ type: 'arrangeLoading', rows: [{ id: 'owner', mode: 'ask' }] })).toEqual({ ok: false, reason: 'wrong-state' })
    for (const rows of [undefined, [], 'owner:on', [{ id: 'owner' }], [{ id: 'owner', mode: 'maybe' }], [{ id: 'owner', mode: 'on' }, { id: 'owner', mode: 'off' }]]) {
      expect(await ask({ type: 'arrangeLoading', rows })).toEqual({ ok: false, reason: 'invalid-request' })
    }
    expect(loadOrderOf(service.entries())).toEqual(DEFAULT_LOAD_ORDER)
  })

  it('does not let the owner row be asked about, and lets every other row be', async () => {
    const service = seededLoading()
    const ask = domainOver(service)
    expect(await ask({ type: 'setState', id: 'builtin:load-owner', key: 'contenthash', state: 'ask' })).toEqual({ ok: false, reason: 'wrong-state' })
    expect(await ask({ type: 'setState', id: 'builtin:load-https', key: 'https', state: 'ask' })).toEqual({ ok: true })
    expect(loadOrderOf(service.entries()).find((row) => row.id === 'https')?.mode).toBe('ask')
  })

  it('changes the order of a private window for that window alone', async () => {
    const dir = profile()
    const normal = createIntegrationsService({ userData: dir, privateSession: false, log: quiet })
    normal.seedBuiltIns(loadingSource())
    const privateWindow = createIntegrationsService({ userData: dir, privateSession: true, log: quiet })
    privateWindow.seedBuiltIns(loadingSource())
    expect(await domainOver(privateWindow)({ type: 'moveInList', id: 'builtin:load-https', key: 'https', toIndex: 0 })).toEqual({ ok: true })
    expect(loadOrderOf(privateWindow.entries())[0]?.id).toBe('https')
    expect(loadOrderOf(normal.entries())).toEqual(DEFAULT_LOAD_ORDER)
  })
})

describe('the integrations domain: the row of an installed extension', () => {
  const ID = 'a'.repeat(32)
  const ROW = { id: `chrome-extension://${ID}`, key: 'extension' }
  const withExtension = () => {
    const service = open()
    expect(service.change((rows) => addExtension(rows, { id: ID, name: 'Notes', uses: [], installedAt: 1 })).ok).toBe(true)
    return service
  }

  it('switches and removes the extension itself, leaving the row to follow it', async () => {
    const setEnabled = vi.fn(async () => {})
    const uninstall = vi.fn(async () => {})
    const ask = domainOver(withExtension(), { extensions: { setEnabled, uninstall } })
    expect(await ask({ type: 'setState', ...ROW, state: 'off' })).toEqual({ ok: true })
    expect(setEnabled).toHaveBeenCalledWith(ID, false)
    expect(await ask({ type: 'setState', ...ROW, state: 'ask' })).toEqual({ ok: false, reason: 'wrong-state' })
    expect(await ask({ type: 'remove', id: ROW.id })).toEqual({ ok: true })
    expect(uninstall).toHaveBeenCalledWith(ID)
  })

  it('does not set the private-windows switch of an extension row', async () => {
    const ask = domainOver(withExtension(), { extensions: { setEnabled: async () => {}, uninstall: async () => {} } })
    expect(await ask({ type: 'setPrivateWindows', id: ROW.id, allowed: true })).toEqual({ ok: false, reason: 'wrong-state' })
  })
})

describe('the integrations domain: a report about an integration that failed', () => {
  const MINE_ID = 'https://site.example#mine'
  const FAILING: IntegrationHealth = { status: 'failing', reason: 'did not answer 3 times', since: 1_700_000_000_000, strikes: 3 }
  const NOT_STARTED: IntegrationHealth = { status: 'needs-setup', reason: 'Could not start in the background', startFailed: true }
  const health = new Map<string, IntegrationHealth>()
  let noted: NewProblem[] = []

  beforeEach(() => {
    health.clear()
    noted = []
    integrationNotes.clear()
    setProblemNoter((problem) => { noted.push(problem); return String(noted.length).padStart(16, '0') })
  })
  afterEach(() => {
    setProblemNoter(() => undefined)
    integrationNotes.clear()
  })

  function reporting (extra: Partial<IntegrationsDomainDeps> = {}) {
    const opened: Array<[string, unknown]> = []
    const ask = domainOver(withMine(), { healthOf: (entry) => health.get(entry.id) ?? defaultHealth(entry), openReport: (path, who) => { opened.push([path, who]) }, now: () => 1_000_000, ...extra })
    return { ask, opened }
  }

  it('notes a failing integration in words that name no site, and opens the report at its note', async () => {
    health.set(MINE_ID, FAILING)
    const { ask, opened } = reporting()
    expect(await ask({ type: 'reportProblem', id: MINE_ID })).toEqual({ ok: true })
    expect(noted).toHaveLength(1)
    expect(noted[0]).toMatchObject({ area: 'integration', summary: 'An integration you installed (network node): Failing.', code: 'failing' })
    expect(noted[0]?.detail).toContain(MINE_ID)
    expect(opened).toEqual([['/problem/0000000000000001', caller]])
  })

  it('names a built-in that failed by its own name, and does the same for one Orivon could not start', async () => {
    health.set('builtin:ens', NOT_STARTED)
    const { ask, opened } = reporting()
    expect(await ask({ type: 'reportProblem', id: 'builtin:ens' })).toEqual({ ok: true })
    expect(noted[0]).toMatchObject({ summary: 'ENS: Could not start.', code: 'not-started' })
    expect(opened).toHaveLength(1)
  })

  it('shares the note with the popup: a failure noted there is not noted again by a press here, and a press does not note it twice', async () => {
    health.set(MINE_ID, FAILING)
    integrationNotes.sync([{ id: MINE_ID, name: 'MINE', typeWords: 'network node', health: FAILING }], 999_000)
    const { ask, opened } = reporting()
    await ask({ type: 'reportProblem', id: MINE_ID })
    await ask({ type: 'reportProblem', id: MINE_ID })
    expect(noted).toHaveLength(1)
    expect(opened.map(([path]) => path)).toEqual(['/problem/0000000000000001', '/problem/0000000000000001'])
    expect(integrationNotes.reportPath(MINE_ID)).toBe('/problem/0000000000000001')
  })

  it('opens the plain report form when diagnostics took no note', async () => {
    health.set(MINE_ID, FAILING)
    setProblemNoter(() => undefined)
    const { ask, opened } = reporting()
    expect(await ask({ type: 'reportProblem', id: MINE_ID })).toEqual({ ok: true })
    expect(opened).toEqual([['/', caller]])
  })

  it('opens nothing for an integration that works, starts, waits for the person or is off, and notes nothing', async () => {
    const { ask, opened } = reporting()
    for (const waiting of [{ status: 'working' }, { status: 'starting' }, { status: 'needs-setup', reason: 'no node' }, { status: 'needs-ok', reason: 'new publisher' }, { status: 'off' }] as const) {
      health.set(MINE_ID, waiting)
      expect(await ask({ type: 'reportProblem', id: MINE_ID })).toEqual({ ok: false, reason: 'wrong-state' })
    }
    expect(opened).toEqual([])
    expect(noted).toEqual([])
  })

  it('opens nothing for an integration that is not there, or one Orivon turned off', async () => {
    health.set(MINE_ID, FAILING)
    const { ask, opened } = reporting()
    expect(await ask({ type: 'reportProblem', id: 'https://gone.example#x' })).toEqual({ ok: false, reason: 'unknown-entry' })
    const switchedOff = reporting({ revocationOf: (entry) => entry.id === MINE_ID ? 'It sent addresses away.' : undefined })
    expect(await switchedOff.ask({ type: 'reportProblem', id: MINE_ID })).toEqual({ ok: false, reason: 'wrong-state' })
    expect(opened).toEqual([])
    expect(switchedOff.opened).toEqual([])
    expect(noted).toEqual([])
  })

  it.each([
    ['no id', {}],
    ['an id that is not text', { id: 7 }],
    ['an empty id', { id: '' }],
    ['an id past the longest the registry takes', { id: 'x'.repeat(1025) }],
    ['a note id in place of a row', { id: '0000000000000001', problemId: '0000000000000001' }]
  ])('refuses %s, and opens nothing', async (_, body) => {
    health.set(MINE_ID, FAILING)
    const { ask, opened } = reporting()
    expect(await ask({ type: 'reportProblem', ...body })).toMatchObject({ ok: false })
    expect(opened).toEqual([])
    expect(noted).toEqual([])
  })

  it('cannot be done in a build with no way to open the report', async () => {
    health.set(MINE_ID, FAILING)
    const ask = domainOver(withMine(), { healthOf: (entry) => health.get(entry.id) ?? defaultHealth(entry) })
    expect(await ask({ type: 'reportProblem', id: MINE_ID })).toEqual({ ok: false, reason: 'unavailable' })
    expect(noted).toEqual([])
  })
})
