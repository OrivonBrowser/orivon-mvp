// The IPFS node as the list of local nodes core follows knows it: the person's choice is the node row of "Load sites from", and while it is Off the node's controller says so, with the place to switch it on and the
// gateways named when their row is On, and starts nothing; a flip is noticed once and the controller's listeners hear it, so the Networks card and an ipfs:// page follow.
import type { App } from 'electron'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { setState } from '../../../../integrations/registry-edit.js'
import { createIntegrationsService } from '../../../../main/integrations/integrations-service.js'
import { builtinEnv, seedBuiltins } from '../../../../main/integrations/seed-builtins.js'
import { IPFS_NODE_ROW, IPFS_PACKET_ORIGIN, installIpfsPacket } from '../../../../main/integrations/tests/ipfs-packet.test-helpers.js'
import { installed, profile } from '../../../../main/integrations/tests/support.js'
import { createSubsystemContext, publishIntegrations } from '../../../../main/registry.js'
import { LOAD_ORDER_PLACE } from '../../../../protocols/resolution/load-order.js'
import { IPFS_NODE_DECLARATION, NODE_API_PORT } from '../../node/declaration.js'

afterEach(() => { vi.resetModules() })

async function subsystem (): Promise<typeof import('../node-subsystem.js')> {
  vi.resetModules()
  return await import('../node-subsystem.js')
}

const reasonOf = (state: { readonly state: string, readonly reason?: string }): string => state.state === 'off' ? state.reason ?? '' : ''

describe('the IPFS node while its row of the load order is Off', () => {
  it('says it is switched off and where the row is switched on, once the choice flips, and starts nothing', async () => {
    const ipfs = await subsystem()
    let rowUsed = true
    ipfs.configureIpfsNode({ readFromNode: () => rowUsed, gatewaysOn: () => false })
    expect(ipfs.ipfsNode.state(), 'no node is installed here').toEqual({ state: 'off', reason: ipfs.IPFS_NODE_MISSING })
    const heard = vi.fn()
    ipfs.ipfsNode.onChange(heard)
    expect(ipfs.ipfsChoiceFlipped(), 'nothing changed').toBe(false)
    rowUsed = false
    expect(ipfs.ipfsChoiceFlipped()).toBe(true)
    expect(ipfs.ipfsChoiceFlipped(), 'a flip is noticed once').toBe(false)
    expect(heard).toHaveBeenCalledTimes(1)
    expect(reasonOf(ipfs.ipfsNode.state())).toBe(ipfs.ipfsNodeSwitchedOff(false))
    expect(await ipfs.ipfsNode.ensure(), 'asking for the node starts nothing while the row is Off').toEqual({ state: 'off', reason: ipfs.ipfsNodeSwitchedOff(false) })
    expect(ipfs.ipfsNodeSwitchedOff(false)).toContain(LOAD_ORDER_PLACE.words)
    expect(ipfs.ipfsNodeSwitchedOff(false)).not.toContain('public gateways')
    rowUsed = true
    expect(ipfs.ipfsChoiceFlipped()).toBe(true)
    expect(ipfs.ipfsNode.state()).toEqual({ state: 'off', reason: ipfs.IPFS_NODE_MISSING })
  })

  it('names the public gateways while their row is On, and draws the reason again when that row changes while the node row stays Off', async () => {
    const ipfs = await subsystem()
    let gateways = true
    ipfs.configureIpfsNode({ readFromNode: () => false, gatewaysOn: () => gateways })
    expect(reasonOf(ipfs.ipfsNode.state())).toContain('public gateways')
    expect(reasonOf(ipfs.ipfsNode.state())).toContain(LOAD_ORDER_PLACE.words)
    const heard = vi.fn()
    ipfs.ipfsNode.onChange(heard)
    gateways = false
    expect(ipfs.ipfsChoiceFlipped(), 'the node row did not flip').toBe(false)
    expect(heard, 'the node\'s listeners heard the new reason').toHaveBeenCalledTimes(1)
    expect(reasonOf(ipfs.ipfsNode.state())).not.toContain('public gateways')
    expect(reasonOf(ipfs.ipfsNode.state())).toContain(LOAD_ORDER_PLACE.words)
  })
})

describe('the IPFS node as the list of nodes core follows knows it', () => {
  it('is lent under its name, with the words a site\'s evidence gives its endpoint and the row Settings gives it, and a flip of the person\'s choice reaches the list', async () => {
    const ipfs = await subsystem()
    const list = await import('../../../../main/verifier/local-nodes.js')
    let rowUsed = true
    ipfs.configureIpfsNode({ readFromNode: () => rowUsed, gatewaysOn: () => false })
    expect(list.eachLocalNode()).toHaveLength(0)
    ipfs.lendIpfsNode()
    expect(list.eachLocalNode()).toHaveLength(1)
    expect(list.eachLocalNode()[0]).toBe(ipfs.ipfsNode)
    expect(list.lentEndpointNames(undefined)).toEqual({ [ipfs.ipfsNode.endpoint()]: "Orivon's IPFS node" })
    expect(list.lentEndpointRows(undefined), 'Settings lists where the node listens, as it does for every node that lends a row').toEqual([{ label: 'IPFS node, on this computer', urls: [ipfs.ipfsNode.endpoint()] }])
    expect(list.localNodeEndpoint('ipfs-node')).toBe(ipfs.ipfsNode.endpoint())
    expect(list.localNodeChoicesFlipped()).toBe(false)
    rowUsed = false
    expect(list.localNodeChoicesFlipped()).toBe(true)
    expect(list.localNodeChoicesFlipped(), 'a flip is noticed once').toBe(false)
    expect(reasonOf(ipfs.ipfsNode.state())).toBe(ipfs.ipfsNodeSwitchedOff(false))
  })

  it('answers a port nothing listens on for a name no node is lent under', async () => {
    await subsystem()
    const list = await import('../../../../main/verifier/local-nodes.js')
    expect(list.localNodeEndpoint('ipfs-node')).toBe('http://127.0.0.1:0')
  })
})

describe('the IPFS package\'s door lends the node when the standards install', () => {
  /** A profile that holds the packet with the node's integration installed and the person's node row set as `mode`; the registry the door reads, and the list the verifier hands the node's rows to. */
  async function installedWith (mode: 'on' | 'off') {
    const service = createIntegrationsService({ userData: profile(), privateSession: false, log: () => {} })
    seedBuiltins(service, builtinEnv())
    for (const code of IPFS_NODE_DECLARATION.codes) expect(service.install(installed(IPFS_NODE_DECLARATION, code, IPFS_PACKET_ORIGIN)).ok).toBe(true)
    installIpfsPacket(service)
    expect(service.change((rows) => setState(rows, { id: IPFS_NODE_ROW, key: 'ipfs' }, mode)).ok).toBe(true)
    const ctx = createSubsystemContext({} as unknown as App, false)
    publishIntegrations(ctx, service)
    vi.resetModules()
    const list = await import('../../../../main/verifier/local-nodes.js')
    const door = await import('../index.js')
    door.installIpfsPackage(ctx, { folder: undefined, isPrivate: false })
    list.configureLocalNodes({ entries: () => service.entries() })
    return { service, list }
  }

  it('reads the person\'s node row: the node is read at the port its integration declares while the row is on, and says it is switched off, naming the table, while the row is Off', async () => {
    const { service, list } = await installedWith('on')
    const [node] = list.eachLocalNode()
    expect(node, 'the door lent the node').toBeDefined()
    expect(node?.endpoint()).toBe(`http://127.0.0.1:${String(NODE_API_PORT)}`)
    expect(list.localNodeEndpoint('ipfs-node'), 'the list gives the node\'s declared port under its name').toBe(`http://127.0.0.1:${String(NODE_API_PORT)}`)
    expect(node?.state()).toEqual({ state: 'ready', peers: 0 })
    expect(list.localNodeChoicesFlipped()).toBe(false)
    expect(service.change((rows) => setState(rows, { id: IPFS_NODE_ROW, key: 'ipfs' }, 'off')).ok).toBe(true)
    expect(list.localNodeChoicesFlipped(), 'the row flipped to Off').toBe(true)
    expect(reasonOf(node?.state() ?? { state: 'ready' })).toContain(LOAD_ORDER_PLACE.words)
    expect(service.change((rows) => setState(rows, { id: IPFS_NODE_ROW, key: 'ipfs' }, 'on')).ok).toBe(true)
    expect(list.localNodeChoicesFlipped(), 'the row came back').toBe(true)
  })

  it('says the node is switched off from the start when the person\'s node row is Off', async () => {
    const { list } = await installedWith('off')
    expect(reasonOf(list.eachLocalNode()[0]?.state() ?? { state: 'ready' })).toContain(LOAD_ORDER_PLACE.words)
  })
})
