import { describe, expect, it } from 'vitest'
import { lightClientView } from '../status-view.js'
import type { VerifierFacts } from '../status-view.js'

const ENDPOINTS = { gateways: ['https://gw'], lent: [{ label: 'Swarm node, on this computer', urls: ['https://bzz'] }], ipnsNameServices: ['https://names'], dnsOverHttps: ['https://doh'] }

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

  it('lists a row for each node a package lent and none for a node nobody did', () => {
    expect(lightClientView(facts({ endpoints: { ...ENDPOINTS, lent: [] } })).endpoints.map((row) => row.label)).toEqual(['IPFS gateways', 'IPNS name services', 'DNS-over-HTTPS, for DNSLink'])
  })

  it('carries no state, summary, checkpoint or block of a light client, whose state is its package\'s page', () => {
    expect(Object.keys(lightClientView(facts({}))).sort()).toEqual(['endpoints'])
  })
})

describe('the IPFS node in the view', () => {
  it('lists the gateways as they were, and no node, while IPFS is read from gateways', () => {
    expect(lightClientView(facts({})).endpoints).toContainEqual({ label: 'IPFS gateways', urls: ['https://gw'] })
  })

  it('lists the node, and the gateways only as what is used while the node cannot run, while IPFS is read from the node', () => {
    const view = lightClientView(facts({ endpoints: { ...ENDPOINTS, ipfsNodeEndpoints: ['http://127.0.0.1:20123'] } }))
    expect(view.endpoints).toContainEqual({ label: 'IPFS node, on this computer', urls: ['http://127.0.0.1:20123'] })
    expect(view.endpoints).toContainEqual({ label: 'IPFS gateways, only for a site you load through them', urls: ['https://gw'] })
    expect(view.endpoints.map((group) => group.label)).not.toContain('IPFS gateways')
  })
})
