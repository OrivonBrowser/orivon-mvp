import { LOAD_ORDER_PLACE } from '../../../protocols/resolution/load-order.js'
import { describe, expect, it } from 'vitest'
import { ipfsNodeView, lightClientView, swarmNodeView } from '../status-view.js'
import type { VerifierFacts } from '../status-view.js'
import type { GnosisClientView } from '../gnosis-view.js'

const ENDPOINTS = { gateways: ['https://gw'], swarmEndpoints: ['https://bzz'], ipnsNameServices: ['https://names'], dnsOverHttps: ['https://doh'] }

function facts (overrides: Partial<VerifierFacts>): VerifierFacts {
  return { endpoints: ENDPOINTS, ...overrides }
}

describe('lightClientView', () => {
  it('lists every endpoint it contacts, by what each is for, and none of an Ethereum light client, which is its package\'s', () => {
    expect(lightClientView(facts({})).endpoints).toEqual([
      { label: 'IPFS gateways', urls: ['https://gw'] },
      { label: 'Swarm node, on this computer', urls: ['https://bzz'] },
      { label: 'IPNS name services', urls: ['https://names'] },
      { label: 'DNS-over-HTTPS, for DNSLink', urls: ['https://doh'] }
    ])
  })

  it('carries Gnosis Chain\'s light client as its own view, once something has read the chain, and nothing before', () => {
    const gnosis = { state: 'synced', summary: 'Following Gnosis Chain.' } as unknown as GnosisClientView
    expect(lightClientView(facts({})).gnosis).toBeUndefined()
    expect(lightClientView(facts({ gnosis: { status: { state: 'off' }, view: gnosis } })).gnosis).toBe(gnosis)
  })

  it('carries the Swarm node as its words, when this run uses it', () => {
    expect(lightClientView(facts({})).swarmNode).toBeUndefined()
    expect(lightClientView(facts({ swarmNode: { state: 'ready', peers: 3 } })).swarmNode).toEqual(swarmNodeView({ state: 'ready', peers: 3 }))
  })

  it('carries no state, summary, checkpoint or block of an Ethereum light client', () => {
    expect(Object.keys(lightClientView(facts({}))).sort()).toEqual(['endpoints'])
  })
})

describe('the IPFS node in the view', () => {
  it('lists the gateways as they were, and no node, while IPFS is read from gateways', () => {
    const view = lightClientView(facts({}))
    expect(view.ipfsNode).toBeUndefined()
    expect(view.endpoints).toContainEqual({ label: 'IPFS gateways', urls: ['https://gw'] })
  })

  it('lists the node, and the gateways only as what is used while the node cannot run, while IPFS is read from the node', () => {
    const view = lightClientView(facts({ ipfsNode: { state: { state: 'off' }, lookupService: true }, endpoints: { ...ENDPOINTS, ipfsNodeEndpoints: ['http://127.0.0.1:20123'] } }))
    expect(view.endpoints).toContainEqual({ label: 'IPFS node, on this computer', urls: ['http://127.0.0.1:20123'] })
    expect(view.endpoints).toContainEqual({ label: 'IPFS gateways, only for a site you load through them', urls: ['https://gw'] })
    expect(view.endpoints.map((group) => group.label)).not.toContain('IPFS gateways')
    expect(view.ipfsNode?.state).toBe('off')
  })
})

describe('ipfsNodeView', () => {
  it('says each state in plain words', () => {
    expect(ipfsNodeView({ state: 'off' }, true)).toEqual({ state: 'off', summary: 'Off. It starts when an IPFS address is opened, and stops again after ten minutes without one.' })
    expect(ipfsNodeView({ state: 'starting' }, true).summary).toBe('Starting.')
    expect(ipfsNodeView({ state: 'ready', peers: 0 }, true).summary).toBe('Running, and IPFS content loads from it. It asks its lookup services and the IPFS network.')
    expect(ipfsNodeView({ state: 'ready', peers: 0 }, false).summary).toBe('Running, and IPFS content loads from it. It asks the IPFS network only.')
  })

  it('says why the node is not in use, and that no gateway is used unless the person chooses one', () => {
    const none = `IPFS pages do not load meanwhile, unless you say yes to another source on a page's error or turn one on in ${LOAD_ORDER_PLACE.words}`
    expect(ipfsNodeView({ state: 'off', reason: 'a proxy is configured' }, true).summary).toBe(`Not in use: a proxy is configured. ${none}.`)
    expect(ipfsNodeView({ state: 'failed', reason: 'it trapped' }, true).summary).toBe(`Not running: it trapped. ${none}. The node tries again shortly.`)
  })
})
