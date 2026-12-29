import { describe, expect, it } from 'vitest'
import { describeCapabilityGrant } from '../grant-prompt-capability.js'

describe('the trust.score grant words', () => {
  it('name the providers the person has on, not one they chose', () => {
    const { explanation } = describeCapabilityGrant('trust.score', [])
    expect(explanation).toMatch(/providers you have on in Integrations/)
    expect(explanation).not.toMatch(/\bchose(n)?\b/)
  })
})
