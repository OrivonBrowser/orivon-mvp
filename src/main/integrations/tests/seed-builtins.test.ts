import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { move, remove, removeIntegration, setState } from '../../../integrations/registry-edit.js'
import { entriesOfType } from '../../../integrations/registry-model.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import { DEFAULT_LOAD_ORDER, encodeLoadOrder, setMode } from '../../../protocols/resolution/load-order.js'
import { describeBuiltins } from '../builtins/index.js'
import type { BuiltinEnv } from '../builtins/index.js'
import { loadOrderOf } from '../builtins/loading.js'
import { PASSWORDS_CRYPTO_ID, PASSWORDS_PROVIDER_ID } from '../builtins/passwords.js'
import { ENS_PACKET_KEY, ENS_PACKET_ROW_ID, ensPacketRow } from './ens-packet-row.test-helpers.js'
import { NYM_ID, SOCKS5_ID } from '../builtins/tunnels.js'
import { createIntegrationsService } from '../integrations-service.js'
import { RegistryStore, readBuiltInChoicesIfPresent, readInstalledEntries } from '../registry-store.js'
import type { IntegrationsService } from '../integrations-service.js'
import { mirrorBuiltins, seedBuiltins } from '../seed-builtins.js'
import { BUILTINS_FILE, INTEGRATIONS_DIR } from '../stored-file.js'
import type { MirrorSources } from '../seed-builtins.js'
import { installIpfsPacket, IPFS_GATEWAYS_ROW, IPFS_NODE_ROW } from './ipfs-packet.test-helpers.js'
import { grantFor, installed, profile } from './support.js'

/** The sources the mirrors read, with the means to change them and to say so. */
function sourcesOf (settings: Record<string, unknown>): MirrorSources & { set: (key: string, value: unknown) => void } {
  const settingListeners = new Set<(change: { key: string }) => void>()
  return {
    settings: { get: (key) => settings[key], onChange: (listener) => { settingListeners.add(listener); return () => { settingListeners.delete(listener) } } },
    set: (key, value) => { settings[key] = value; for (const listener of [...settingListeners]) listener({ key }) }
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
    expect(ids).toEqual(expect.arrayContaining([NYM_ID, SOCKS5_ID, 'builtin:newtab', 'builtin:std-ETH_NET_0_1', 'builtin:load-owner']))
    expect(ids.filter((id) => id.startsWith('builtin:std-'))).toHaveLength(OFFICIAL_MODULES.length)
    expect(stateOf(service, NYM_ID)).toBe('on')
    expect(stateOf(service, SOCKS5_ID)).toBe('idle')
    // Core describes no `.eth` resolver: the row of `.eth` is the ENS package's, added from its site as any row is.
    expect(service.entries().filter((row) => row.type === 'name-resolution' && row.key === ENS_PACKET_KEY && row.engine !== true)).toEqual([])
    // The Ethereum light client is a package's row, added at a profile's first start: no built-in row answers the node codes, the test networks' included.
    expect(service.entries().filter((row) => row.type === 'network-node' && row.provides?.some((code) => code.startsWith('ETH_NET_0_1') || code.startsWith('SEPOLIA_NET_0_1') || code.startsWith('HOODI_NET_0_1')))).toEqual([])
    expect(heard).toBe(1)
    seedBuiltins(service, env)
    expect(heard).toBe(1)
    expect(service.install(ensPacketRow()).ok).toBe(true)
    expect(entry(service, ENS_PACKET_ROW_ID)).toMatchObject({ builtIn: false, type: 'name-resolution', key: ENS_PACKET_KEY, declaration: { codes: ['NAMES_0_1', 'NAMES_0_2', 'NAMES_PAY_0_1', 'NAMES_OWNER_0_1'], uses: [{ code: 'ETH_NET_0_1_READONLY' }] } })
  })

  it('keeps the person\'s order and switches across a restart, and describes the same rows each time', () => {
    const userData = profile()
    const first = open(userData)
    seedBuiltins(first, envOf())
    first.change((rows) => setState(rows, { id: NYM_ID, key: 'browser' }, 'off'))
    first.change((rows) => move(rows, { id: 'builtin:std-SWARM_0_1', key: 'standard' }, 0))

    const second = open(userData)
    seedBuiltins(second, envOf())
    expect(stateOf(second, NYM_ID)).toBe('off')
    expect(second.entries().find((row) => row.id === 'builtin:std-SWARM_0_1')?.order).toBe(0)
    expect(describeBuiltins(envOf())).toEqual(describeBuiltins(envOf()))
  })

  it('reads the provider of a built-in row from its source at each start: a profile saved before names it as a new one does', () => {
    const userData = profile()
    const first = open(userData)
    seedBuiltins(first, envOf())
    expect(entry(first, PASSWORDS_CRYPTO_ID)?.provider).toBe(PASSWORDS_PROVIDER_ID)
    expect(first.change((rows) => setState(rows, { id: NYM_ID, key: 'browser' }, 'off')).ok).toBe(true)
    // What is saved is the person's choice for each row, so a file written before a row named its provider is the file written now.
    const saved = readFileSync(join(userData, INTEGRATIONS_DIR, BUILTINS_FILE), 'utf8')
    expect(saved).toContain(PASSWORDS_CRYPTO_ID)
    expect(saved).not.toContain(PASSWORDS_PROVIDER_ID)

    const restarted = open(userData)
    expect(entry(restarted, PASSWORDS_CRYPTO_ID)).toBeUndefined()
    seedBuiltins(restarted, envOf())
    expect(entry(restarted, PASSWORDS_CRYPTO_ID)?.provider).toBe(PASSWORDS_PROVIDER_ID)
    expect(stateOf(restarted, NYM_ID)).toBe('off')
    expect(restarted.entries().filter((row) => row.provider !== undefined).map((row) => [row.id, row.provider])).toEqual([[PASSWORDS_CRYPTO_ID, PASSWORDS_PROVIDER_ID]])
  })

  it('survives every way a row can be removed, and a revocation-list entry turns one off at most', () => {
    const userData = profile()
    const service = open(userData)
    seedBuiltins(service, envOf())
    const before = service.entries().length
    const tunnel = { id: NYM_ID, key: 'browser' }
    expect(service.change((rows) => remove(rows, tunnel))).toEqual({ ok: false, reason: 'built-in' })
    expect(service.change((rows) => removeIntegration(rows, NYM_ID))).toEqual({ ok: false, reason: 'built-in' })
    expect(service.uninstall(NYM_ID)).toEqual({ ok: false, reason: 'built-in' })
    expect(service.change((rows) => ({ ok: true, entries: rows.filter((row) => row.id !== NYM_ID) }))).toEqual({ ok: false, reason: 'built-in' })
    expect(service.change(() => ({ ok: true, entries: [] }))).toEqual({ ok: false, reason: 'built-in' })
    expect(service.entries()).toHaveLength(before)

    expect(service.change((rows) => setState(rows, tunnel, 'off')).ok).toBe(true)
    const restarted = open(userData)
    seedBuiltins(restarted, envOf())
    expect(stateOf(restarted, NYM_ID)).toBe('off')
    expect(restarted.entries()).toHaveLength(before)
  })

  it('starts a profile whose file keeps a choice for the EthFS row of an earlier build, describes no such row, and loses nothing else', () => {
    const userData = profile()
    const first = open(userData)
    seedBuiltins(first, envOf())
    first.change((rows) => setState(rows, { id: NYM_ID, key: 'browser' }, 'off'))
    const rowsBefore = first.entries().map((row) => ({ id: row.id, key: row.key, state: row.state, order: row.order }))
    const earlier = { id: 'builtin:ethfs', key: 'ETHFS_0_1', order: 0, state: 'off' as const, privateWindows: false }
    const kept = readBuiltInChoicesIfPresent(userData) ?? []
    new RegistryStore(userData, { writable: true, log: () => {} }).save([...kept, earlier], readInstalledEntries(userData))
    expect(readBuiltInChoicesIfPresent(userData)).toContainEqual(earlier)

    const restarted = open(userData)
    seedBuiltins(restarted, envOf())
    // The registry keeps no row it does not describe: the choice stays in the file for a build that describes the row again, and draws nothing.
    expect(entry(restarted, 'builtin:ethfs')).toBeUndefined()
    expect(restarted.entries().some((row) => row.id === 'builtin:ethfs' || row.key === 'ETHFS_0_1' && row.builtIn)).toBe(false)
    expect(restarted.entries().map((row) => ({ id: row.id, key: row.key, state: row.state, order: row.order }))).toEqual(rowsBefore)
    expect(stateOf(restarted, NYM_ID)).toBe('off')
  })

  it('lets the person remove the row of the ENS package as any row added from a site, which seeding the built-ins does not bring back', () => {
    const userData = profile()
    const service = open(userData)
    seedBuiltins(service, envOf())
    expect(service.install(ensPacketRow()).ok).toBe(true)
    expect(service.uninstall(ENS_PACKET_ROW_ID).ok).toBe(true)
    expect(entry(service, ENS_PACKET_ROW_ID)).toBeUndefined()
    const restarted = open(userData)
    seedBuiltins(restarted, envOf())
    expect(entry(restarted, ENS_PACKET_ROW_ID)).toBeUndefined()
  })
})

describe('the rows that mirror a setting', () => {
  it('make the tunnel the setting chose the active one, and again when the setting changes', () => {
    const service = open(profile())
    const env = envOf()
    seedBuiltins(service, env)
    const sources = sourcesOf({ 'network.route.kind': 'socks5' })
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
    mirrorBuiltins(service, sourcesOf({ 'network.route.kind': 'nym' }))
    expect(stateOf(service, 'https://site.example#mytunnel')).toBe('on')
    expect(stateOf(service, NYM_ID)).toBe('idle')
  })

  it('settle while the active installed tunnel waits for its publisher to be accepted, and edit nothing again and again', () => {
    const lines: string[] = []
    const note = (line: string): void => { lines.push(line) }
    const service = createIntegrationsService({ userData: profile(), privateSession: false, log: note })
    seedBuiltins(service, envOf())
    expect(service.install(installed(TUNNEL, 'browser')).ok).toBe(true)
    const mine = { id: 'https://site.example#mytunnel', key: 'browser' }
    service.change((rows) => setState(rows, mine, 'on'))
    mirrorBuiltins(service, sourcesOf({ 'network.route.kind': 'nym' }), note)
    let heard = 0
    service.onChange(() => { heard += 1 })
    // The row reads off now, so the mirror finds the setting's built-in tunnel not on; the rows hold the installed one on, and that is the person's choice.
    service.grants.put(grantFor(TUNNEL, undefined, { stopped: { reason: 'new-publisher', at: 1 } }))
    expect(lines).toEqual([])
    expect(heard).toBe(1)
    expect([stateOf(service, mine.id), stateOf(service, NYM_ID)]).toEqual(['off', 'idle'])
    service.grants.put(grantFor(TUNNEL))
    expect(lines).toEqual([])
    expect(heard).toBe(2)
    expect([stateOf(service, mine.id), stateOf(service, NYM_ID)]).toEqual(['on', 'idle'])
  })

  it('start the loading rows in the recommended order and modes, and no setting moves them', () => {
    const service = open(profile())
    seedBuiltins(service, envOf())
    expect(loadOrderOf(service.entries())).toEqual(DEFAULT_LOAD_ORDER)
    // The places of the record types no source gathers (Arweave, Torrent), which are no sources, stand before HTTPS and HTTP.
    const list = entriesOfType(service.entries(), 'data-gathering')
    expect(list.map((row) => row.order)).toEqual([0, 1, 2, 3, 4])
    expect(list.map((row) => row.id)).toEqual(['owner', 'no-source-arw', 'no-source-magnet', 'https', 'http'].map((id) => `builtin:${id.startsWith('no-source') ? '' : 'load-'}${id}`))
    expect(list.map((row) => row.placeholder === true)).toEqual([false, true, true, false, false])
    const sources = sourcesOf({ 'web3.loadOrder': encodeLoadOrder(setMode(DEFAULT_LOAD_ORDER, 'http', 'on')) })
    mirrorBuiltins(service, sources)
    sources.set('web3.loadOrder', encodeLoadOrder(setMode(DEFAULT_LOAD_ORDER, 'https', 'off')))
    expect(loadOrderOf(service.entries())).toEqual(DEFAULT_LOAD_ORDER)
  })

  it('tell nobody when a change of the tunnel changes none of the rows', () => {
    const service = open(profile())
    seedBuiltins(service, envOf())
    let heard = 0
    service.onChange(() => { heard += 1 })
    const sources = sourcesOf({ 'network.route.kind': 'nym' })
    mirrorBuiltins(service, sources)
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
    mirrorBuiltins(session, sourcesOf({ 'network.route.kind': 'nym' }))
    expect(stateOf(session, SOCKS5_ID)).toBe('on')
  })
})

describe('the mirrors and the registry', () => {
  it('put the setting\'s tunnel back when the active installed tunnel is uninstalled', () => {
    const service = open(profile())
    seedBuiltins(service, envOf())
    mirrorBuiltins(service, sourcesOf({ 'network.route.kind': 'socks5' }))
    service.install(installed(TUNNEL, 'browser'))
    service.change((rows) => setState(rows, { id: 'https://site.example#mytunnel', key: 'browser' }, 'on'))
    expect(stateOf(service, SOCKS5_ID)).toBe('idle')
    expect(service.uninstall('https://site.example#mytunnel').ok).toBe(true)
    expect([stateOf(service, NYM_ID), stateOf(service, SOCKS5_ID)]).toEqual(['idle', 'on'])
  })

  it('leave an installed loading row where the person placed it', () => {
    const service = open(profile())
    seedBuiltins(service, envOf())
    installIpfsPacket(service)
    const mine: Integration = { type: 'data-gathering', id: 'mine', name: 'Mine', records: ['ipfs'] }
    expect(service.install(installed(mine, 'ipfs')).ok).toBe(true)
    const first = (): string | undefined => order(service, 'data-gathering', 'ipfs')[0]
    service.change((rows) => move(rows, { id: 'https://site.example#mine', key: 'ipfs' }, 0))
    expect(first()).toBe('https://site.example#mine')
    const sources = sourcesOf({})
    mirrorBuiltins(service, sources)
    sources.set('network.route.kind', 'socks5')
    expect(first()).toBe('https://site.example#mine')
    expect(order(service, 'data-gathering', 'ipfs').slice(1)).toEqual([IPFS_NODE_ROW, IPFS_GATEWAYS_ROW])
  })
})
