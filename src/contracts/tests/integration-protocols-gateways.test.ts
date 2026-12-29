import { describe, expect, it } from 'vitest'
import type { NameResolutionIntegration } from '../integrations.js'
import type { ProtocolIntegration } from '../integration-protocols.js'
import type { NameGateway } from '../name-gateways.js'

// What a protocol integration may declare about the hosts that open an address of its schemes. Most claims here are
// compile-time: `npm run typecheck` fails when the types stop accepting a declaration a browser reads, and fails
// again, as an unused `@ts-expect-error`, when they start accepting one the browser must never read.

const linkHosts: readonly NameGateway[] = [
  { host: 'gateway.example', namespace: 'web3:' },
  { host: 'mirror.example', namespace: 'web3:' }
]

const protocol: ProtocolIntegration = {
  type: 'protocol',
  id: 'example-web3',
  name: 'Example web3',
  schemes: ['web3'],
  gateways: linkHosts
}

describe('ProtocolIntegration.gateways', () => {
  it('is optional, so a protocol that declares none still compiles', () => {
    const none: ProtocolIntegration = { type: 'protocol', id: 'example-none', name: 'Example none', schemes: ['web3'] }
    expect(none.gateways).toBeUndefined()
  })

  it('holds the same shape a name resolver lists, in the order a link should prefer them', () => {
    const resolver: NameResolutionIntegration = {
      type: 'name-resolution',
      id: 'example-names',
      name: 'Example names',
      namespaces: ['.names'],
      gateways: [{ host: 'names.example', namespace: '.names' }]
    }
    const shared: readonly NameGateway[] | undefined = resolver.gateways
    expect(shared?.[0]?.namespace).toBe('.names')
    expect(protocol.gateways?.map((gateway) => gateway.host)).toEqual(['gateway.example', 'mirror.example'])
    expect(protocol.gateways?.every((gateway) => gateway.namespace === 'web3:')).toBe(true)
  })

  it('refuses a gateway with no namespace, and members the contract does not name', () => {
    // @ts-expect-error a gateway names the scheme it opens
    const noNamespace: NameGateway = { host: 'gateway.example' }
    // @ts-expect-error a gateway grants nothing: there is no member to say otherwise
    const grants: NameGateway = { host: 'gateway.example', namespace: 'web3:', opens: true }
    expect([noNamespace, grants]).toHaveLength(2)
  })
})
