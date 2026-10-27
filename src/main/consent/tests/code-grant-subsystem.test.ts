import { describe, expect, it, vi } from 'vitest'

// The prompt asks through askQuestion, which imports electron at module scope; nothing here opens a question.
vi.mock('electron', () => ({}))
vi.mock('../../shell/question/ask-question.js', () => ({ askQuestion: vi.fn() }))

const { codeGrantSubsystem } = await import('../code-grant-subsystem.js')
const { createSubsystemContext, publishBroker, publishStandards } = await import('../../registry.js')
const { stubBroker } = await import('../../../broker/transport/tests/ipc.test-helpers.js')
const { createStandardsService } = await import('../../standards/standards-service.js')

import type { App } from 'electron'
import type { Broker } from '../../../broker/broker-contracts.js'

const fakeApp = { getPath: () => '/nonexistent/orivon-test-profile' } as unknown as App

describe('codeGrantSubsystem', () => {
  it('throws when ctx.broker is undefined -- must be listed after brokerIpcSubsystem', () => {
    expect(() => codeGrantSubsystem.afterReady?.(createSubsystemContext(fakeApp))).toThrow(/ctx\.broker/)
  })

  it('publishes the asker once the broker and the standards are present', async () => {
    const ctx = createSubsystemContext(fakeApp)
    publishBroker(ctx, stubBroker([]) as unknown as Broker)
    publishStandards(ctx, createStandardsService())
    await codeGrantSubsystem.afterReady?.(ctx)
    expect(ctx.askCodeGrant).toBeTypeOf('function')
  })

  it('publishes nothing in a browser that holds no standards, so a request is answered unavailable', async () => {
    const ctx = createSubsystemContext(fakeApp)
    publishBroker(ctx, stubBroker([]) as unknown as Broker)
    await codeGrantSubsystem.afterReady?.(ctx)
    expect(ctx.askCodeGrant).toBeUndefined()
  })

  it('is not marked critical -- an unwired question must never take the real browser down', () => {
    expect(codeGrantSubsystem.critical).not.toBe(true)
  })
})
