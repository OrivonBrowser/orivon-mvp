import { describe, expect, it } from 'vitest'
import { capabilityRisk } from '../../../standards/risk-table.js'
import { describeCapabilityGrant } from '../grant-prompt-capability.js'

describe('the fetch grant words', () => {
  it('say what a read is and is not given, and that the site learns which names resolve', () => {
    const { warning, message, explanation } = describeCapabilityGrant('fetch', [])
    expect(warning).toBe(false)
    expect(message).toBe('Read any public site or Web3 address through your browser')
    expect(explanation).toMatch(/never with your cookies or logins/)
    expect(explanation).toMatch(/never reach this computer or your local network/)
    expect(explanation).toMatch(/can tell which names your resolvers answer/)
  })

  it('stay plain because the kind is rated below broad', () => {
    expect(capabilityRisk('fetch', [])).toBeLessThan(8)
  })
})
