// A shipped integration's principal holds the capability kinds its record accepted, over the patterns its declaration names, and no others.
import { describe, expect, it } from 'vitest'
import { createBroker } from '../../../broker/index.js'
import { baseDeps } from '../../../broker/tests/index.test-helpers.js'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { Integration } from '../../../contracts/index.js'
import type { IntegrationGrant } from '../../../integrations/grant-record.js'
import { capabilityGrantId } from '../../integrations/planned-grants.js'
import { grantShippedKinds } from '../principal-kinds.js'

const ORIGIN = 'https://shipped.example'
const principal = integrationPrincipal(ORIGIN, 'node') ?? ''
const declaration = { type: 'network-node', id: 'node', name: 'Node', codes: ['BTC_NET_0_1'], entry: 'node.html', capabilities: { net: { https: { connect: ['rpc.example:443'] } } } } as Integration
const target = { name: 'Node', origin: ORIGIN, declaration, principal }
const recordWith = (on: boolean): IntegrationGrant => ({ principal, origin: ORIGIN, declarationId: 'node', type: 'network-node', scope: 'browser', grants: [{ id: capabilityGrantId('https.connect'), risk: 5, optional: false, on }], uses: [], providerOverrides: {}, declarationHash: 'h', grantedAt: 1 }) as IntegrationGrant
const held = async (broker: ReturnType<typeof createBroker>): Promise<Record<string, readonly string[]>> => Object.fromEntries((await broker.app.grants(principal)).map((grant) => [grant.capability, grant.patterns]))

describe('the kinds a shipped principal holds', () => {
  it('grants an accepted kind over the declared patterns', async () => {
    const broker = createBroker(baseDeps())
    await grantShippedKinds([target], { integrations: { grants: { get: () => recordWith(true) } } as never, broker, log: () => {} })
    expect(await held(broker)).toEqual({ 'https.connect': ['rpc.example:443'] })
  })

  it('grants nothing for a kind its record holds off, or for a record that does not exist yet', async () => {
    const off = createBroker(baseDeps())
    await grantShippedKinds([target], { integrations: { grants: { get: () => recordWith(false) } } as never, broker: off, log: () => {} })
    expect(await held(off)).toEqual({})
    const none = createBroker(baseDeps())
    await grantShippedKinds([target], { integrations: { grants: { get: () => undefined } } as never, broker: none, log: () => {} })
    expect(await held(none)).toEqual({})
  })
})
