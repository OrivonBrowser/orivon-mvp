// The IPFS card says what the host does: its node is "on" while a row that reads IPFS through the node is read and not Off, and the gateways are "on" while a row that reads the network
// only is On. These read both from the rows the IPFS package declares, in a registry that holds the package, with nothing of what an earlier build called the rows.
import { describe, expect, it } from 'vitest'
import { setState } from '../../../integrations/registry-edit.js'
import { createIntegrationsService } from '../../integrations/integrations-service.js'
import type { IntegrationsService } from '../../integrations/integrations-service.js'
import { builtinEnv, seedBuiltins } from '../../integrations/seed-builtins.js'
import { IPFS_GATEWAYS_ROW, IPFS_NODE_ROW, IPFS_PACKET_ORIGIN, installIpfsPacket } from '../../integrations/tests/ipfs-packet.test-helpers.js'
import { profile } from '../../integrations/tests/support.js'
import { createNetworksSource } from '../networks-source.js'
import type { NetworksEnv } from '../networks-source.js'
import { nodeCardSourcesOf } from '../../verifier/host-config.js'

function registry (): IntegrationsService {
  const service = createIntegrationsService({ userData: profile(), privateSession: false, log: () => {} })
  seedBuiltins(service, builtinEnv())
  installIpfsPacket(service)
  return service
}
const set = (service: IntegrationsService, row: { id: string, key: string }, mode: 'on' | 'ask' | 'off'): void => { expect(service.change((rows) => setState(rows, row, mode)).ok).toBe(true) }
const NODE = { id: IPFS_NODE_ROW, key: 'ipfs' }
const GATEWAYS = { id: IPFS_GATEWAYS_ROW, key: 'ipfs' }

describe('the IPFS sources the Networks card reads', () => {
  it('say the node is the source while its row is On or Ask, and that it is not while the person\'s row is Off', () => {
    const service = registry()
    expect(nodeCardSourcesOf(service), 'the package declares the node row On and the gateways row Ask').toEqual({ node: true, gateways: false })
    set(service, NODE, 'ask')
    expect(nodeCardSourcesOf(service).node).toBe(true)
    set(service, NODE, 'off')
    expect(nodeCardSourcesOf(service)).toEqual({ node: false, gateways: false })
  })

  it('say the gateways are On only while the network-only row is On, whatever the node row does', () => {
    const service = registry()
    set(service, NODE, 'off')
    set(service, GATEWAYS, 'on')
    expect(nodeCardSourcesOf(service)).toEqual({ node: false, gateways: true })
    set(service, NODE, 'on')
    expect(nodeCardSourcesOf(service)).toEqual({ node: true, gateways: true })
    set(service, GATEWAYS, 'ask')
    expect(nodeCardSourcesOf(service).gateways).toBe(false)
  })

  it('say the node is not the source when nothing reads its row: the package\'s ipfs row is off, or no package is installed', () => {
    const service = registry()
    const reader = service.entries().find((entry) => entry.type === 'protocol' && entry.key === 'ipfs' && entry.origin === IPFS_PACKET_ORIGIN)!
    set(service, reader, 'off')
    expect(nodeCardSourcesOf(service)).toEqual({ node: false, gateways: false })
    const none = createIntegrationsService({ userData: profile(), privateSession: false, log: () => {} })
    seedBuiltins(none, builtinEnv())
    expect(nodeCardSourcesOf(none), 'a registry with no IPFS package reads no IPFS from anywhere').toEqual({ node: false, gateways: false })
  })
})

describe('the IPFS card, over a registry that holds the package', () => {
  /** An environment with nothing running, whose load order is the registry's own. */
  function envOver (service: IntegrationsService): NetworksEnv {
    const quiet = (): (() => void) => () => {}
    return {
      now: () => 5_000_000,
      loadOrder: { rows: () => [], nodeSources: () => nodeCardSourcesOf(service), useNodeCardSource: () => true, useRowMode: () => false, onChange: (listener) => service.onChange(listener) },
      settings: { get: () => true as never, set: () => ({ ok: true }), onChange: quiet },
      lightClient: { view: () => ({ state: 'waiting', summary: '', checkpoint: '', about: '', endpoints: [] }), forcedOff: () => false, onChange: quiet },
      ipfs: { state: () => ({ state: 'off' }), processInfo: () => undefined, onChange: quiet },
      swarm: { state: () => ({ state: 'off' }), processInfo: () => undefined, onChange: quiet },
      traffic: () => ({ active: 0, bytes: 0 }),
      nodesThroughTunnel: () => false,
      nym: { state: () => ({ state: 'off' }), tunnels: () => ({ connecting: 0, ready: 0 }), processInfo: () => undefined, onChange: quiet },
      metrics: () => []
    }
  }

  it('shows the node Off when the person\'s node row is Off, and On again when it is turned on', () => {
    const service = registry()
    const source = createNetworksSource(envOver(service))
    const card = (): unknown => source.view().cards.find((each) => each.id === 'ipfs')
    expect(card()).toMatchObject({ on: true })
    set(service, NODE, 'off')
    expect(card()).toMatchObject({ on: false, status: 'Off' })
    set(service, NODE, 'on')
    expect(card()).toMatchObject({ on: true })
  })
})
