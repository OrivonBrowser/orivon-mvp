import { describe, expect, it, vi } from 'vitest'

// The prompt asks through askQuestion, which imports electron at module scope; nothing here opens a question.
vi.mock('electron', () => ({}))
vi.mock('../../shell/question/ask-question.js', () => ({ askQuestion: vi.fn() }))
const loadedUnderOrigin = vi.fn(async (_origin: string, _tab?: number) => 'checked' as const)
vi.mock('../../verifier/loaded-under-origin.js', () => ({ loadedUnderOrigin, onPlainHttp: () => false }))
vi.mock('../../verifier/verifier-subsystem.js', () => ({ uncheckedSourceNow: () => undefined }))
// No site is given anything here: every question is drawn (`given-sites.test.ts` covers the ones that are not).
vi.mock('../given-sites-wiring.js', () => ({ givenSitesOf: () => ({ use: (ask: unknown) => ask }) }))
vi.mock('../../children/child-host.js', () => ({ isChildHostFor: (contents: { forChild?: boolean }) => contents.forChild === true }))
// Every origin is served from the kept copy here, so only the partition predicate tells an app that runs apart from one that runs where websites run.
const APART = 'https://apart.eth'
const SHARED = 'https://shared.eth'
vi.mock('../../../loader/electron/serve.js', async (importOriginal) => ({ ...await importOriginal<typeof import('../../../loader/electron/serve.js')>(), isOriginServedFromCacheSync: () => true }))
vi.mock('../../shell/app-session.js', async (importOriginal) => ({ ...await importOriginal<typeof import('../../shell/app-session.js')>(), hasOwnPartition: (origin: string) => origin === APART }))
vi.mock('../../extensions/site-reach-runner.js', () => ({
  extensionNamesForOrigin: async (_extensions: unknown, origin: string, runsApart: (origin: string) => boolean) => runsApart(origin) ? [] : ['Ad Blocker']
}))
const prompts: Array<{ extensionsOnSite?: (origin: string) => Promise<readonly string[]> }> = []
vi.mock('../code-grant-prompt.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../code-grant-prompt.js')>()
  return { ...real, createCodeGrantPrompt: (options: Parameters<typeof real.createCodeGrantPrompt>[0]) => { prompts.push(options); return real.createCodeGrantPrompt(options) } }
})

const { codeGrantSubsystem } = await import('../code-grant-subsystem.js')
const { createSubsystemContext, publishBroker, publishExtensions, publishOpenTabs, publishStandards } = await import('../../registry.js')
const { stubBroker } = await import('../../../broker/transport/tests/ipc.test-helpers.js')
const { createStandardsService } = await import('../../standards/standards-service.js')

import type { App } from 'electron'
import type { Broker } from '../../../broker/broker-contracts.js'
import type { ExtensionsApi } from '../../extensions/extensions-subsystem.js'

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

  it('names the extensions on a site that runs where websites run, and none on an app that runs in a partition of its own', async () => {
    const ctx = createSubsystemContext(fakeApp)
    publishBroker(ctx, stubBroker([]) as unknown as Broker)
    publishStandards(ctx, createStandardsService())
    publishExtensions(ctx, { list: () => [] } as unknown as ExtensionsApi)
    prompts.length = 0
    await codeGrantSubsystem.afterReady?.(ctx)
    const extensionsOnSite = prompts[0]?.extensionsOnSite
    expect(await extensionsOnSite?.(SHARED)).toEqual(['Ad Blocker'])
    expect(await extensionsOnSite?.(APART)).toEqual([])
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
