import { describe, expect, it } from 'vitest'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { setState } from '../../../integrations/registry-edit.js'
import { encodeLoadOrder, DEFAULT_LOAD_ORDER, setMode } from '../../../protocols/resolution/load-order.js'
import type { LocalNodeState } from '../../../protocols/local-node/protocol.js'
import type { NymState } from '../../route/nym-status.js'
import { createBuiltinHealth, nounFor } from '../builtin-health.js'
import type { HealthSettingKey, HealthSources } from '../builtin-health.js'
import { describeBuiltins } from '../builtins/index.js'
import { HELIOS_ID, IPFS_NODE_ID, SWARM_NODE_ID } from '../builtins/network-nodes.js'
import { ENS_ID } from '../builtins/name-resolution.js'
import { NYM_ID, SOCKS5_ID } from '../builtins/tunnels.js'
import { seeded } from './support.js'

interface World {
  settings: Partial<Record<HealthSettingKey, unknown>>
  light: { state: 'off' | 'waiting' | 'starting' | 'syncing' | 'synced' | 'failed' | 'down', summary: string }
  forcedOff: boolean
  ipfs: LocalNodeState
  swarm: LocalNodeState
  nym: NymState
  providers: ReadonlySet<string>
  entries: readonly IntegrationEntry[]
  revoked: ReadonlyMap<string, string>
}

const READY: LocalNodeState = { state: 'ready', peers: 3 }

function world (): World {
  return {
    settings: { 'web3.lightClient': true, 'web3.loadOrder': encodeLoadOrder(DEFAULT_LOAD_ORDER), 'web3.swarmNode': true, 'network.nym.enabled': true, 'network.route.kind': 'nym', 'network.route.proxy': '' },
    light: { state: 'synced', summary: '' },
    forcedOff: false,
    ipfs: READY,
    swarm: READY,
    nym: { state: 'idle' },
    providers: new Set(),
    entries: seeded(...describeBuiltins({ modules: [] })),
    revoked: new Map()
  }
}

function healthOver (w: World, now = () => 1000) {
  const sources: HealthSources = {
    settings: { get: (key) => w.settings[key] },
    lightClient: { view: () => w.light, forcedOff: () => w.forcedOff },
    ipfs: { state: () => w.ipfs },
    swarm: { state: () => w.swarm },
    nym: { state: () => w.nym },
    entries: () => w.entries,
    revocationOf: (entry) => w.revoked.get(entry.id),
    hasProvider: (code) => w.providers.has(code),
    onChange: () => () => {},
    now
  }
  const health = createBuiltinHealth(sources)
  return (id: string) => health.healthOf(w.entries.find((entry) => entry.id === id) as IntegrationEntry)
}

describe('the health of a row Orivon turned off', () => {
  it('is off, with the words of the list, whatever the row would report and whatever state it is in', () => {
    const w = world()
    const of = healthOver(w)
    w.revoked = new Map([[IPFS_NODE_ID, 'It sent addresses away.']])
    expect(of(IPFS_NODE_ID)).toEqual({ status: 'off', reason: 'Turned off by Orivon: It sent addresses away.' })
    w.ipfs = { state: 'failed', reason: 'it stopped' }
    expect(of(IPFS_NODE_ID)).toEqual({ status: 'off', reason: 'Turned off by Orivon: It sent addresses away.' })
    expect(of(SWARM_NODE_ID)).toEqual({ status: 'working' })
  })

  it('reports the row as it is once the list no longer names it', () => {
    const w = world()
    const of = healthOver(w)
    w.revoked = new Map([[IPFS_NODE_ID, 'No.']])
    expect(of(IPFS_NODE_ID).status).toBe('off')
    w.revoked = new Map()
    expect(of(IPFS_NODE_ID)).toEqual({ status: 'working' })
  })
})

describe('the health of a node', () => {
  it('works once it is ready and while it sleeps until a page needs it, and is starting while it starts', () => {
    const w = world()
    const of = healthOver(w)
    expect(of(IPFS_NODE_ID)).toEqual({ status: 'working' })
    w.ipfs = { state: 'off' }
    expect(of(IPFS_NODE_ID)).toEqual({ status: 'working' })
    w.ipfs = { state: 'starting' }
    expect(of(IPFS_NODE_ID)).toEqual({ status: 'starting' })
  })

  it('needs setup, in the words of the load order, when the person turned its row off, and works again when the node answers', () => {
    const w = world()
    const of = healthOver(w)
    w.settings['web3.loadOrder'] = encodeLoadOrder(setMode(DEFAULT_LOAD_ORDER, 'ipfs-node', 'off'))
    w.ipfs = { state: 'off', reason: 'Switched off' }
    expect(of(IPFS_NODE_ID)).toEqual({ status: 'needs-setup', reason: 'Turned off in Integrations, under Loading' })
    w.settings['web3.loadOrder'] = encodeLoadOrder(DEFAULT_LOAD_ORDER)
    w.ipfs = READY
    expect(of(IPFS_NODE_ID)).toEqual({ status: 'working' })
    w.settings['web3.swarmNode'] = false
    expect(of(SWARM_NODE_ID)).toEqual({ status: 'needs-setup', reason: 'Turned off in Settings' })
  })

  it('needs setup with the reason a node gives for not starting, and fails with its failure, keeping the moment it began', () => {
    const w = world()
    let clock = 1000
    const of = healthOver(w, () => clock)
    w.swarm = { state: 'off', reason: 'the folder cannot be written' }
    expect(of(SWARM_NODE_ID)).toEqual({ status: 'needs-setup', reason: 'the folder cannot be written' })
    w.swarm = { state: 'failed', reason: 'it stopped' }
    expect(of(SWARM_NODE_ID)).toEqual({ status: 'failing', reason: 'it stopped', since: 1000, strikes: 1 })
    clock = 5000
    expect(of(SWARM_NODE_ID)).toMatchObject({ status: 'failing', since: 1000 })
    w.swarm = READY
    expect(of(SWARM_NODE_ID)).toEqual({ status: 'working' })
    w.swarm = { state: 'failed', reason: 'again' }
    expect(of(SWARM_NODE_ID)).toMatchObject({ status: 'failing', since: 5000 })
  })

  it('is off when the row is off, and is not the one in use when the row is idle', () => {
    const w = world()
    const of = healthOver(w)
    w.entries = (setState(w.entries, { id: IPFS_NODE_ID, key: 'IPFS_0_1' }, 'off') as { entries: readonly IntegrationEntry[] }).entries
    expect(of(IPFS_NODE_ID)).toEqual({ status: 'off' })
    expect(of(SOCKS5_ID)).toEqual({ status: 'off', reason: 'Not the one in use' })
  })
})

describe('a row turned off while failing', () => {
  it('starts a new failure when it is turned on again', () => {
    const w = world()
    let clock = 1000
    const of = healthOver(w, () => clock)
    const ref = { id: SWARM_NODE_ID, key: 'SWARM_0_1' }
    const switchTo = (state: 'on' | 'off'): void => { w.entries = (setState(w.entries, ref, state) as { entries: readonly IntegrationEntry[] }).entries }
    w.swarm = { state: 'failed', reason: 'it stopped' }
    expect(of(SWARM_NODE_ID)).toMatchObject({ status: 'failing', since: 1000 })
    switchTo('off')
    expect(of(SWARM_NODE_ID)).toEqual({ status: 'off' })
    clock = 10000
    switchTo('on')
    expect(of(SWARM_NODE_ID)).toMatchObject({ status: 'failing', since: 10000 })
  })
})

describe('the health of the light client', () => {
  it('reads the switch first, then what the client says', () => {
    const w = world()
    const of = healthOver(w)
    expect(of(HELIOS_ID)).toEqual({ status: 'working' })
    w.light = { state: 'syncing', summary: 'Catching up' }
    expect(of(HELIOS_ID)).toEqual({ status: 'needs-setup', reason: 'still syncing' })
    w.light = { state: 'starting', summary: '' }
    expect(of(HELIOS_ID)).toEqual({ status: 'starting' })
    w.light = { state: 'failed', summary: 'No checkpoint' }
    expect(of(HELIOS_ID)).toEqual({ status: 'failing', reason: 'No checkpoint', since: 1000, strikes: 1 })
    w.light = { state: 'waiting', summary: '' }
    expect(of(HELIOS_ID)).toEqual({ status: 'working' })
    w.forcedOff = true
    expect(of(HELIOS_ID)).toEqual({ status: 'needs-setup', reason: 'Turned off for this run' })
    w.forcedOff = false
    w.settings['web3.lightClient'] = false
    expect(of(HELIOS_ID)).toEqual({ status: 'needs-setup', reason: 'Turned off in Settings' })
  })
})

describe('the health of the tunnels', () => {
  it('reads the Nym switch and the tunnel, and the address of the own tunnel when it is the one in use', () => {
    const w = world()
    const of = healthOver(w)
    expect(of(NYM_ID)).toEqual({ status: 'working' })
    w.nym = { state: 'connecting' }
    expect(of(NYM_ID)).toEqual({ status: 'starting' })
    w.nym = { state: 'failed', reason: 'no gateway' }
    expect(of(NYM_ID)).toMatchObject({ status: 'failing', reason: 'no gateway' })
    w.nym = { state: 'unavailable', cause: 'not-in-build', reason: 'This build has no Nym' }
    expect(of(NYM_ID)).toEqual({ status: 'needs-setup', reason: 'This build has no Nym' })
    w.settings['network.nym.enabled'] = false
    expect(of(NYM_ID)).toEqual({ status: 'needs-setup', reason: 'Turned off in Settings' })

    w.settings['network.route.kind'] = 'socks5'
    w.entries = (setState(w.entries, { id: SOCKS5_ID, key: 'browser' }, 'on') as { entries: readonly IntegrationEntry[] }).entries
    expect(of(SOCKS5_ID)).toEqual({ status: 'needs-setup', reason: 'No address in Settings' })
    w.settings['network.route.proxy'] = '127.0.0.1:9050'
    expect(of(SOCKS5_ID)).toEqual({ status: 'working' })
  })
})

describe('what a row uses', () => {
  it('needs setup with the code attached when nothing that is on and works can answer a use', () => {
    const w = world()
    const of = healthOver(w)
    expect(of(ENS_ID)).toEqual({ status: 'working' })
    w.settings['web3.lightClient'] = false
    expect(of(ENS_ID)).toEqual({ status: 'needs-setup', reason: 'no Ethereum node', code: 'ETH_NET_0_1_READONLY' })
    w.settings['web3.lightClient'] = true
    w.entries = (setState(w.entries, { id: HELIOS_ID, key: 'ETH_NET_0_1_READONLY' }, 'off') as { entries: readonly IntegrationEntry[] }).entries
    expect(of(ENS_ID)).toEqual({ status: 'needs-setup', reason: 'no Ethereum node', code: 'ETH_NET_0_1_READONLY' })
  })

  it('asks the router when no row stands for the code, and does not mind a use the row can do without', () => {
    const w = world()
    const of = healthOver(w)
    const ens = w.entries.find((entry) => entry.id === ENS_ID) as IntegrationEntry
    w.entries = [...w.entries.filter((entry) => entry.id !== HELIOS_ID), ens]
    expect(of(ENS_ID)).toMatchObject({ status: 'needs-setup', code: 'ETH_NET_0_1_READONLY' })
    w.providers = new Set(['ETH_NET_0_1_READONLY'])
    expect(of(ENS_ID)).toEqual({ status: 'working' })
    w.entries = w.entries.map((entry) => entry.id === ENS_ID ? { ...entry, uses: [{ code: 'BTC_NET_0_1', optional: true }] } : entry)
    expect(of(ENS_ID)).toEqual({ status: 'working' })
  })

  it('names what a person looks for', () => {
    expect(nounFor('ETH_NET_0_1_READONLY')).toBe('Ethereum node')
    expect(nounFor('BTC_NET_0_1')).toBe('Bitcoin node')
    expect(nounFor('NAMES_0_1')).toBe('name resolver')
    expect(nounFor('XMR_0_1')).toBe('provider of XMR_0_1')
  })
})
