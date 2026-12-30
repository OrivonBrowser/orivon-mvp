import { describe, expect, it, vi } from 'vitest'

// The grant prompt asks through askQuestion; nothing here opens a question, so
// it is replaced outright, and `electron` is mocked first for the modules
// the subsystem imports around it (same reasoning as tabs.test.ts).
vi.mock('electron', () => ({}))
// No site is given anything here: every question is drawn (`given-sites.test.ts` covers the ones that are not).
vi.mock('../given-sites-wiring.js', () => ({ givenSitesOf: () => ({ request: (ask: unknown) => ask }) }))
vi.mock('../../shell/question/ask-question.js', () => ({ askQuestion: vi.fn(async () => ({ response: 1, checkboxChecked: false })) }))
vi.mock('../../children/child-host.js', () => ({ isChildHostFor: (contents: { forChild?: boolean }) => contents.forChild === true }))

const { requestGrantSubsystem } = await import('../request-grant-subsystem.js')
const { createSubsystemContext, publishBroker, publishOpenTabs } = await import('../../registry.js')
const { stubBroker } = await import('../../../broker/transport/tests/ipc.test-helpers.js')
const { askQuestion } = await import('../../shell/question/ask-question.js')
const { manifestWith } = await import('../../../broker/tests/index.test-helpers.js')

import type { App } from 'electron'
import type { Broker } from '../../../broker/broker-contracts.js'

const fakeApp = { getPath: () => '/nonexistent/orivon-test-profile' } as unknown as App

describe('requestGrantSubsystem', () => {
  it('throws when ctx.broker is undefined -- must be listed after brokerIpcSubsystem', () => {
    const ctx = createSubsystemContext(fakeApp)
    expect(() => requestGrantSubsystem.afterReady?.(ctx)).toThrow(/ctx\.broker/)
  })

  it('publishes a requestGrant function on ctx once the broker is present', async () => {
    const ctx = createSubsystemContext(fakeApp)
    publishBroker(ctx, stubBroker([]) as unknown as Broker)

    await requestGrantSubsystem.afterReady?.(ctx)

    expect(ctx.requestGrant).toBeTypeOf('function')
  })

  it('resolves false for a request from an app\'s forked child while the app has no tab open, never drawing it in another site\'s tab', async () => {
    const ctx = createSubsystemContext(fakeApp)
    publishBroker(ctx, stubBroker([]) as unknown as Broker)
    await requestGrantSubsystem.afterReady?.(ctx)
    publishOpenTabs(ctx, { on: () => [], origins: () => [], open: () => {} })
    const child = { window: () => undefined, stillOn: () => true, contents: () => ({ forChild: true }) }
    expect(await ctx.requestGrant?.('https://app.eth', { capability: 'id' }, child)).toBe(false)
    expect(askQuestion).not.toHaveBeenCalled()
  })

  it('draws the question of an app\'s forked child in the app\'s own tab, not the hidden page', async () => {
    vi.mocked(askQuestion).mockClear()
    const ctx = createSubsystemContext(fakeApp)
    publishBroker(ctx, stubBroker([], { manifest: async () => manifestWith({ fs: { quotaBytes: 1024 } }), declinedCapabilitiesFor: async () => undefined, grants: async () => [] }) as unknown as Broker)
    await requestGrantSubsystem.afterReady?.(ctx)
    const tab = { isDestroyed: () => false, mainFrame: { url: 'https://app.eth/', origin: 'https://app.eth' }, once: () => tab, removeListener: () => tab }
    publishOpenTabs(ctx, { on: () => [tab as never], origins: () => [], open: () => {} })
    const child = { window: () => undefined, stillOn: () => true, contents: () => ({ forChild: true }) }
    await ctx.requestGrant?.('https://app.eth', { capability: 'fs' }, child)
    expect(vi.mocked(askQuestion).mock.calls[0]?.[0]).toEqual({ contents: tab })
  })

  it('is not marked critical -- an unwired consent surface must never take the real browser down', () => {
    expect(requestGrantSubsystem.critical).not.toBe(true)
  })
})
