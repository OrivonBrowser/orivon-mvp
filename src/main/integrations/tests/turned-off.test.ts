import { describe, expect, it } from 'vitest'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { isTurnedOff, turnedOffReason } from '../turned-off.js'

const entry = { id: 'https://a.example#helper', key: 'ai-agent' } as unknown as IntegrationEntry

describe('whether an integration is turned off by something other than the person', () => {
  it('gives the reason of the revocation list when it names the row', () => {
    const integrations = { revocationOf: () => 'It was found to leak keys.' } as unknown as Parameters<typeof turnedOffReason>[0]
    expect(turnedOffReason(integrations, entry)).toBe('It was found to leak keys.')
    expect(isTurnedOff(integrations, entry)).toBe(true)
  })

  it('is not turned off when nothing names it', () => {
    const integrations = { revocationOf: () => undefined } as unknown as Parameters<typeof turnedOffReason>[0]
    expect(isTurnedOff(integrations, entry)).toBe(false)
  })
})
