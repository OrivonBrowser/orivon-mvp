import { describe, expect, it } from 'vitest'
import { integrationPrincipal } from '../../../../broker/policy/principal.js'
import { ownLoopbackPortCheck } from '../../../../broker/transport/own-loopback-ports.js'
import { declaredListens } from '../../../../main/verifier/page-node.js'
import { originOf } from '../../../../main/integrations/install-entry-points.js'
import { SWARM_PACKET } from '../../listing.js'
import { SWARM_API_PORT, SWARM_NODE_DECLARATION, SWARM_P2P_PORT, SWARM_PROTOCOL_DECLARATION } from '../../integration/declaration.js'

const origin = originOf(SWARM_PACKET)
const principalOf = (id: string): string => {
  const principal = integrationPrincipal(origin, id)
  if (principal === null) throw new Error(`no principal for ${id}`)
  return principal
}

/** The rows the browser lists for the package: each declaration with the principal it runs under. */
const entries = [SWARM_NODE_DECLARATION, SWARM_PROTOCOL_DECLARATION].map((declaration) => ({ principal: principalOf(declaration.id), declaration }))
const held = ownLoopbackPortCheck({ verifier: () => new Set(), nodes: () => new Set(), declared: () => declaredListens(entries), routeFront: () => false })

describe('the Swarm reader dialling the node\'s port', () => {
  it('is let through for the port its declaration lists, and every port the node declares, as the same package\'s page', () => {
    const reader = principalOf(SWARM_PROTOCOL_DECLARATION.id)
    expect(reader).not.toBe(principalOf(SWARM_NODE_DECLARATION.id))
    expect(held(SWARM_API_PORT, reader)).toBe(false)
    expect(held(SWARM_P2P_PORT, reader)).toBe(false)
    expect(held(SWARM_API_PORT, principalOf(SWARM_NODE_DECLARATION.id))).toBe(false)
  })

  it('stays a refusal for every other caller: a site, an integration of another origin even with the reader\'s own declaration id, and the package\'s origin spelled as a site', () => {
    for (const caller of [
      'https://site.example',
      origin,
      `integration:https://other.example#${SWARM_PROTOCOL_DECLARATION.id}`,
      `integration:https://other.example#${SWARM_NODE_DECLARATION.id}`,
      'internal:browser'
    ]) {
      expect(held(SWARM_API_PORT, caller), caller).toBe(true)
    }
  })
})
