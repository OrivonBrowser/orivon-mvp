import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { integrationIdentityKey, integrationOf } from '../integration-identity.js'

function keyOf (text: string): string {
  const integration = integrationOf(text)
  if (integration === undefined) throw new Error(`${text} is not an integration principal`)
  return integrationIdentityKey(integration)
}

describe('integrationOf', () => {
  it('takes apart exactly an integration principal', () => {
    expect(integrationOf('integration:https://node.example#btc')).toEqual({ kind: 'integration', origin: 'https://node.example', declarationId: 'btc' })
    for (const text of ['https://node.example', 'internal:browser', 'integration:https://node.example', 'orivon-shared-tunnel', '']) expect(integrationOf(text)).toBeUndefined()
  })
})

describe('integrationIdentityKey', () => {
  it('is integration: and the SHA-256 of <origin>#<declarationId>, the digest the declaration\'s host partition is named by', () => {
    const digest = createHash('sha256').update('https://node.example#btc').digest('hex')
    expect(digest).toMatch(/^[0-9a-f]{64}$/)
    expect(keyOf('integration:https://node.example#btc')).toBe(`integration:${digest}`)
  })

  it('differs for a sibling declaration and for another origin, and names neither', () => {
    const keys = [keyOf('integration:https://node.example#btc'), keyOf('integration:https://node.example#ltc'), keyOf('integration:https://other.example#btc')]
    expect(new Set(keys).size).toBe(3)
    for (const key of keys) expect(key).not.toContain('example')
  })
})
