import { describe, expect, it, vi } from 'vitest'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import type { SubsystemContext } from '../../registry.js'
import { installAgentReads } from '../install-agent-reads.js'

const askQuestion = vi.hoisted(() => vi.fn(async () => ({ response: 1 })))
vi.mock('../../shell/question/ask-question.js', () => ({ askQuestion }))

const AGENT = 'integration:https://agent.orivon.invalid#agent'
const ctx = { integrations: { entries: () => [{ id: 'builtin:orivon-agent', principal: AGENT, name: 'Orivon AI agent', builtIn: true }] } } as unknown as SubsystemContext

describe('the record of what an agent reads, as the browser makes it', () => {
  it('asks the person about an address they typed to an agent, whichever agent it is', async () => {
    const reads = installAgentReads(ctx, createStandardRegistry(OFFICIAL_MODULES).asView(), () => 1_000)
    reads.asked(AGENT, { code: 'LLM_0_1', fn: 'respond', args: [{ conversationId: 'c1', input: [{ role: 'user', parts: [{ type: 'text', text: 'read https://news.example/today' }] }] }] })
    await expect(reads.admitCall(AGENT, { caller: AGENT, code: 'WEB_FETCH_0_1', fn: 'fetchText', args: ['https://news.example/today'], signal: new AbortController().signal })).rejects.toMatchObject({ code: 'denied' })
    expect(askQuestion).toHaveBeenCalledOnce()
  })
})
