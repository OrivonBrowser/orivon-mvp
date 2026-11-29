import type { App } from 'electron'
import { describe, expect, it } from 'vitest'
import type { Broker } from '../../../broker/broker-contracts.js'
import { createSubsystemContext, publishBroker, publishStandards } from '../../registry.js'
import { createStandardsService } from '../../standards/standards-service.js'
import { createCompatHost, installCompat, whyUnavailable } from '../compat-slot.js'
import { createCompatEvents } from '../compat-events.js'
import { NO_KEYRING_WORDS } from '../wallet-health.js'
import type { AccountHealth } from '../wallet-health.js'

const health = (account: AccountHealth) => ({ account: () => account })
const connections = { switchOff: () => {}, onChange: () => () => {} }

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
  it('has the Ethereum one and the Nostr one, and the Ethereum events where they have a place to be kept', () => {
    const deps = { provided: () => true, whyUnavailable: () => 'no-account' as const, notice: async () => {} }
    const ethereum = { ...deps, chain: async () => await Promise.resolve(1) }
    const host = createCompatHost({ ethereum, nostr: deps })
    expect(typeof host.ethereum).toBe('function')
    expect(typeof host.nostr).toBe('function')
    expect(host.ethereumEvents, 'no events without a place to keep them').toBeUndefined()
    expect(typeof createCompatHost({ ethereum, nostr: deps, events: createCompatEvents() }).ethereumEvents).toBe('function')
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
    installCompat(ctx, { connections: { switchOff: (principal, code, group) => { marked.push([principal, code, group]) }, onChange: () => () => {} } })
    const revoked: string[] = []
    const tools = {
      abandoned: new AbortController().signal,
      caller: { window: () => undefined, stillOn: () => true },
      holds: () => true,
      ask: async () => {},
      call: async () => null,
      holdQuestion: () => () => {},
      payGrant: async () => await Promise.reject(new Error('window.ethereum asks for no payment')),
      noticeSignal: () => new AbortController().signal,
      declined: () => false,
      decline: () => {},
      revoke: (code: string, group: string) => { revoked.push(`${code}/${group}`); return true }
    }
    const reply = await ctx.compat?.ethereum?.('https://dapp.example', { method: 'wallet_revokePermissions', params: [{ eth_accounts: {} }] }, tools)
    expect(reply).toEqual({ ok: true, result: null })
    expect(revoked).toEqual(['ETH_0_1/addresses', 'ETH_NET_0_1_READONLY/read', 'ETH_0_1/sign', 'ETH_NET_0_1/broadcast', 'ETH_0_1/series'])
    expect(marked).toEqual([['https://dapp.example', 'ETH_0_1', 'addresses'], ['https://dapp.example', 'ETH_0_1', 'sign'], ['https://dapp.example', 'ETH_0_1', 'series']])
  })
})

describe('what feeds a page\'s events', () => {
  const ORIGIN = 'https://dapp.example'
  const MINE = '0x9858EfFD232B4033E47d90003D41EC34EcaEda94'

  function installed () {
    const ctx = createSubsystemContext({} as unknown as App)
    const standards = createStandardsService()
    // An Account answers for the wallet code until a test removes it.
    standards.providers.add({ id: 'account', name: 'Account', where: 'this computer', codes: ['ETH_0_1'], call: async () => null })
    publishStandards(ctx, standards)
    const grantListeners: Array<(origin: string, scope?: 'capability' | 'code') => void> = []
    publishBroker(ctx, { onGrantsChanged: (listener: (origin: string, scope?: 'capability' | 'code') => void) => { grantListeners.push(listener); return () => {} } } as unknown as Broker)
    const connectionListeners: Array<() => void> = []
    const compat = installCompat(ctx, { connections: { switchOff: () => {}, onChange: (listener) => { connectionListeners.push(listener); return () => {} } } })
    // The origin holds a connection until the test says otherwise; the Account answers MINE.
    const state = { connected: true }
    const tools = {
      abandoned: new AbortController().signal,
      caller: { window: () => undefined, stillOn: () => true, id: {} },
      holds: () => state.connected,
      ask: async () => {},
      call: async () => [MINE],
      holdQuestion: () => () => {},
      payGrant: async () => await Promise.reject(new Error('window.ethereum asks for no payment')),
      noticeSignal: () => new AbortController().signal,
      declined: () => false,
      decline: () => {},
      revoke: () => true
    }
    return { ctx, compat, standards, grantListeners, connectionListeners, state, tools }
  }

  const wait = async (ctx: ReturnType<typeof installed>['ctx'], tools: ReturnType<typeof installed>['tools']) => await ctx.compat?.ethereumEvents?.(ORIGIN, { frame: null }, tools)
  const shortly = async (): Promise<void> => { await new Promise((resolve) => setTimeout(resolve, 5)) }

  it('wakes a waiting page when the wallet\'s own connections change', async () => {
    const { ctx, standards, connectionListeners, state, tools } = installed()
    expect(connectionListeners).toHaveLength(1)
    const waiting = wait(ctx, tools)
    await shortly()
    state.connected = false
    standards.providers.remove('account')
    connectionListeners[0]?.()
    // No Account answers any more, so the loss is a disconnect as well.
    expect((await waiting)?.map((event) => event.name)).toEqual(['accountsChanged', 'disconnect'])
  })

  it('wakes a waiting page when an Account is removed while its rows stay, and does not read addresses from the gone Account', async () => {
    const { ctx, compat, standards, tools } = installed()
    let reads = 0
    const counted = { ...tools, call: async () => { reads += 1; return [MINE] } }
    const waiting = wait(ctx, counted)
    await shortly()
    const before = reads
    standards.providers.remove('account')
    compat.touched()
    expect((await waiting)?.map((event) => event.name)).toEqual(['accountsChanged', 'disconnect'])
    expect(reads).toBe(before)
  })

  it('wakes a waiting page when the broker\'s code grants of its origin change, as the site-info switch does, and not for a capability grant or another origin', async () => {
    const { ctx, grantListeners, state, tools } = installed()
    expect(grantListeners).toHaveLength(1)
    const waiting = wait(ctx, tools)
    await shortly()
    state.connected = false
    grantListeners[0]?.(ORIGIN, 'capability')
    grantListeners[0]?.('https://other.example', 'code')
    let settled = false
    void waiting.then(() => { settled = true })
    await shortly()
    expect(settled).toBe(false)
    grantListeners[0]?.(ORIGIN, 'code')
    expect((await waiting)?.[0]).toEqual({ name: 'accountsChanged', value: [] })
  })

  it('feeds nothing twice when the shims are refused a second time', () => {
    const { ctx, grantListeners, connectionListeners } = installed()
    expect(() => { installCompat(ctx, { connections: { switchOff: () => {}, onChange: () => () => {} } }) }).toThrow()
    expect(grantListeners).toHaveLength(1)
    expect(connectionListeners).toHaveLength(1)
  })
})
