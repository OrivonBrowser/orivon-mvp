// What the rule for a composed address does in each mode: only Auto lets it go with no question, and what it let go is counted.
import { describe, expect, it } from 'vitest'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import { normalAddress } from '../address-keys.js'
import { AGENT_MODES, type AgentMode } from '../modes.js'
import { createAgentReads } from '../reads.js'
import type { ComposedQuestion, ComposedRead, ReadAnswer } from '../reads.js'

const view = createStandardRegistry(OFFICIAL_MODULES).asView()
const AGENT = 'integration:https://agent.example#helper'
const OTHER = 'integration:https://other.example#helper'
const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'

function setup (modes: Record<string, AgentMode>, answer: ReadAnswer = 'refuse') {
  const asked: ComposedQuestion[] = []
  const reads = createAgentReads({
    now: () => 1_000,
    view,
    believesWords: () => false,
    ask: async (question) => { asked.push(question); return answer },
    mode: (agent) => modes[agent] ?? 'manual'
  })
  const read = (url: string, over: Partial<ComposedRead> = {}): ComposedRead => ({ agent: AGENT, caller: AGENT, kind: 'page', key: normalAddress(url) ?? url, shown: url, target: new URL(url).origin, signal: new AbortController().signal, ...over })
  return { reads, asked, read }
}

describe('a read of an address the model composed', () => {
  it.each(AGENT_MODES.filter((mode) => mode !== 'auto'))('asks in %s, and a refusal is the call\'s no', async (mode) => {
    const { reads, asked, read } = setup({ [AGENT]: mode })
    expect(await reads.admit(read('https://pages.example/composed?d=1'))).toBe(false)
    expect(asked).toHaveLength(1)
    expect(reads.counts().declined).toEqual({ page: 1 })
    expect('went' in reads.counts()).toBe(false)
  })

  it('goes with no question in Auto, whatever the kind of read, and is counted by kind alone', async () => {
    const { reads, asked, read } = setup({ [AGENT]: 'auto' })
    expect(await reads.admit(read('https://pages.example/composed?d=the-text-the-model-had-read'))).toBe(true)
    expect(await reads.admit(read('https://unused.example/', { kind: 'ipfs', key: CID }))).toBe(true)
    expect(await reads.admit(read('https://unused.example/', { kind: 'bzz', key: 'a'.repeat(64) }))).toBe(true)
    expect(asked).toEqual([])
    expect(reads.counts()).toEqual({ accepted: {}, declined: {}, closed: {}, malformed: {}, went: { page: 1, ipfs: 1, bzz: 1 } })
    expect(JSON.stringify(reads.counts())).not.toMatch(/example|the-text/)
  })

  it('does not count a read the browser had shown the agent: it needed no mode to go', async () => {
    const { reads, read } = setup({ [AGENT]: 'auto' })
    reads.heard(AGENT, { code: 'WEB_FETCH_0_1', fn: 'fetchText' }, { url: 'https://pages.example/start', status: 200, contentType: 'text/html', text: '(https://pages.example/linked)', truncated: false, trust: 'untrusted' })
    expect(await reads.admit(read('https://pages.example/linked'))).toBe(true)
    expect('went' in reads.counts()).toBe(false)
  })

  it('takes the mode of the agent it serves, not of the caller that makes the call', async () => {
    const { reads, asked, read } = setup({ [AGENT]: 'auto', [OTHER]: 'manual' })
    expect(await reads.admit(read('https://pages.example/a?d=1'))).toBe(true)
    expect(await reads.admit(read('https://pages.example/b?d=1', { agent: OTHER, caller: OTHER }))).toBe(false)
    expect(asked).toHaveLength(1)
  })

  it('asks again as soon as the agent leaves Auto, and goes again when it is back', async () => {
    const modes: Record<string, AgentMode> = { [AGENT]: 'auto' }
    const { reads, asked, read } = setup(modes)
    expect(await reads.admit(read('https://pages.example/a?d=1'))).toBe(true)
    modes[AGENT] = 'plan'
    expect(await reads.admit(read('https://pages.example/a?d=1'))).toBe(false)
    modes[AGENT] = 'auto'
    expect(await reads.admit(read('https://pages.example/a?d=1'))).toBe(true)
    expect(asked).toHaveLength(1)
  })

  it('still ends a call whose address cannot be read as one as denied with no question, in Auto too', async () => {
    const { reads, asked } = setup({ [AGENT]: 'auto' })
    await expect(reads.admitCall(AGENT, { caller: AGENT, code: 'WEB_FETCH_0_1', fn: 'fetchText', args: ['ftp://not-a-web-address.example/'], signal: new AbortController().signal })).rejects.toMatchObject({ code: 'denied' })
    expect(asked).toEqual([])
    expect(reads.counts().malformed).toEqual({ page: 1 })
    expect('went' in reads.counts()).toBe(false)
  })

  it('lets a call that composes an address go on with no question in Auto, through admitCall', async () => {
    const { reads, asked } = setup({ [AGENT]: 'auto' })
    await reads.admitCall(AGENT, { caller: AGENT, code: 'WEB_FETCH_0_1', fn: 'fetchText', args: ['https://pages.example/composed?d=1'], signal: new AbortController().signal })
    expect(asked).toEqual([])
    expect(reads.counts().went).toEqual({ page: 1 })
  })

  it('is Manual when no mode is given', async () => {
    const asked: ComposedQuestion[] = []
    const reads = createAgentReads({ now: () => 1_000, view, believesWords: () => false, ask: async (question) => { asked.push(question); return 'refuse' } })
    await expect(reads.admitCall(AGENT, { caller: AGENT, code: 'WEB_FETCH_0_1', fn: 'fetchText', args: ['https://pages.example/composed?d=1'], signal: new AbortController().signal })).rejects.toMatchObject({ code: 'denied' })
    expect(asked).toHaveLength(1)
  })
})
