import { afterEach, describe, expect, it } from 'vitest'
import { clearNodeReach, publishingTold } from '../../announce/node-reach-hook.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { configureIpfsNode, holdIpfsNode, ipfsRouterWay } from '../ipfs-node.js'

const PRINCIPAL = 'integration:https://ipfs.example#ipfs-node'

const node = (overrides: Partial<IntegrationEntry> = {}): IntegrationEntry => ({
  id: 'https://ipfs.example#ipfs-node',
  type: 'network-node',
  key: 'IPFS_0_1',
  builtIn: false,
  name: 'A node',
  scope: 'global',
  state: 'on',
  order: 0,
  installedAt: 0,
  principal: PRINCIPAL,
  declaration: { type: 'network-node', id: 'ipfs-node', name: 'A node', hosting: 'page', entry: 'node.html', codes: ['IPFS_0_1'], local: true, capabilities: { net: { tcp: { listen: { local: ['24451'] } } } } },
  ...overrides
} as IntegrationEntry)

const configure = (routerHeld: (principal: string) => boolean, fromNode = true, entries: readonly IntegrationEntry[] = [node()]): void => {
  configureIpfsNode({ readFromNode: () => fromNode, gatewaysOn: () => false, entries: () => entries, routerHeld })
}

afterEach(() => { clearNodeReach() })

describe('whether the router\'s port is a way to be reached', () => {
  it('is one while the installed node is read from and its integration holds the router grant', () => {
    configure(() => true)
    expect(ipfsRouterWay.opens()).toBe(true)
  })

  it('is none once the grant is withdrawn, asked of the node\'s own principal', () => {
    const asked: string[] = []
    configure((principal) => { asked.push(principal); return false })
    expect(ipfsRouterWay.opens()).toBe(false)
    expect(asked).toEqual([PRINCIPAL])
    configure((principal) => principal === PRINCIPAL)
    expect(ipfsRouterWay.opens()).toBe(true)
  })

  it('is none while the node is not read from or none is installed, whatever the grant', () => {
    configure(() => true, false)
    expect(ipfsRouterWay.opens()).toBe(false)
    configure(() => true, true, [])
    expect(ipfsRouterWay.opens()).toBe(false)
  })
})

describe('what the announcer tells the node\'s page of publishing', () => {
  it('counts a yes each time the announcer allows an announce', async () => {
    expect(publishingTold().yes).toBe(0)
    await ipfsRouterWay.yes()
    await ipfsRouterWay.yes()
    expect(publishingTold()).toEqual({ yes: 2, held: false })
  })

  it('says whether the node holds something it announces as the announcer\'s hold decides', () => {
    holdIpfsNode(true)
    expect(publishingTold().held).toBe(true)
    holdIpfsNode(false)
    expect(publishingTold().held).toBe(false)
  })
})
