import { describe, expect, it, vi } from 'vitest'

// The prompt asks through askQuestion, which imports electron at module scope; nothing here opens a question.
vi.mock('electron', () => ({}))
vi.mock('../../shell/question/ask-question.js', () => ({ askQuestion: vi.fn() }))
const loadedUnderOrigin = vi.fn(async (_origin: string, _tab?: number) => 'checked' as const)
vi.mock('../../verifier/loaded-under-origin.js', () => ({ loadedUnderOrigin, onPlainHttp: () => false }))
vi.mock('../../verifier/verifier-subsystem.js', () => ({ uncheckedSourceNow: () => undefined }))
vi.mock('../../children/child-host.js', () => ({ isChildHostFor: (contents: { forChild?: boolean }) => contents.forChild === true }))

const { codeGrantSubsystem } = await import('../code-grant-subsystem.js')
const { createSubsystemContext, publishBroker, publishOpenTabs, publishStandards } = await import('../../registry.js')
const { stubBroker } = await import('../../../broker/transport/tests/ipc.test-helpers.js')
const { createStandardsService } = await import('../../standards/standards-service.js')

import type { App } from 'electron'
import type { Broker } from '../../../broker/broker-contracts.js'

const fakeApp = { getPath: () => '/nonexistent/orivon-test-profile' } as unknown as App

describe('codeGrantSubsystem', () => {
  it('throws when ctx.broker is undefined -- must be listed after brokerIpcSubsystem', () => {
    expect(() => codeGrantSubsystem.afterReady?.(createSubsystemContext(fakeApp))).toThrow(/ctx\.broker/)
  })

  it('publishes the asker, and the re-ask of a grant at its use, once the broker and the standards are present', async () => {
    const ctx = createSubsystemContext(fakeApp)
    publishBroker(ctx, stubBroker([]) as unknown as Broker)
    publishStandards(ctx, createStandardsService())
    await codeGrantSubsystem.afterReady?.(ctx)
    expect(ctx.askCodeGrant).toBeTypeOf('function')
    expect(ctx.heldUse?.needed).toBeTypeOf('function')
  })

  it('refuses closed a question from an app\'s forked child while the app has no tab open, never drawing it in another site\'s tab', async () => {
    const ctx = createSubsystemContext(fakeApp)
    publishBroker(ctx, stubBroker([]) as unknown as Broker)
    publishStandards(ctx, createStandardsService())
    await codeGrantSubsystem.afterReady?.(ctx)
    publishOpenTabs(ctx, { on: () => [], origins: () => [], open: () => {} })
    const child = { window: () => undefined, stillOn: () => true, contents: () => ({ forChild: true }) }
    const plan = { origin: 'https://app.eth', codes: [], unasked: true }
    await expect(ctx.askCodeGrant?.('https://app.eth', plan, child, new AbortController().signal)).rejects.toMatchObject({ code: 'closed' })
  })

  it('records a grant under the load of the tab that asked, read by its web contents id', async () => {
    const ctx = createSubsystemContext(fakeApp)
    publishBroker(ctx, stubBroker([], { use: { plan: (origin: string) => ({ origin, codes: [], unasked: true }) } }) as unknown as Broker)
    publishStandards(ctx, createStandardsService())
    await codeGrantSubsystem.afterReady?.(ctx)
    const tab = { window: () => undefined, stillOn: () => true, contents: () => ({ id: 41 }) }
    await ctx.askCodeGrant?.('https://app.eth', { origin: 'https://app.eth', codes: [], unasked: true }, tab, new AbortController().signal).catch(() => undefined)
    expect(loadedUnderOrigin).toHaveBeenCalledWith('https://app.eth', 41)
  })

  it('publishes nothing in a browser that holds no standards, so a request is answered unavailable', async () => {
    const ctx = createSubsystemContext(fakeApp)
    publishBroker(ctx, stubBroker([]) as unknown as Broker)
    await codeGrantSubsystem.afterReady?.(ctx)
    expect(ctx.askCodeGrant).toBeUndefined()
    expect(ctx.heldUse).toBeUndefined()
  })

  it('is not marked critical -- an unwired question must never take the real browser down', () => {
    expect(codeGrantSubsystem.critical).not.toBe(true)
  })
})
