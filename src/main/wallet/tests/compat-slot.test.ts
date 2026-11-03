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
  it('has the Ethereum one and the Nostr one', () => {
    const deps = { provided: () => true, whyUnavailable: () => 'no-account' as const, notice: async () => {} }
    const host = createCompatHost({ ethereum: deps, nostr: deps })
    expect(typeof host.ethereum).toBe('function')
    expect(typeof host.nostr).toBe('function')
  })

  it('are published on the context once, and refused before the standards have started', () => {
    const early = createSubsystemContext({} as unknown as App)
    expect(() => { installCompat(early, { connections }) }).toThrow('the standards have not started')
    const ctx = createSubsystemContext({} as unknown as App)
    publishStandards(ctx, createStandardsService())
    expect(ctx.compat).toBeUndefined()
    installCompat(ctx, { connections })
    expect(typeof ctx.compat?.ethereum).toBe('function')
    expect(typeof ctx.compat?.nostr).toBe('function')
    expect(() => { installCompat(ctx, { connections }) }).toThrow()
  })
})

describe('taking a connection back', () => {
  it('marks the groups of ETH_0_1 the shim revoked, so a Level 4 site does not connect itself again until the person allows it', async () => {
    const marked: Array<[string, string, string]> = []
    const ctx = createSubsystemContext({} as unknown as App)
    publishStandards(ctx, createStandardsService())
    installCompat(ctx, { connections: { switchOff: (principal, code, group) => { marked.push([principal, code, group]) } } })
    const revoked: string[] = []
    const tools = {
      abandoned: new AbortController().signal,
      caller: { window: () => undefined, stillOn: () => true },
      holds: () => true,
      ask: async () => {},
      call: async () => null,
      holdQuestion: () => () => {}, revoke: (code: string, group: string) => { revoked.push(`${code}/${group}`); return true }
    }
    const reply = await ctx.compat?.ethereum?.('https://dapp.example', { method: 'wallet_revokePermissions', params: [{ eth_accounts: {} }] }, tools)
    expect(reply).toEqual({ ok: true, result: null })
    expect(revoked).toHaveLength(4)
    expect(marked).toEqual([['https://dapp.example', 'ETH_0_1', 'addresses'], ['https://dapp.example', 'ETH_0_1', 'sign']])
  })
})
