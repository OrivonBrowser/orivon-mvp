import { describe, expect, it } from 'vitest'
import { capabilityRisk } from '../../../standards/risk-table.js'
import { capabilityDetail } from '../capability-row.js'
import { describeCapabilityGrant } from '../grant-prompt-capability.js'
import { riskLevelOf } from '../risk-scale.js'

describe('the integrations.list grant words', () => {
  it('say what the site sees, in the popup\'s voice, and carry no alarm', () => {
    const grant = describeCapabilityGrant('integrations.list', [])
    expect(grant.message).toBe('See which integrations you have installed')
    expect(grant.explanation).toMatch(/name, version and source/)
    expect(grant.warning).toBe(false)
  })

  it('are a medium risk, which draws no chip', () => {
    expect(riskLevelOf(capabilityRisk('integrations.list', []))).toBe('medium')
    expect(capabilityDetail('integrations.list')).toBeUndefined()
  })
})

describe('the install.id grant words', () => {
  it('say the site can know this browser, and that this needs usage statistics', () => {
    const grant = describeCapabilityGrant('install.id', [])
    expect(grant.message).toBe('Know this browser on this site')
    expect(grant.explanation).toMatch(/usage statistics/)
    expect(grant.warning).toBe(false)
  })

  it('are a medium risk, with the meta line a popup row draws under them', () => {
    expect(riskLevelOf(capabilityRisk('install.id', []))).toBe('medium')
    expect(capabilityDetail('install.id')).toBe('Needs usage statistics to be on.')
  })

  it('do not say what any server does with the value', () => {
    const { message, explanation } = describeCapabilityGrant('install.id', [])
    expect(`${message} ${explanation} ${capabilityDetail('install.id') ?? ''}`).not.toMatch(/server|upload|send|sent|share/i)
  })
})
