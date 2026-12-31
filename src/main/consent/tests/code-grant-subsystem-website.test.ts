import { beforeEach, describe, expect, it, vi } from 'vitest'

// The subsystem tells a registered Web3site from an ordinary website by the broker's own registration, read when the question is built. The question is
// asked through askQuestion, which imports electron at module scope, so it is replaced and records what the panel would have been given.
vi.mock('electron', () => ({}))
const askQuestion = vi.fn()
vi.mock('../../shell/question/ask-question.js', () => ({ askQuestion }))
vi.mock('../../shell/navigation-hold.js', () => ({ holdNavigation: () => () => {} }))
vi.mock('../../verifier/loaded-under-origin.js', () => ({ loadedUnderOrigin: async () => 'checked' as const, onPlainHttp: () => false }))
vi.mock('../../verifier/verifier-subsystem.js', () => ({ uncheckedSourceNow: () => undefined }))
// No site is given anything here: every question is drawn (`given-sites.test.ts` covers the ones that are not).
vi.mock('../given-sites-wiring.js', () => ({ givenSitesOf: () => ({ use: (ask: unknown) => ask }) }))
vi.mock('../../children/child-host.js', () => ({ isChildHostFor: () => false }))

const { codeGrantSubsystem } = await import('../code-grant-subsystem.js')
const { createSubsystemContext, publishBroker, publishStandards } = await import('../../registry.js')
const { stubBroker } = await import('../../../broker/transport/tests/ipc.test-helpers.js')
const { createStandardsService } = await import('../../standards/standards-service.js')

import type { App } from 'electron'
import type { Broker } from '../../../broker/broker-contracts.js'
import type { CodeGrantPlan } from '../../../broker/use-contracts.js'
import type { QuestionSpec } from '../../shell/question/question-spec.js'

const fakeApp = { getPath: () => '/nonexistent/orivon-test-profile' } as unknown as App
const READ: CodeGrantPlan = { origin: 'https://reader.eth', unasked: true, codes: [{ code: 'WEB_FETCH_0_1', known: true, declined: false, groups: [{ id: 'read', words: 'Read web pages as text', risk: 5, section: 'read', alreadyGranted: false }] }] }
const tab = { window: () => undefined, stillOn: () => true, contents: () => ({ id: 1 }) }

async function askedFor (origin: string, registered: readonly string[]): Promise<QuestionSpec> {
  const ctx = createSubsystemContext(fakeApp)
  const base = stubBroker([], { use: { plan: (planned: string) => ({ ...READ, origin: planned }) } }) as unknown as Broker
  publishBroker(ctx, { ...base, app: { ...base.app, isRegisteredSync: (asked: string) => registered.includes(asked) } } as Broker)
  publishStandards(ctx, createStandardsService())
  await codeGrantSubsystem.afterReady?.(ctx)
  askQuestion.mockResolvedValueOnce({ response: 0, checkboxChecked: false, clicked: true })
  await ctx.askCodeGrant?.(origin, { ...READ, origin }, tab, new AbortController().signal)
  return askQuestion.mock.calls[0]?.[1] as QuestionSpec
}

beforeEach(() => { askQuestion.mockReset() })

describe('codeGrantSubsystem: the website warning', () => {
  it('draws the question of an origin the broker holds no manifest for in the warning style', async () => {
    const spec = await askedFor('https://plain.example', [])
    expect(spec).toMatchObject({ warning: true, doublePress: [1, 2] })
    expect(spec.message).toContain('ordinary website, not a Web3site')
  })

  it('draws the question of a registered Web3site as it always was', async () => {
    const spec = await askedFor('https://reader.eth', ['https://reader.eth'])
    expect(spec).not.toHaveProperty('warning')
    expect(spec).not.toHaveProperty('doublePress')
    expect(spec.choices?.[0]?.detail).toMatch(/^Can send what it sees out through the addresses of web pages it reads/)
  })
})
