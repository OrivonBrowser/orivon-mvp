import { describe, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { move, remove, removeIntegration, setState } from '../../../integrations/registry-edit.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import { DEFAULT_LOAD_ORDER, encodeLoadOrder, setMode } from '../../../protocols/resolution/load-order.js'
import type { LoadRow } from '../../../protocols/resolution/load-order.js'
import { describeBuiltins } from '../builtins/index.js'
import type { BuiltinEnv } from '../builtins/index.js'
import { UBLOCK_EXTENSION_ID, UBLOCK_ID } from '../builtins/extensions.js'
import { HELIOS_ID, IPFS_NODE_ID } from '../builtins/network-nodes.js'
import { ENS_ID } from '../builtins/name-resolution.js'
import { NYM_ID, SOCKS5_ID } from '../builtins/tunnels.js'
import { createIntegrationsService } from '../integrations-service.js'
import type { IntegrationsService } from '../integrations-service.js'
import { mirrorBuiltins, seedBuiltins } from '../seed-builtins.js'
import type { MirrorSources } from '../seed-builtins.js'
import { installed, profile } from './support.js'

interface Extension { id: string, enabled: boolean }

/** The sources the mirrors read, with the means to change them and to say so. */
function sourcesOf (settings: Record<string, unknown>, extensions: Extension[]): MirrorSources & { set: (key: string, value: unknown) => void, changed: () => void } {
  const settingListeners = new Set<(change: { key: string }) => void>()
  const extensionListeners = new Set<() => void>()
  return {
    settings: { get: (key) => settings[key], onChange: (listener) => { settingListeners.add(listener); return () => { settingListeners.delete(listener) } } },
    extensions: { list: () => extensions, onChange: (listener) => { extensionListeners.add(listener); return () => { extensionListeners.delete(listener) } } },
    set: (key, value) => { settings[key] = value; for (const listener of [...settingListeners]) listener({ key }) },
    changed: () => { for (const listener of [...extensionListeners]) listener() }
  }
}

const envOf = (): BuiltinEnv => ({ modules: OFFICIAL_MODULES })
const open = (userData: string, privateSession = false): IntegrationsService => createIntegrationsService({ userData, privateSession, log: () => {} })
const entry = (service: IntegrationsService, id: string, key?: string): IntegrationEntry | undefined => service.entries().find((row) => row.id === id && (key === undefined || row.key === key))
const stateOf = (service: IntegrationsService, id: string): string | undefined => entry(service, id)?.state
const order = (service: IntegrationsService, type: IntegrationEntry['type'], key: string): string[] => service.entries().filter((row) => row.type === type && row.key === key).sort((a, b) => a.order - b.order).map((row) => row.id)
const TUNNEL: Integration = { type: 'tunnel', id: 'mytunnel', name: 'My tunnel', kinds: ['tcp'] }

describe('seeding the built-ins', () => {
  it('registers every row this build ships once, and seeding again changes nothing and tells nobody', () => {
    const service = open(profile())
    let heard = 0
    service.onChange(() => { heard += 1 })
    const env = envOf()
    seedBuiltins(service, env)
    const ids = service.entries().map((row) => row.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(service.entries().every((row) => row.builtIn)).toBe(true)
    expect(ids).toEqual(expect.arrayContaining([IPFS_NODE_ID, 'builtin:swarm-node', HELIOS_ID, ENS_ID, NYM_ID, SOCKS5_ID, 'builtin:newtab', UBLOCK_ID, 'builtin:std-ETH_NET_0_1', 'builtin:load-owner']))
    expect(ids.filter((id) => id.startsWith('builtin:std-'))).toHaveLength(OFFICIAL_MODULES.length)
    expect(stateOf(service, NYM_ID)).toBe('on')
    expect(stateOf(service, SOCKS5_ID)).toBe('idle')
    expect(entry(service, ENS_ID)).toMatchObject({ type: 'name-resolution', key: '.eth', provides: ['NAMES_0_1'], uses: [{ code: 'ETH_NET_0_1_READONLY' }] })
    // The light client answers the whole code, its broadcast group included, as well as the read profile.
    expect(entry(service, HELIOS_ID)).toMatchObject({ type: 'network-node', key: 'ETH_NET_0_1_READONLY', provides: ['ETH_NET_0_1_READONLY', 'ETH_NET_0_1'] })
    expect(heard).toBe(1)
    seedBuiltins(service, env)
    expect(heard).toBe(1)
  })

  it('keeps the person\'s order and switches across a restart, and describes the same rows each time', () => {
    const userData = profile()
    const first = open(userData)
    seedBuiltins(first, envOf())
    first.change((rows) => setState(rows, { id: IPFS_NODE_ID, key: 'IPFS_0_1' }, 'off'))
    first.change((rows) => move(rows, { id: 'builtin:std-SWARM_0_1', key: 'standard' }, 0))

    const second = open(userData)
    seedBuiltins(second, envOf())
    expect(stateOf(second, IPFS_NODE_ID)).toBe('off')
    expect(second.entries().find((row) => row.id === 'builtin:std-SWARM_0_1')?.order).toBe(0)
    expect(describeBuiltins(envOf())).toEqual(describeBuiltins(envOf()))
  })

  it('survives every way a row can be removed, and a revocation-list entry turns one off at most', () => {
    const userData = profile()
    const service = open(userData)
    seedBuiltins(service, envOf())
    const before = service.entries().length
    const ens = { id: ENS_ID, key: '.eth' }
    expect(service.change((rows) => remove(rows, ens))).toEqual({ ok: false, reason: 'built-in' })
    expect(service.change((rows) => removeIntegration(rows, ENS_ID))).toEqual({ ok: false, reason: 'built-in' })
    expect(service.uninstall(ENS_ID)).toEqual({ ok: false, reason: 'built-in' })
    expect(service.change((rows) => ({ ok: true, entries: rows.filter((row) => row.id !== ENS_ID) }))).toEqual({ ok: false, reason: 'built-in' })
    expect(service.change(() => ({ ok: true, entries: [] }))).toEqual({ ok: false, reason: 'built-in' })
    expect(service.entries()).toHaveLength(before)

    expect(service.change((rows) => setState(rows, ens, 'off')).ok).toBe(true)
    const restarted = open(userData)
    seedBuiltins(restarted, envOf())
    expect(stateOf(restarted, ENS_ID)).toBe('off')
    expect(restarted.entries()).toHaveLength(before)
  })
})

describe('the rows that mirror a setting', () => {
  it('make the tunnel the setting chose the active one, and again when the setting changes', () => {
    const service = open(profile())
    const env = envOf()
    seedBuiltins(service, env)
    const sources = sourcesOf({ 'network.route.kind': 'socks5' }, [])
    const stop = mirrorBuiltins(service, sources)
    expect([stateOf(service, NYM_ID), stateOf(service, SOCKS5_ID)]).toEqual(['idle', 'on'])
    sources.set('network.route.kind', 'nym')
    expect([stateOf(service, NYM_ID), stateOf(service, SOCKS5_ID)]).toEqual(['on', 'idle'])
    stop()
    sources.set('network.route.kind', 'socks5')
    expect(stateOf(service, SOCKS5_ID)).toBe('idle')
  })

  it('leave an installed tunnel the person made active alone', () => {
    const service = open(profile())
    const env = envOf()
    seedBuiltins(service, env)
    service.install(installed(TUNNEL, 'browser'))
    service.change((rows) => setState(rows, { id: 'https://site.example#mytunnel', key: 'browser' }, 'on'))
    mirrorBuiltins(service, sourcesOf({ 'network.route.kind': 'nym' }, []))
    expect(stateOf(service, 'https://site.example#mytunnel')).toBe('on')
    expect(stateOf(service, NYM_ID)).toBe('idle')
  })

  it('put the loading rows in the mode and place of the load order, and follow it', () => {
    const service = open(profile())
    const env = envOf()
    seedBuiltins(service, env)
    const gatewaysFirst: LoadRow[] = [{ id: 'owner', mode: 'on' }, { id: 'ipfs-gateways', mode: 'on' }, { id: 'ipfs-node', mode: 'off' }, { id: 'swarm-node', mode: 'ask' }, { id: 'https', mode: 'on' }, { id: 'http', mode: 'off' }]
    const sources = sourcesOf({ 'web3.loadOrder': encodeLoadOrder(gatewaysFirst) }, [])
    mirrorBuiltins(service, sources)
    expect(order(service, 'data-gathering', 'ipfs')).toEqual(['builtin:load-ipfs-gateways', 'builtin:load-ipfs-node'])
    expect([stateOf(service, 'builtin:load-ipfs-gateways'), stateOf(service, 'builtin:load-ipfs-node'), stateOf(service, 'builtin:load-swarm-node')]).toEqual(['on', 'off', 'ask'])
    sources.set('web3.loadOrder', encodeLoadOrder(setMode(DEFAULT_LOAD_ORDER, 'http', 'on')))
    expect(order(service, 'data-gathering', 'ipfs')).toEqual(['builtin:load-ipfs-node', 'builtin:load-ipfs-gateways'])
    expect([stateOf(service, 'builtin:load-http'), stateOf(service, 'builtin:load-ipfs-gateways')]).toEqual(['on', 'ask'])
  })

  it('read the default load order when the setting holds nothing usable, and tell nobody when nothing changes', () => {
    const service = open(profile())
    const env = envOf()
    seedBuiltins(service, env)
    let heard = 0
    service.onChange(() => { heard += 1 })
    const sources = sourcesOf({ 'web3.loadOrder': 'not an order', 'network.route.kind': 'nym' }, [])
    mirrorBuiltins(service, sources)
    expect(stateOf(service, 'builtin:load-ipfs-gateways')).toBe('ask')
    expect(stateOf(service, 'builtin:load-http')).toBe('off')
    expect(heard).toBeGreaterThan(0)
    const settled = heard
    sources.set('network.route.kind', 'nym')
    expect(heard).toBe(settled)
  })

  it('apply in a private session in memory, and leave alone a row the session was not given, whose idle neighbour serves there', () => {
    const userData = profile()
    const normal = open(userData)
    seedBuiltins(normal, envOf())
    normal.setPrivateWindows(NYM_ID, false)
    const session = open(userData, true)
    const env = envOf()
    seedBuiltins(session, env)
    expect(entry(session, NYM_ID)).toBeUndefined()
    mirrorBuiltins(session, sourcesOf({ 'network.route.kind': 'nym' }, []))
    expect(stateOf(session, SOCKS5_ID)).toBe('on')
  })
})

describe('the row of uBlock Origin', () => {
  it('is listed whether or not the extension is installed, follows its switch, and stays when the extension goes', () => {
    const service = open(profile())
    const extensions: Extension[] = []
    seedBuiltins(service, envOf())
    const sources = sourcesOf({}, extensions)
    mirrorBuiltins(service, sources)
    expect(stateOf(service, UBLOCK_ID)).toBe('off')

    extensions.push({ id: UBLOCK_EXTENSION_ID, enabled: true })
    sources.changed()
    expect(stateOf(service, UBLOCK_ID)).toBe('on')
    extensions[0] = { id: UBLOCK_EXTENSION_ID, enabled: false }
    sources.changed()
    expect(stateOf(service, UBLOCK_ID)).toBe('off')
    extensions[0] = { id: UBLOCK_EXTENSION_ID, enabled: true }
    sources.changed()
    expect(stateOf(service, UBLOCK_ID)).toBe('on')
    extensions.length = 0
    sources.changed()
    expect(stateOf(service, UBLOCK_ID)).toBe('off')
  })

  it('is still listed, and off, after the extension is removed and the browser starts again', () => {
    const userData = profile()
    const extensions: Extension[] = [{ id: UBLOCK_EXTENSION_ID, enabled: true }]
    const first = open(userData)
    seedBuiltins(first, envOf())
    mirrorBuiltins(first, sourcesOf({}, extensions))
    expect(stateOf(first, UBLOCK_ID)).toBe('on')

    extensions.length = 0
    const second = open(userData)
    seedBuiltins(second, envOf())
    mirrorBuiltins(second, sourcesOf({}, extensions))
    expect(stateOf(second, UBLOCK_ID)).toBe('off')
  })

  it('takes no other extension for it', () => {
    const service = open(profile())
    seedBuiltins(service, envOf())
    mirrorBuiltins(service, sourcesOf({}, [{ id: 'abcdefghijklmnopabcdefghijklmnop', enabled: true }]))
    expect(stateOf(service, UBLOCK_ID)).toBe('off')
  })
})

describe('the mirrors and the registry', () => {
  it('put the setting\'s tunnel back when the active installed tunnel is uninstalled', () => {
    const service = open(profile())
    seedBuiltins(service, envOf())
    mirrorBuiltins(service, sourcesOf({ 'network.route.kind': 'socks5' }, []))
    service.install(installed(TUNNEL, 'browser'))
    service.change((rows) => setState(rows, { id: 'https://site.example#mytunnel', key: 'browser' }, 'on'))
    expect(stateOf(service, SOCKS5_ID)).toBe('idle')
    expect(service.uninstall('https://site.example#mytunnel').ok).toBe(true)
    expect([stateOf(service, NYM_ID), stateOf(service, SOCKS5_ID)]).toEqual(['idle', 'on'])
  })

  it('leave an installed loading row where the person placed it', () => {
    const service = open(profile())
    seedBuiltins(service, envOf())
    const mine: Integration = { type: 'data-gathering', id: 'mine', name: 'Mine', records: ['ipfs'] }
    expect(service.install(installed(mine, 'ipfs')).ok).toBe(true)
    const first = (): string | undefined => order(service, 'data-gathering', 'ipfs')[0]
    service.change((rows) => move(rows, { id: 'https://site.example#mine', key: 'ipfs' }, 0))
    expect(first()).toBe('https://site.example#mine')
    const sources = sourcesOf({}, [])
    mirrorBuiltins(service, sources)
    sources.set('web3.loadOrder', encodeLoadOrder(setMode(DEFAULT_LOAD_ORDER, 'http', 'on')))
    expect(first()).toBe('https://site.example#mine')
    expect(order(service, 'data-gathering', 'ipfs').slice(1)).toEqual(['builtin:load-ipfs-node', 'builtin:load-ipfs-gateways'])
  })
})
