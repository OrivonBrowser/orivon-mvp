import type { App } from 'electron'
import { describe, expect, it, vi } from 'vitest'
import { createSubsystemContext, publishStandards } from '../../registry.js'
import { createStandardsService } from '../../standards/standards-service.js'
import { createCompatHost, installCompat } from '../compat-slot.js'
import { createConnectNotes } from '../connect-notes.js'

// The shims of the earlier path, which the page doors (`page-door*.test.ts`) take the place of.
vi.mock('../one-path.js', () => ({ ONE_CRYPTO_PATH: false }))

const connections = { switchOff: () => {}, onChange: () => () => {} }
const bitcoin = { site: { service: {} as never, triage: {} as never }, notes: createConnectNotes() }

describe('the Bitcoin provider main serves', () => {
  it('is not there when the host was given no Bitcoin deps, and the Ethereum one is', () => {
    const deps = { provided: () => true, whyUnavailable: () => 'no-account' as const, notice: async () => {} }
    const ethereum = { ...deps, chain: async () => await Promise.resolve(1) }
    const host = createCompatHost({ ethereum, nostr: deps })
    expect(host.bitcoin).toBeUndefined()
    expect(typeof host.ethereum).toBe('function')
  })

  it('is published beside the Ethereum one when the wallet gives the Bitcoin parts', () => {
    const ctx = createSubsystemContext({} as unknown as App)
    publishStandards(ctx, createStandardsService())
    installCompat(ctx, { connections }, bitcoin)
    expect(typeof ctx.compat?.bitcoin).toBe('function')
    expect(typeof ctx.compat?.ethereum).toBe('function')
  })

  it('marks the groups of BTC_0_1 the shim revoked, so a Level 4 site does not connect itself again until the person allows it', async () => {
    const marked: Array<[string, string, string]> = []
    const ctx = createSubsystemContext({} as unknown as App)
    publishStandards(ctx, createStandardsService())
    installCompat(ctx, { connections: { switchOff: (principal, code, group) => { marked.push([principal, code, group]) }, onChange: () => () => {} } }, bitcoin)
    const revoked: string[] = []
    const tools = {
      abandoned: new AbortController().signal,
      noticeSignal: () => new AbortController().signal,
      declined: () => false,
      decline: () => {},
      caller: { window: () => undefined, stillOn: () => true },
      holds: () => true,
      ask: async () => {},
      call: async () => null,
      holdQuestion: () => () => {},
      payGrant: async () => await Promise.reject(new Error('the Bitcoin provider asks for no payment')),
      revoke: (code: string, group: string) => { revoked.push(`${code}/${group}`); return true }
    }
    const reply = await ctx.compat?.bitcoin?.('https://dapp.example', { method: 'wallet_disconnect' }, tools)
    expect(reply).toEqual({ ok: true, result: null })
    expect(marked).toEqual([['https://dapp.example', 'BTC_0_1', 'addresses'], ['https://dapp.example', 'BTC_0_1', 'sign']])
    expect(revoked.every((entry) => entry.startsWith('BTC_0_1/') || entry.startsWith('BTC_NET_0_1'))).toBe(true)
  })
})
