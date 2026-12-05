import { describe, expect, it } from 'vitest'
import { integrationPrincipal } from '../../../../broker/policy/principal.js'
import { ownLoopbackPortCheck } from '../../../../broker/transport/own-loopback-ports.js'
import { declaredListens } from '../../../../main/verifier/page-node.js'
import { originOf } from '../../../../main/integrations/install-entry-points.js'
import { IPFS_DECLARATION, IPFS_DECLARATION_ID } from '../../integration/declaration.js'
import { IPFS_PACKET } from '../../listing.js'
import { IPFS_NODE_DECLARATION, IPFS_NODE_DECLARATION_ID, NODE_API_PORT } from '../../node/declaration.js'

const origin = originOf(IPFS_PACKET)
const principalOf = (id: string): string => {
  const principal = integrationPrincipal(origin, id)
  if (principal === null) throw new Error(`no principal for ${id}`)
  return principal
}

/** The rows the browser lists for the package: each declaration with the principal it runs under. */
const entries = [IPFS_NODE_DECLARATION, IPFS_DECLARATION].map((declaration) => ({ principal: principalOf(declaration.id), declaration }))
const held = ownLoopbackPortCheck({ verifier: () => new Set(), nodes: () => new Set(), declared: () => declaredListens(entries), routeFront: () => false })

describe('the IPFS reader dialling the node\'s port', () => {
  it('is let through, as the same package\'s page: its typed-address row fetches the node\'s endpoint from the reader\'s own page', () => {
    expect(held(NODE_API_PORT, principalOf(IPFS_DECLARATION_ID))).toBe(false)
    expect(held(NODE_API_PORT, principalOf(IPFS_NODE_DECLARATION_ID))).toBe(false)
  })

  it('stays a refusal for every other caller, an integration of another origin with the reader\'s own declaration id among them', () => {
    for (const caller of ['https://site.example', origin, `integration:https://other.example#${IPFS_DECLARATION_ID}`, 'internal:browser']) {
      expect(held(NODE_API_PORT, caller), caller).toBe(true)
    }
  })
})
