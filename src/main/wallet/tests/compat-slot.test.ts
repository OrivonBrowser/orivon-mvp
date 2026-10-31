import type { App } from 'electron'
import { describe, expect, it } from 'vitest'
import { createSubsystemContext, publishStandards } from '../../registry.js'
import { createStandardsService } from '../../standards/standards-service.js'
import { createCompatHost, installCompat, whyUnavailable } from '../compat-slot.js'
import { NO_KEYRING_WORDS } from '../wallet-health.js'
import type { AccountHealth } from '../wallet-health.js'

const health = (account: AccountHealth) => ({ account: () => account })
const connections = { switchOff: () => {} }

describe('why a window has no Account', () => {
  it('is the window itself in a private session, whatever the wallet says', () => {
    expect(whyUnavailable({ privateSession: true }, health({ status: 'working' }))).toBe('private')
    expect(whyUnavailable({ privateSession: true }, health({ status: 'needs-setup', reason: NO_KEYRING_WORDS }))).toBe('private')
  })

  it('is the missing OS keyring in a normal window whose wallet needs setup for that reason', () => {
    expect(whyUnavailable({ privateSession: false }, health({ status: 'needs-setup', reason: NO_KEYRING_WORDS }))).toBe('needs-keyring')
  })

  it('is no account in any other normal window, such as one whose accounts were all removed or whose keyring is locked', () => {
    expect(whyUnavailable({ privateSession: false }, health({ status: 'working' }))).toBe('no-account')
    expect(whyUnavailable({ privateSession: false }, health({ status: 'starting' }))).toBe('no-account')
    expect(whyUnavailable({ privateSession: false }, health({ status: 'needs-setup', reason: 'the OS keyring is locked' }))).toBe('no-account')
  })
})

describe('the shims main serves', () => {
  it('has the Ethereum one', () => {
    const host = createCompatHost({ ethereum: { provided: () => true, whyUnavailable: () => 'no-account', notice: async () => {} } })
    expect(typeof host.ethereum).toBe('function')
  })

  it('are published on the context once, and refused before the standards have started', () => {
    const early = createSubsystemContext({} as unknown as App)
    expect(() => { installCompat(early, { connections }) }).toThrow('the standards have not started')
    const ctx = createSubsystemContext({} as unknown as App)
    publishStandards(ctx, createStandardsService())
    expect(ctx.compat).toBeUndefined()
    installCompat(ctx, { connections })
    expect(typeof ctx.compat?.ethereum).toBe('function')
    expect(() => { installCompat(ctx, { connections }) }).toThrow()
  })
})
