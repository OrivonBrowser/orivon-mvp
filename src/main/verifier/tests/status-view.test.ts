import { describe, expect, it } from 'vitest'
import { lightClientView } from '../status-view.js'
import type { VerifierFacts } from '../status-view.js'

const ENDPOINTS = { lent: [{ label: 'Swarm node, on this computer', urls: ['https://bzz'] }], dnsOverHttps: ['https://doh'] }

function facts (overrides: Partial<VerifierFacts>): VerifierFacts {
  return { endpoints: ENDPOINTS, ...overrides }
}

describe('lightClientView', () => {
  it('lists every endpoint the shell itself asks, by what each is for: the rows the nodes lent and the DNS-over-HTTPS servers, and none of a light client, which is its package\'s', () => {
    expect(lightClientView(facts({})).endpoints).toEqual([
      { label: 'Swarm node, on this computer', urls: ['https://bzz'] },
      { label: 'DNS-over-HTTPS, for DNSLink', urls: ['https://doh'] }
    ])
  })

  it('lists a row for each node a package lent and none for a node nobody did', () => {
    expect(lightClientView(facts({ endpoints: { ...ENDPOINTS, lent: [] } })).endpoints.map((row) => row.label)).toEqual(['DNS-over-HTTPS, for DNSLink'])
  })

  it('carries no state, summary, checkpoint or block of a light client, whose state is its package\'s page', () => {
    expect(Object.keys(lightClientView(facts({}))).sort()).toEqual(['endpoints'])
  })

  it('lists no server an integration asks: those are on the integration\'s own page', () => {
    const labels = lightClientView(facts({})).endpoints.map((row) => row.label)
    expect(labels.filter((label) => /gateway|name service/i.test(label))).toEqual([])
  })
})
