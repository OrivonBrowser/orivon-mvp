import { describe, expect, it } from 'vitest'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import type { NewBuiltIn, NewInstalled } from '../../../integrations/registry-edit.js'
import { setState } from '../../../integrations/registry-edit.js'
import type { LocalNodeState } from '../../../protocols/local-node/protocol.js'
import type { NymState } from '../../route/nym-status.js'
import { createBuiltinHealth, nounFor } from '../builtin-health.js'
import { integrationProblem } from '../integration-problems.js'
import { createRemovalHold, heldCondition } from '../../integration-host/removal-hold.js'
import { usesFactsOf } from '../uses-facts.js'
import type { HealthSettingKey, HealthSources } from '../builtin-health.js'
import { describeBuiltins as describedBuiltins } from '../builtins/index.js'
import { GNOSIS_LIGHT_CLIENT_ID, HELIOS_ID, SWARM_NODE_ID } from '../builtins/network-nodes.js'
import { ENS_ID } from '../builtins/name-resolution.js'
import { loadEntryId } from '../../../protocols/resolution/load-order.js'
import { NYM_ID, SOCKS5_ID } from '../builtins/tunnels.js'
import { BITCOIN_DECLARATION, NODES_ORIGIN, PRICES_DECLARATION } from '../../../packages/nodes/integration/declaration.js'
import { ETHFS_NODE_ID } from '../../network-nodes/builtins.js'
import { THORCHAIN_ORIGIN, THORNODE_CODE, THORNODE_DECLARATION, THORNODE_ROW_ID } from '../../../packages/thorchain/integration/declaration.js'
import { WEB3_DECLARATION, WEB3_ORIGIN, WEB3_ROW_ID } from '../../../packages/web3/integration/declaration.js'
import { ETHFS_DECLARATION, ETHFS_ORIGIN, ETHFS_RECORD, ETHFS_ROW_ID, ETHFS_SCHEME } from '../../../packages/ethfs/integration/declaration.js'
import { BOLTZ_FACILITATOR_ID } from '../../../payments/facilitators/boltz.js'
import { DIRECT_TRANSFER_ID } from '../../../payments/facilitators/direct-transfer.js'
import { THORCHAIN_ID } from '../../../payments/facilitators/thorchain.js'
import { UNISWAP_ID } from '../../../payments/facilitators/uniswap.js'
import { installed, nodeDeclaration, ORIGIN, OTHER_ORIGIN, resolverDeclaration, seeded } from './support.js'
import type { HostedCondition } from '../../../integrations/lifetime.js'
import { BTC_CRYPTO_ID, MNEMONIC_ACCOUNT_ID } from '../../wallet/builtins.js'
import type { AccountHealth } from '../../wallet/wallet-health.js'

/** The row the eth:// integration declares, once it is added: the registry's id of a row of a declaration that gathers one record type, with that record. */
const ETHFS_LOAD_ROW_ID = `${ETHFS_ROW_ID}@${ETHFS_RECORD}`

/** The rows of the Bitcoin node and the prices node as the first start leaves them: rows added from the site of the packet that carries them, one for each code. */
const BITCOIN_ROW_ID = `${NODES_ORIGIN}#${BITCOIN_DECLARATION.id}`
const PRICES_ROW_ID = `${NODES_ORIGIN}#${PRICES_DECLARATION.id}`
const packetRows = (): NewInstalled[] => [
  installed(BITCOIN_DECLARATION, 'BTC_NET_0_1', NODES_ORIGIN),
  installed(PRICES_DECLARATION, 'ETH_PRICE_0_1', NODES_ORIGIN),
  installed(PRICES_DECLARATION, 'BTC_PRICE_0_1', NODES_ORIGIN)
]
/** What a first start describes: the rows core describes and the rows the build's packets add. */
const describeBuiltins = (env: Parameters<typeof describedBuiltins>[0]): Array<NewBuiltIn | NewInstalled> => [...describedBuiltins(env), ...packetRows()]
/** A row the browser itself brought: one core describes, or one of its packets. A row a person added is not. */
const browser = (entry: IntegrationEntry): boolean => entry.builtIn || entry.origin === NODES_ORIGIN

interface World {
  settings: Partial<Record<HealthSettingKey, unknown>>
  light: { state: 'off' | 'waiting' | 'starting' | 'syncing' | 'synced' | 'failed' | 'down', summary: string, gnosis?: { state: 'off' | 'starting' | 'syncing' | 'synced' | 'failed', summary: string } }
  forcedOff: boolean
  swarm: LocalNodeState
  nym: NymState
  providers: ReadonlySet<string>
  account: AccountHealth
  entries: readonly IntegrationEntry[]
  revoked: ReadonlyMap<string, string>
  hosted: Map<string, HostedCondition>
  lacks: Map<string, Array<{ code: string, missing: string[] }>>
  keysHeldBack: Map<string, string>
  nodes: Map<string, { reason: string, since: number, strikes: number }>
}

const READY: LocalNodeState = { state: 'ready', peers: 3 }

/** The THORNode node as the browser adds it from its package's site: an installed row under the site's origin, like any network node a person adds. */
const thornodeNode = (): NewInstalled => installed(THORNODE_DECLARATION, THORNODE_CODE, THORCHAIN_ORIGIN)

/** The Boltz node as the browser adds it from its package's site: an installed row under the site's origin, like any network node a person adds. */
const BOLTZ_NODE_ID = 'https://boltz.orivon.eth#boltz-node'
const boltzNode = (): NewInstalled => installed(nodeDeclaration('boltz-node', ['BOLTZ_NET_0_1']), 'BOLTZ_NET_0_1', 'https://boltz.orivon.eth')

function world (): World {
  return {
    settings: { 'web3.lightClient': true, 'web3.swarmNode': true, 'network.nym.enabled': true, 'network.route.kind': 'nym', 'network.route.proxy': '' },
    light: { state: 'synced', summary: '' },
    forcedOff: false,
    swarm: READY,
    nym: { state: 'idle' },
    providers: new Set(),
    account: { status: 'working' },
    // The rows a profile holds after its first start: what the browser ships, and the rows its packets add (the web3:// and eth:// integrations with the rows they declare, the THORNode node and the Boltz node).
    entries: seeded(...describeBuiltins({ modules: [] }), installed(WEB3_DECLARATION, 'web3', WEB3_ORIGIN), installed(WEB3_DECLARATION, 'web3', WEB3_ORIGIN, { row: { record: 'web3' } }), installed(ETHFS_DECLARATION, ETHFS_SCHEME, ETHFS_ORIGIN), installed(ETHFS_DECLARATION, ETHFS_RECORD, ETHFS_ORIGIN, { row: { record: ETHFS_RECORD } }), thornodeNode(), boltzNode()),
    revoked: new Map(),
    hosted: new Map(),
    lacks: new Map(),
    keysHeldBack: new Map(),
    nodes: new Map()
  }
}

function builtinHealthOver (w: World, now = () => 1000) {
  const sources: HealthSources = {
    settings: { get: (key) => w.settings[key] },
    lightClient: { view: () => w.light, forcedOff: () => w.forcedOff },
    swarm: { state: () => w.swarm },
    nym: { state: () => w.nym },
    wallet: { account: () => w.account },
    entries: () => w.entries,
    revocationOf: (entry) => w.revoked.get(entry.id),
    hasProvider: (code) => w.providers.has(code),
    hosted: (principal) => w.hosted.get(principal),
    lacksOf: (principal) => w.lacks.get(principal) ?? [],
    keysHeldBack: (principal) => w.keysHeldBack.get(principal),
    nodeCondition: (rowId) => w.nodes.get(rowId),
    onChange: () => () => {},
    now
  }
  return createBuiltinHealth(sources)
}

function healthOver (w: World, now = () => 1000) {
  const health = builtinHealthOver(w, now)
  return (id: string, key?: string) => health.healthOf(w.entries.find((entry) => entry.id === id && (key === undefined || entry.key === key)) as IntegrationEntry)
}

describe('the health of a row Orivon turned off', () => {
  it('is off, with the words of the list, whatever the row would report and whatever state it is in', () => {
    const w = world()
    const of = healthOver(w)
    w.revoked = new Map([[SWARM_NODE_ID, 'It sent addresses away.']])
    expect(of(SWARM_NODE_ID)).toEqual({ status: 'off', reason: 'Turned off by Orivon: It sent addresses away.' })
    w.swarm = { state: 'failed', reason: 'it stopped' }
    expect(of(SWARM_NODE_ID)).toEqual({ status: 'off', reason: 'Turned off by Orivon: It sent addresses away.' })
  })

  it('reports the row as it is once the list no longer names it', () => {
    const w = world()
    const of = healthOver(w)
    w.revoked = new Map([[SWARM_NODE_ID, 'No.']])
    expect(of(SWARM_NODE_ID).status).toBe('off')
    w.revoked = new Map()
    expect(of(SWARM_NODE_ID)).toEqual({ status: 'working' })
  })
})

describe('the health of an integration that waits for the person to accept its publisher', () => {
  const principal = 'integration:https://site.example#node'
  const declaration = nodeDeclaration('node', ['ETH_NET_0_1'])
  const sourcesOf = (w: World, stops: Map<string, { reason: 'new-publisher' | 'not-recorded' | 'update-undone', at: number }>) => {
    w.entries = seeded(...describeBuiltins({ modules: [] }), installed(declaration, 'ETH_NET_0_1'))
    const health = createBuiltinHealth({
      settings: { get: (key) => w.settings[key] }, lightClient: { view: () => w.light, forcedOff: () => w.forcedOff }, swarm: { state: () => w.swarm },
      nym: { state: () => w.nym }, entries: () => w.entries, revocationOf: (entry) => w.revoked.get(entry.id), stopOf: (who) => stops.get(who),
      hasProvider: () => true, hosted: (who) => w.hosted.get(who), onChange: () => () => {}, now: () => 1000
    })
    return () => health.healthOf(w.entries.find((entry) => entry.principal === principal) as IntegrationEntry)
  }

  it('says why in the words of the stop, before anything else about the row', () => {
    const stops = new Map<string, { reason: 'new-publisher' | 'not-recorded' | 'update-undone', at: number }>()
    const of = sourcesOf(world(), stops)
    expect(of().status).not.toBe('needs-ok')
    stops.set(principal, { reason: 'new-publisher', at: 1 })
    expect(of()).toEqual({ status: 'needs-ok', reason: 'new publisher' })
    stops.set(principal, { reason: 'not-recorded', at: 1 })
    expect(of()).toEqual({ status: 'needs-ok', reason: 'publisher not recorded' })
    stops.set(principal, { reason: 'update-undone', at: 1 })
    expect(of()).toEqual({ status: 'needs-ok', reason: 'update not applied' })
    stops.delete(principal)
    expect(of().status).not.toBe('needs-ok')
  })

  it('yields to the word of Orivon when the list turned the row off', () => {
    const w = world()
    const stops = new Map([[principal, { reason: 'new-publisher' as const, at: 1 }]])
    const of = sourcesOf(w, stops)
    w.revoked = new Map([[`https://site.example#node`, 'It sent addresses away.']])
    expect(of().status).toBe('off')
  })
})

describe('the health of a node', () => {
  it('works once it is ready and while it sleeps until a page needs it, and is starting while it starts', () => {
    const w = world()
    const of = healthOver(w)
    w.settings['web3.swarmNode'] = true
    expect(of(SWARM_NODE_ID)).toEqual({ status: 'working' })
    w.swarm = { state: 'off' }
    expect(of(SWARM_NODE_ID)).toEqual({ status: 'working' })
    w.swarm = { state: 'starting' }
    expect(of(SWARM_NODE_ID)).toEqual({ status: 'starting' })
  })

  it('needs setup, in the words of Settings, when the person turned the node off', () => {
    const w = world()
    const of = healthOver(w)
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
    w.entries = (setState(w.entries, { id: SWARM_NODE_ID, key: 'SWARM_0_1' }, 'off') as { entries: readonly IntegrationEntry[] }).entries
    expect(of(SWARM_NODE_ID)).toEqual({ status: 'off' })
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

describe('the health of Gnosis Chain\'s light client', () => {
  it('works while it is off, because it starts at the next read of the chain, and before anything has read it', () => {
    const w = world()
    const of = healthOver(w)
    expect(of(GNOSIS_LIGHT_CLIENT_ID)).toEqual({ status: 'working' })
    w.light = { state: 'synced', summary: '', gnosis: { state: 'off', summary: '' } }
    expect(of(GNOSIS_LIGHT_CLIENT_ID)).toEqual({ status: 'working' })
  })

  it('is starting while it starts or catches up, and works once it follows the chain', () => {
    const w = world()
    const of = healthOver(w)
    w.light = { state: 'synced', summary: '', gnosis: { state: 'starting', summary: '' } }
    expect(of(GNOSIS_LIGHT_CLIENT_ID)).toEqual({ status: 'starting' })
    w.light = { state: 'synced', summary: '', gnosis: { state: 'syncing', summary: '' } }
    expect(of(GNOSIS_LIGHT_CLIENT_ID)).toEqual({ status: 'starting' })
    w.light = { state: 'synced', summary: '', gnosis: { state: 'synced', summary: '' } }
    expect(of(GNOSIS_LIGHT_CLIENT_ID)).toEqual({ status: 'working' })
  })

  it('fails with the words of its own view, and does not make the Ethereum client fail', () => {
    const w = world()
    const of = healthOver(w)
    w.light = { state: 'synced', summary: '', gnosis: { state: 'failed', summary: 'Failed: no recent Gnosis Chain checkpoint could be fetched.' } }
    expect(of(GNOSIS_LIGHT_CLIENT_ID)).toEqual({ status: 'failing', reason: 'Failed: no recent Gnosis Chain checkpoint could be fetched.', since: 1000, strikes: 1 })
    expect(of(HELIOS_ID)).toEqual({ status: 'working' })
  })

  it('follows the switch of the light client, which turns both off', () => {
    const w = world()
    const of = healthOver(w)
    w.forcedOff = true
    expect(of(GNOSIS_LIGHT_CLIENT_ID)).toEqual({ status: 'needs-setup', reason: 'Turned off for this run' })
    w.forcedOff = false
    w.settings['web3.lightClient'] = false
    expect(of(GNOSIS_LIGHT_CLIENT_ID)).toEqual({ status: 'needs-setup', reason: 'Turned off in Settings' })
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

  it('has the row the eth:// integration declares need an Ethereum node, as the .eth resolver does', () => {
    const w = world()
    const of = healthOver(w)
    const ethfs = ETHFS_LOAD_ROW_ID
    expect(of(ethfs)).toEqual({ status: 'working' })
    w.settings['web3.lightClient'] = false
    expect(of(ethfs)).toEqual({ status: 'needs-setup', reason: 'no Ethereum node', code: 'ETH_NET_0_1_READONLY' })
    expect(of(loadEntryId('swarm-node'))).not.toMatchObject({ code: 'ETH_NET_0_1_READONLY' })
  })

  it('has the row the web3:// integration declares need that integration, on and running, and the Ethereum node it reads through', () => {
    const w = world()
    const of = healthOver(w)
    const row = `${WEB3_ROW_ID}@web3`
    const reader = w.entries.find((entry) => entry.id === WEB3_ROW_ID) as IntegrationEntry
    expect(of(row)).toEqual({ status: 'working' })
    w.settings['web3.lightClient'] = false
    expect(of(row)).toEqual({ status: 'needs-setup', reason: 'no Ethereum node', code: 'ETH_NET_0_1_READONLY' })
    w.settings['web3.lightClient'] = true
    w.hosted.set(reader.principal as string, { status: 'failing', reason: 'did not answer 3 times', since: 4_000, strikes: 3 })
    expect(of(row)).toEqual({ status: 'needs-setup', reason: 'web3:// on Ethereum, which reads it, is not running' })
    w.hosted.delete(reader.principal as string)
    for (const state of ['off', 'idle'] as const) {
      w.entries = (setState(w.entries, { id: WEB3_ROW_ID, key: 'web3' }, state) as { entries: readonly IntegrationEntry[] }).entries
      expect(of(row)).toEqual({ status: 'needs-setup', reason: 'web3:// on Ethereum, which reads it, is not on' })
    }
    w.entries = (setState(w.entries, { id: WEB3_ROW_ID, key: 'web3' }, 'on') as { entries: readonly IntegrationEntry[] }).entries
    w.revoked = new Map([[WEB3_ROW_ID, 'It sent addresses away.']])
    expect(of(row)).toEqual({ status: 'needs-setup', reason: 'web3:// on Ethereum, which reads it, is not on' })
    w.revoked = new Map()
    w.entries = w.entries.filter((entry) => entry.id !== WEB3_ROW_ID)
    expect(of(row)).toEqual({ status: 'needs-setup', reason: 'the integration that reads it is not installed' })
    expect(of(ETHFS_LOAD_ROW_ID)).not.toMatchObject({ reason: 'the integration that reads it is not installed' })
  })

  it('has each payment facilitator need the node and the service its executors ask, so a node that is off shows on the facilitators that cannot do without it and on no other', () => {
    const w = world()
    const of = healthOver(w)
    const off = (id: string, key: string): void => { w.entries = (setState(w.entries, { id, key }, 'off') as { entries: readonly IntegrationEntry[] }).entries }
    const on = (id: string, key: string): void => { w.entries = (setState(w.entries, { id, key }, 'on') as { entries: readonly IntegrationEntry[] }).entries }
    for (const id of [UNISWAP_ID, DIRECT_TRANSFER_ID, BOLTZ_FACILITATOR_ID, THORCHAIN_ID]) expect(of(id)).toEqual({ status: 'working' })
    w.settings['web3.lightClient'] = false
    expect(of(UNISWAP_ID)).toEqual({ status: 'needs-setup', reason: 'no Ethereum node', code: 'ETH_NET_0_1_READONLY' })
    expect(of(THORCHAIN_ID)).toEqual({ status: 'needs-setup', reason: 'no Ethereum node', code: 'ETH_NET_0_1_READONLY' })
    expect(of(BOLTZ_FACILITATOR_ID)).toEqual({ status: 'working' })
    w.settings['web3.lightClient'] = true
    off(BITCOIN_ROW_ID, 'BTC_NET_0_1')
    expect(of(BOLTZ_FACILITATOR_ID)).toEqual({ status: 'needs-setup', reason: 'no Bitcoin node', code: 'BTC_NET_0_1_READONLY' })
    expect(of(THORCHAIN_ID)).toEqual({ status: 'needs-setup', reason: 'no Bitcoin node', code: 'BTC_NET_0_1_READONLY' })
    expect(of(UNISWAP_ID)).toEqual({ status: 'working' })
    on(BITCOIN_ROW_ID, 'BTC_NET_0_1')
    off(BOLTZ_NODE_ID, 'BOLTZ_NET_0_1')
    expect(of(BOLTZ_FACILITATOR_ID)).toEqual({ status: 'needs-setup', reason: 'no Boltz node', code: 'BOLTZ_NET_0_1' })
    expect(of(THORCHAIN_ID)).toEqual({ status: 'working' })
    off(THORNODE_ROW_ID, THORNODE_CODE)
    expect(of(THORCHAIN_ID)).toEqual({ status: 'needs-setup', reason: 'no THORChain node', code: 'THORNODE_NET_0_1' })
  })

  it('has the direct transfer, which pays in the coin it is asked to pay, need setup only when neither coin can be paid', () => {
    const w = world()
    const of = healthOver(w)
    const off = (id: string, key: string): void => { w.entries = (setState(w.entries, { id, key }, 'off') as { entries: readonly IntegrationEntry[] }).entries }
    const on = (id: string, key: string): void => { w.entries = (setState(w.entries, { id, key }, 'on') as { entries: readonly IntegrationEntry[] }).entries }
    expect(of(DIRECT_TRANSFER_ID)).toEqual({ status: 'working' })
    // A person who pays in Ether switches the Bitcoin node off: Bitcoin is not paid, Ether still is, and nothing is wrong.
    off(BITCOIN_ROW_ID, 'BTC_NET_0_1')
    expect(of(DIRECT_TRANSFER_ID)).toEqual({ status: 'working' })
    // The Ethereum node is off too: no coin can be paid, and the first use nothing answers is named.
    w.settings['web3.lightClient'] = false
    expect(of(DIRECT_TRANSFER_ID)).toEqual({ status: 'needs-setup', reason: 'no Ethereum node', code: 'ETH_NET_0_1_READONLY' })
    // A person who pays in Bitcoin has the Ethereum node off alone.
    on(BITCOIN_ROW_ID, 'BTC_NET_0_1')
    expect(of(DIRECT_TRANSFER_ID)).toEqual({ status: 'working' })
    // A family answered in part is not whole: the Bitcoin wallet is off and the Ethereum node is off.
    off(BTC_CRYPTO_ID, 'BTC_0_1')
    expect(of(DIRECT_TRANSFER_ID)).toEqual({ status: 'needs-setup', reason: 'no Ethereum node', code: 'ETH_NET_0_1_READONLY' })
    // The Ethereum node is back: the Ethereum family is whole again whatever the Bitcoin wallet does.
    w.settings['web3.lightClient'] = true
    expect(of(DIRECT_TRANSFER_ID)).toEqual({ status: 'working' })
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
    expect(nounFor('BOLTZ_NET_0_1')).toBe('Boltz node')
    expect(nounFor('THORNODE_NET_0_1')).toBe('THORChain node')
    expect(nounFor('ETH_0_1')).toBe('Ethereum wallet')
    expect(nounFor('BTC_0_1')).toBe('Bitcoin wallet')
    expect(nounFor('XMR_0_1')).toBe('provider of XMR_0_1')
  })
})

describe('whether a row can answer a use', () => {
  const rowOf = (w: World, id: string): IntegrationEntry => w.entries.find((entry) => entry.id === id) as IntegrationEntry

  it('is so while the row works or starts, and not while its switch in Settings is off or the client still syncs', () => {
    const w = world()
    const health = builtinHealthOver(w)
    const helios = rowOf(w, HELIOS_ID)
    expect(health.serves(helios)).toBe(true)
    w.light = { state: 'starting', summary: '' }
    expect(health.serves(helios)).toBe(true)
    w.light = { state: 'syncing', summary: '' }
    expect(health.serves(helios)).toBe(false)
    w.light = { state: 'synced', summary: '' }
    w.settings['web3.lightClient'] = false
    expect(health.serves(helios)).toBe(false)
    w.settings['web3.lightClient'] = true
    w.forcedOff = true
    expect(health.serves(helios)).toBe(false)
  })

  it('does not ask what the row uses itself: the .eth resolver answers while it needs an Ethereum node', () => {
    const w = world()
    const health = builtinHealthOver(w)
    w.settings['web3.lightClient'] = false
    expect(health.healthOf(rowOf(w, ENS_ID))).toMatchObject({ status: 'needs-setup', code: 'ETH_NET_0_1_READONLY' })
    expect(health.serves(rowOf(w, ENS_ID))).toBe(true)
  })

  it('leaves a use unanswered exactly where the status of a row says there is no node for it', () => {
    const states: Array<{ words: string, apply: (w: World) => void }> = [
      { words: 'everything works', apply: () => {} },
      { words: 'the light client is switched off in Settings', apply: (w) => { w.settings['web3.lightClient'] = false } },
      { words: 'the light client is off for this run', apply: (w) => { w.forcedOff = true } },
      { words: 'the light client still syncs', apply: (w) => { w.light = { state: 'syncing', summary: '' } } },
      { words: 'the Bitcoin node is off', apply: (w) => { w.entries = (setState(w.entries, { id: BITCOIN_ROW_ID, key: 'BTC_NET_0_1' }, 'off') as { entries: readonly IntegrationEntry[] }).entries } },
      { words: 'neither coin has a node', apply: (w) => { w.settings['web3.lightClient'] = false; w.entries = (setState(w.entries, { id: BITCOIN_ROW_ID, key: 'BTC_NET_0_1' }, 'off') as { entries: readonly IntegrationEntry[] }).entries } }
    ]
    for (const state of states) {
      const w = world()
      state.apply(w)
      const health = builtinHealthOver(w)
      for (const id of [ENS_ID, UNISWAP_ID, DIRECT_TRANSFER_ID, BOLTZ_FACILITATOR_ID, THORCHAIN_ID]) {
        const row = rowOf(w, id)
        const warned = usesFactsOf(row, w.entries, undefined, { serves: health.serves }).filter((fact) => !fact.optional && !fact.answered && !fact.spared).map((fact) => fact.code)
        const status = health.healthOf(row)
        const lacks = status.status === 'needs-setup' && 'code' in status ? status.code : undefined
        expect({ state: state.words, id, warned: warned.length > 0, first: warned[0] }).toEqual({ state: state.words, id, warned: lacks !== undefined, first: lacks })
      }
    }
  })
})

describe('the health of an installed integration with a host', () => {
  const entryOf = (w: World): IntegrationEntry => w.entries.find((entry) => !browser(entry)) as IntegrationEntry
  const withNode = (): World => {
    const w = world()
    w.entries = seeded(...describeBuiltins({ modules: [] }), installed(nodeDeclaration('node', ['ETH_NET_0_1']), 'ETH_NET_0_1'))
    return w
  }

  it('works while its host says nothing, and is starting while the host is being made', () => {
    const w = withNode()
    const of = healthOver(w)
    const principal = entryOf(w).principal as string
    expect(of(entryOf(w).id)).toEqual({ status: 'working' })
    w.hosted.set(principal, { status: 'starting' })
    expect(of(entryOf(w).id)).toEqual({ status: 'starting' })
  })

  it('is failing with the strikes and the moment the host reports, not a count of one', () => {
    const w = withNode()
    const of = healthOver(w, () => 9_999)
    w.hosted.set(entryOf(w).principal as string, { status: 'failing', reason: 'did not answer 3 times', since: 4_000, strikes: 3 })
    expect(of(entryOf(w).id)).toEqual({ status: 'failing', reason: 'did not answer 3 times', since: 4_000, strikes: 3 })
  })

  it('shows the words the integration reported, as the host gives them, and no longer once the host clears them', () => {
    const w = withNode()
    const of = healthOver(w)
    const row = entryOf(w)
    w.hosted.set(row.principal as string, { status: 'failing', reason: `${row.name} says the operators disagree, 3 times`, since: 4_000, strikes: 3 })
    expect(of(row.id)).toEqual({ status: 'failing', reason: `${row.name} says the operators disagree, 3 times`, since: 4_000, strikes: 3 })
    w.hosted.delete(row.principal as string)
    expect(of(row.id)).toEqual({ status: 'working' })
  })

  it('needs setup for the reason the host gives', () => {
    const w = withNode()
    const of = healthOver(w)
    w.hosted.set(entryOf(w).principal as string, { status: 'needs-setup', reason: 'no Bitcoin node' })
    expect(of(entryOf(w).id)).toEqual({ status: 'needs-setup', reason: 'no Bitcoin node' })
  })

  it('keeps the mark that Orivon could not start the host, which a person\'s own setup never carries', () => {
    const w = withNode()
    const of = healthOver(w)
    const principal = entryOf(w).principal as string
    w.hosted.set(principal, { status: 'needs-setup', reason: 'Could not start in the background', startFailed: true })
    expect(of(entryOf(w).id)).toEqual({ status: 'needs-setup', reason: 'Could not start in the background', startFailed: true })
    w.hosted.set(principal, { status: 'needs-setup', reason: 'Waiting for a key' })
    expect(of(entryOf(w).id)).toEqual({ status: 'needs-setup', reason: 'Waiting for a key' })
  })

  it('says in its row and in the report that a principal the start holds back is not started, also when the integration is removed and added again', () => {
    const w = withNode()
    const of = healthOver(w)
    const row = entryOf(w)
    const principal = row.principal as string
    const hold = createRemovalHold()
    const condition = heldCondition(hold, () => undefined)
    expect(condition(principal)).toBeUndefined()
    hold.refuse(principal, 'Not started in this run: a rule of this version refused it.')
    // The person removes it and adds it again: the removal's own hold comes and goes, and the start's stays.
    hold.refuse(principal)
    hold.allow(principal)
    const held = condition(principal)
    expect(held).toEqual({ status: 'needs-setup', reason: 'Not started in this run: a rule of this version refused it.', startFailed: true })
    w.hosted.set(principal, held!)
    expect(of(row.id)).toEqual(held)
    expect(integrationProblem({ id: row.id, name: row.name, typeWords: 'network node', health: of(row.id) })).toMatchObject({ code: 'not-started', summary: 'An integration you installed (network node): Could not start.' })
    // A removal alone leaves nothing to say, and the principal of a hold that is over says nothing again.
    hold.refuse('removed')
    expect(condition('removed')).toBeUndefined()
    hold.allow('removed')
    hold.refuse('over', 'Not started.')
    hold.allow('over')
    expect(condition('over')).toBeUndefined()
  })

  it('still needs setup for a use nothing answers when its host says nothing', () => {
    const w = world()
    w.entries = seeded(...describeBuiltins({ modules: [] }), installed({ type: 'crypto', id: 'coin', name: 'COIN', codes: ['XMR_0_1'], uses: [{ code: 'XMR_NET_0_1' }] } as never, 'XMR_0_1'))
    const of = healthOver(w)
    expect(of(entryOf(w).id)).toMatchObject({ status: 'needs-setup', code: 'XMR_NET_0_1' })
  })

  it('needs setup, saying which node answers instead, when its document lacks a function its code gained', () => {
    const w = world()
    w.entries = seeded(...describeBuiltins({ modules: [] }), installed(nodeDeclaration('node', ['BTC_NET_0_1']), 'BTC_NET_0_1'))
    const of = healthOver(w)
    const row = entryOf(w)
    w.lacks.set(row.principal as string, [{ code: 'BTC_NET_0_1', missing: ['getOutspend'] }])
    const answering = w.entries.filter((entry) => entry.key === 'BTC_NET_0_1' && entry.id !== row.id && entry.state === 'on').sort((a, b) => a.order - b.order)[0] as IntegrationEntry
    expect(of(row.id)).toEqual({ status: 'needs-setup', reason: `it lacks the function getOutspend of BTC_NET_0_1, which Orivon added after it was built, so Orivon skips it for Bitcoin node calls and ${answering.name} answers them instead` })
  })

  it('names every missing function, and says when nothing else answers', () => {
    const w = world()
    w.entries = seeded(...describeBuiltins({ modules: [] }), installed(nodeDeclaration('node', ['BTC_NET_0_1']), 'BTC_NET_0_1')).map((entry) => browser(entry) && entry.key === 'BTC_NET_0_1' ? { ...entry, state: 'off' as const } : entry)
    const of = healthOver(w)
    w.lacks.set(entryOf(w).principal as string, [{ code: 'BTC_NET_0_1', missing: ['getOutspend', 'getRaw'] }])
    expect(of(entryOf(w).id)).toMatchObject({ status: 'needs-setup', reason: expect.stringContaining('the functions getOutspend, getRaw of BTC_NET_0_1') as string })
    expect(of(entryOf(w).id)).toMatchObject({ reason: expect.stringContaining('nothing else answers them') as string })
  })

  it('ignores a code it does not declare, and works again once the host no longer lacks it', () => {
    const w = withNode()
    const of = healthOver(w)
    const principal = entryOf(w).principal as string
    w.lacks.set(principal, [{ code: 'BTC_NET_0_1', missing: ['getOutspend'] }])
    expect(of(entryOf(w).id)).toEqual({ status: 'working' })
    w.lacks.set(principal, [{ code: 'ETH_NET_0_1', missing: ['call'] }])
    expect(of(entryOf(w).id)).toMatchObject({ status: 'needs-setup' })
    w.lacks.delete(principal)
    expect(of(entryOf(w).id)).toEqual({ status: 'working' })
  })

  /** Rows of one code installed from each origin, each lacking a function of it, with the browser's own rows for the code turned off so that no working row stands behind them. */
  const lackingRows = (origins: readonly string[]): { w: World, rows: IntegrationEntry[] } => {
    const w = world()
    w.entries = seeded(...describeBuiltins({ modules: [] }), ...origins.map((origin) => installed(nodeDeclaration('node', ['BTC_NET_0_1']), 'BTC_NET_0_1', origin)))
      .map((entry) => browser(entry) && entry.key === 'BTC_NET_0_1' ? { ...entry, state: 'off' as const } : entry)
    const rows = w.entries.filter((entry) => !browser(entry))
    for (const row of rows) w.lacks.set(row.principal as string, [{ code: 'BTC_NET_0_1', missing: ['getOutspend'] }])
    return { w, rows }
  }

  it('says nothing else answers when the only other row of its code lacks a function too', () => {
    const { w, rows } = lackingRows([ORIGIN, OTHER_ORIGIN])
    const of = healthOver(w)
    expect(rows).toHaveLength(2)
    for (const row of rows) expect(of(row.id)).toMatchObject({ status: 'needs-setup', reason: expect.stringContaining('nothing else answers them') as string })
  })

  it('does not go round three rows that all lack a function, and names the row that works behind them', () => {
    const { w, rows } = lackingRows([ORIGIN, OTHER_ORIGIN, 'https://third.example'])
    const of = healthOver(w)
    expect(rows).toHaveLength(3)
    for (const row of rows) expect(of(row.id)).toMatchObject({ reason: expect.stringContaining('nothing else answers them') as string })
    const builtin = w.entries.find((entry) => browser(entry) && entry.key === 'BTC_NET_0_1') as IntegrationEntry
    w.entries = w.entries.map((entry) => entry.id === builtin.id && entry.key === builtin.key ? { ...entry, state: 'on' as const } : entry)
    for (const row of rows) expect(of(row.id)).toMatchObject({ reason: expect.stringContaining(`${builtin.name} answers them instead`) as string })
  })

  it('takes a lack for the row of the code it concerns, not for every code the integration declares', () => {
    const w = world()
    const declaration = nodeDeclaration('node', ['ETH_NET_0_1', 'BTC_NET_0_1'])
    w.entries = seeded(...describeBuiltins({ modules: [] }), installed(declaration, 'ETH_NET_0_1'), installed(declaration, 'BTC_NET_0_1'))
    const of = healthOver(w)
    const ethereum = w.entries.find((entry) => !browser(entry) && entry.key === 'ETH_NET_0_1') as IntegrationEntry
    w.lacks.set(ethereum.principal as string, [{ code: 'ETH_NET_0_1', missing: ['call'] }])
    expect(w.entries.filter((entry) => entry.id === ethereum.id)).toHaveLength(2)
    expect(of(ethereum.id, 'ETH_NET_0_1')).toMatchObject({ status: 'needs-setup', reason: expect.stringContaining('of ETH_NET_0_1') as string })
    expect(of(ethereum.id, 'BTC_NET_0_1')).toEqual({ status: 'working' })
  })

  it('takes a lack of the code a row answers for a row keyed by something other than a code, such as a namespace', () => {
    const w = world()
    w.entries = seeded(...describeBuiltins({ modules: [] }), installed(resolverDeclaration('res', ['eth']), 'eth'))
    const row = w.entries.find((entry) => !browser(entry)) as IntegrationEntry
    w.lacks.set(row.principal as string, [{ code: 'NAMES_0_1', missing: ['resolve'] }])
    expect(healthOver(w)(row.id)).toMatchObject({ status: 'needs-setup', reason: expect.stringContaining('it lacks the function resolve of NAMES_0_1') as string })
  })

  it('does not count a working row of another code of the same integration as answering the code that integration lacks a function of', () => {
    const w = world()
    const dual = nodeDeclaration('dual', ['ETH_NET_0_1', 'BTC_NET_0_1'])
    const user = { ...resolverDeclaration('user', ['eth']), uses: [{ code: 'ETH_NET_0_1' }] } as never
    w.entries = seeded(...describeBuiltins({ modules: [] }), installed(dual, 'ETH_NET_0_1'), installed(dual, 'BTC_NET_0_1'), installed(user, 'eth', OTHER_ORIGIN))
      .map((entry) => browser(entry) && entry.key.startsWith('ETH_NET_0_1') ? { ...entry, state: 'off' as const } : entry)
    const of = healthOver(w)
    const ethereum = w.entries.find((entry) => !browser(entry) && entry.key === 'ETH_NET_0_1') as IntegrationEntry
    const dependent = w.entries.find((entry) => !browser(entry) && entry.type === 'name-resolution') as IntegrationEntry
    expect(of(dependent.id)).toEqual({ status: 'working' })
    w.lacks.set(ethereum.principal as string, [{ code: 'ETH_NET_0_1', missing: ['getProof'] }])
    expect(of(ethereum.id, 'ETH_NET_0_1')).toMatchObject({ status: 'needs-setup', reason: expect.stringContaining('nothing else answers them') as string })
    expect(of(ethereum.id, 'BTC_NET_0_1')).toEqual({ status: 'working' })
    expect(of(dependent.id)).toEqual({ status: 'needs-setup', reason: 'no Ethereum node', code: 'ETH_NET_0_1' })
  })

  it('never asks the host about a built-in row', () => {
    const w = withNode()
    w.hosted.set(HELIOS_ID, { status: 'failing', reason: 'not for a built-in', since: 1, strikes: 3 })
    expect(healthOver(w)(HELIOS_ID)).toEqual({ status: 'working' })
  })
})

describe('the health of an installed Account whose saved keys cannot be trusted', () => {
  const rowOf = (w: World): IntegrationEntry => w.entries.find((entry) => !browser(entry)) as IntegrationEntry
  const withAccount = (): World => {
    const w = world()
    w.entries = seeded(...describeBuiltins({ modules: [] }), installed({ type: 'account', id: 'acct', name: 'Savings', descriptors: [{ algorithm: { mode: 'hd-wallet', scheme: 'secp256k1-ecdsa', capabilities: ['sign'] }, key: { keyList: ['m/9\'/0\'/{*}'], held: 'here' }, context: { maxPayloadSize: 4096 } }] } as never, 'account'))
    return w
  }

  it('needs setup in the words the keys give, with the way out, and works once they hold again', () => {
    const w = withAccount()
    const of = healthOver(w)
    const row = rowOf(w)
    expect(of(row.id)).toEqual({ status: 'working' })
    w.keysHeldBack.set(row.principal as string, 'the keys saved for this Account cannot be read; remove the Account and add it again')
    expect(of(row.id)).toEqual({ status: 'needs-setup', reason: 'the keys saved for this Account cannot be read; remove the Account and add it again' })
    w.keysHeldBack.clear()
    expect(of(row.id)).toEqual({ status: 'working' })
  })

  it('is asked for an Account alone: another kind of integration works whatever the keys say', () => {
    const w = world()
    w.entries = seeded(...describeBuiltins({ modules: [] }), installed(nodeDeclaration('node', ['ETH_NET_0_1']), 'ETH_NET_0_1'))
    const row = rowOf(w)
    w.keysHeldBack.set(row.principal as string, 'held back')
    expect(healthOver(w)(row.id)).toEqual({ status: 'working' })
  })
})

describe('the health of the built-in Account', () => {
  it('is what the wallet says of it: starting, then needing setup in its words, then working once an account is there', () => {
    const w = world()
    const of = healthOver(w)
    w.account = { status: 'starting' }
    expect(of(MNEMONIC_ACCOUNT_ID)).toEqual({ status: 'starting' })
    w.account = { status: 'needs-setup', reason: 'no OS keyring' }
    expect(of(MNEMONIC_ACCOUNT_ID)).toEqual({ status: 'needs-setup', reason: 'no OS keyring' })
    w.account = { status: 'working' }
    expect(of(MNEMONIC_ACCOUNT_ID)).toEqual({ status: 'working' })
  })

  it('is off when the person switched the row off, whatever the wallet says', () => {
    const w = world()
    w.account = { status: 'needs-setup', reason: 'no OS keyring' }
    w.entries = (setState(w.entries, { id: MNEMONIC_ACCOUNT_ID, key: 'account' }, 'off') as { entries: readonly IntegrationEntry[] }).entries
    expect(healthOver(w)(MNEMONIC_ACCOUNT_ID)).toEqual({ status: 'off' })
  })

  it('works when no wallet source was handed in', () => {
    const w = world()
    const health = createBuiltinHealth({
      settings: { get: () => undefined },
      lightClient: { view: () => w.light, forcedOff: () => false },
        swarm: { state: () => w.swarm },
      nym: { state: () => w.nym },
      entries: () => w.entries,
      revocationOf: () => undefined,
      hasProvider: () => false,
      onChange: () => () => {}
    })
    expect(health.healthOf(w.entries.find((entry) => entry.id === MNEMONIC_ACCOUNT_ID) as IntegrationEntry)).toEqual({ status: 'working' })
  })
})

describe('the health of the built-in Bitcoin and prices nodes', () => {
  it.each([BITCOIN_ROW_ID, PRICES_ROW_ID])('works until the host of the %s node reports it failing, and then reads the failure, since it began; once it answers it works again', (id) => {
    const w = world()
    w.entries = seeded(...describeBuiltins({ modules: [] }))
    const of = healthOver(w)
    const principal = w.entries.find((entry) => entry.id === id)?.principal as string
    expect(of(id)).toEqual({ status: 'working' })
    w.hosted.set(principal, { status: 'failing', reason: 'did not answer 3 times', since: 700, strikes: 3 })
    expect(of(id)).toEqual({ status: 'failing', reason: 'did not answer 3 times', since: 700, strikes: 3 })
    w.hosted.delete(principal)
    expect(of(id)).toEqual({ status: 'working' })
  })
})

describe('the health of the built-in EthFS node', () => {
  it('reads its own failures as the Bitcoin node does, and a failure of the one does not fail the other', () => {
    const w = world()
    const of = healthOver(w)
    expect(of(ETHFS_NODE_ID)).toEqual({ status: 'working' })
    w.nodes.set(ETHFS_NODE_ID, { reason: 'did not answer 3 times', since: 900, strikes: 3 })
    expect(of(ETHFS_NODE_ID)).toEqual({ status: 'failing', reason: 'did not answer 3 times', since: 900, strikes: 3 })
    expect(of(BITCOIN_ROW_ID)).toEqual({ status: 'working' })
    w.nodes.clear()
    expect(of(ETHFS_NODE_ID)).toEqual({ status: 'working' })
  })
})

describe('the health of a facilitator whose leg a payment is stuck at', () => {
  it('is failing with the payment\'s words, and the row works again once the payment goes on', () => {
    const w = world()
    const stuck = new Map<string, { reason: string, since: number }>()
    const health = createBuiltinHealth({
      settings: { get: (key) => w.settings[key] }, lightClient: { view: () => w.light, forcedOff: () => w.forcedOff }, swarm: { state: () => w.swarm },
      nym: { state: () => w.nym }, entries: () => w.entries, revocationOf: () => undefined, hasProvider: () => true, paymentCondition: (id) => stuck.get(id), onChange: () => () => {}, now: () => 1000
    })
    const row = w.entries.find((entry) => entry.type === 'payment') as IntegrationEntry
    expect(health.healthOf(row).status).toBe('working')
    stuck.set(row.id, { reason: 'a payment is stuck: it is waiting for your signature', since: 7 })
    expect(health.healthOf(row)).toMatchObject({ status: 'failing', reason: 'a payment is stuck: it is waiting for your signature', since: 7 })
    stuck.clear()
    expect(health.healthOf(row).status).toBe('working')
  })

  it('is not what a site that may list the integrations reads: the listed health of the row is its own, with no payment in it', () => {
    const w = world()
    const stuck = new Map<string, { reason: string, since: number }>()
    const health = createBuiltinHealth({
      settings: { get: (key) => w.settings[key] }, lightClient: { view: () => w.light, forcedOff: () => w.forcedOff }, swarm: { state: () => w.swarm },
      nym: { state: () => w.nym }, entries: () => w.entries, revocationOf: (entry) => w.revoked.get(entry.id), hasProvider: () => true, paymentCondition: (id) => stuck.get(id), onChange: () => () => {}, now: () => 1000
    })
    const row = w.entries.find((entry) => entry.type === 'payment') as IntegrationEntry
    const before = health.listedHealthOf(row)
    stuck.set(row.id, { reason: 'a payment is stuck: your refund is waiting for your signature', since: 7 })
    expect(health.healthOf(row)).toMatchObject({ status: 'failing', since: 7 })
    expect(health.listedHealthOf(row)).toEqual(before)
    expect(health.listedHealthOf(row)).toEqual({ status: 'working' })
    // What the row is for itself is still told: Orivon turned it off.
    w.revoked = new Map([[row.id, 'It sent addresses away.']])
    expect(health.listedHealthOf(row)).toEqual({ status: 'off', reason: 'Turned off by Orivon: It sent addresses away.' })
  })

  it('leaves a row of another type alone', () => {
    const w = world()
    const health = createBuiltinHealth({
      settings: { get: (key) => w.settings[key] }, lightClient: { view: () => w.light, forcedOff: () => w.forcedOff }, swarm: { state: () => w.swarm },
      nym: { state: () => w.nym }, entries: () => w.entries, revocationOf: () => undefined, hasProvider: () => true, paymentCondition: () => ({ reason: 'x', since: 1 }), onChange: () => () => {}, now: () => 1000
    })
    expect(health.healthOf(w.entries.find((entry) => entry.id === SWARM_NODE_ID) as IntegrationEntry).status).not.toBe('failing')
  })
})
