// The sheets the official publishing standards put before the person, drawn by the real gate over the real registry: the IPFS publish sheet says who sees this computer's network
// address before the person allows, and creating a Swarm feed (`SWARM_0_4`) is asked at every call and refused without a yes, as an upload is.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { topLevel } from '../../../standards/call-context.js'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import type { QuestionResult, QuestionSpec } from '../../shell/question/question-spec.js'
import { ALLOW, NOT_NOW } from '../confirm-each-call/confirm-sheet.js'
import { createConfirmGate } from '../confirm-each-call/confirm-gate.js'
import { YesBook } from '../confirm-each-call/yes-book.js'
import { createStandardRouter, type CodeProvider } from '../standard-router.js'

const SITE = 'https://garden.example'
const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const never = new AbortController().signal
const FEED = { owner: 'ab'.repeat(20), topic: 'cd'.repeat(32), manifest: 'ef'.repeat(32), sealed: true }

/** An integration that answers every code and function the specs below call, and says which it was asked. */
function provider (): CodeProvider & { calls: string[] } {
  const calls: string[] = []
  return {
    id: 'node',
    name: 'node',
    where: 'this computer',
    codes: ['IPFS_0_2', 'IPFS_0_3', 'SWARM_0_2', 'SWARM_0_3', 'SWARM_0_4'],
    calls,
    async call (code, fn) {
      calls.push(`${code} ${fn}`)
      return fn === 'feedCreate' ? FEED : { verdict: 'ok' }
    }
  }
}

/** A router over the official modules whose gate puts each sheet to `answer`, and keeps the sheets it drew. */
function world (answer: () => QuestionResult) {
  const node = provider()
  const sheets: QuestionSpec[] = []
  const gate = createConfirmGate({
    yes: new YesBook(),
    ask: async (_sender, spec) => { sheets.push(spec); return answer() },
    originOf: (principal) => principal.startsWith('https://') ? principal : undefined
  })
  const router = createStandardRouter({
    registry: createStandardRegistry(OFFICIAL_MODULES).asView(),
    providers: { providersFor: () => [node], coreFor: () => [] },
    now: Date.now,
    confirmEach: () => gate
  })
  const call = async (code: string, fn: string, args: unknown[]): Promise<unknown> => await router.call({ ...topLevel(SITE, Date.now(), 10_000, undefined, 7), code, fn, args }, never)
  return { call, node, sheets }
}

const YES: QuestionResult = { response: ALLOW, checkboxChecked: false, clicked: true }
const NO: QuestionResult = { response: NOT_NOW, checkboxChecked: false, clicked: true }

async function codeOf (promise: Promise<unknown>): Promise<string> {
  try {
    await promise
    return 'resolved'
  } catch (error) {
    return (error as { code?: string }).code ?? String(error)
  }
}

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

describe('the sheet before a site publishes from this computer through IPFS', () => {
  it.each(['IPFS_0_2', 'IPFS_0_3'])('says visitors will see this computer\'s network address, or the relay\'s, before the person allows (%s)', async (code) => {
    const { call, node, sheets } = world(() => NO)
    await call(code, 'provide', [CID])
    expect(sheets).toHaveLength(1)
    expect(node.calls, 'nothing is sent before the person says yes').toEqual([])
    const detail = sheets[0]?.detail ?? ''
    expect(detail).toContain('What this tells about you:')
    expect(detail).toMatch(/visitors, who see its network address, or that of the relay you set, which sees every visit/)
    expect(detail).toContain('shares one identity')
  })
})

describe('creating a Swarm feed (SWARM_0_4)', () => {
  it('is asked at every call, on the sheet of the publish group, and no yes is kept for the next', async () => {
    const { call, node, sheets } = world(() => YES)
    expect(await call('SWARM_0_4', 'feedCreate', ['my-site'])).toEqual(FEED)
    expect(await call('SWARM_0_4', 'feedCreate', ['my-site'])).toEqual(FEED)
    expect(await call('SWARM_0_4', 'feedCreate', ['other'])).toEqual(FEED)
    expect(sheets).toHaveLength(3)
    expect(sheets[0]?.message).toContain('Publish files to Swarm')
    expect(sheets[0]?.facts?.[0]).toBe('Standard: Swarm')
    expect(node.calls).toEqual(['SWARM_0_4 feedCreate', 'SWARM_0_4 feedCreate', 'SWARM_0_4 feedCreate'])
  })

  it('is refused denied without a yes, and the integration is never asked to make the feed', async () => {
    const { call, node, sheets } = world(() => NO)
    expect(await codeOf(call('SWARM_0_4', 'feedCreate', ['my-site']))).toBe('denied')
    expect(await codeOf(call('SWARM_0_4', 'feedCreate', ['my-site']))).toBe('denied')
    expect(sheets).toHaveLength(2)
    expect(node.calls).toEqual([])
  })

  it('leaves the older Swarm codes as they were: no sheet for feedCreate', async () => {
    const { call, node, sheets } = world(() => NO)
    for (const code of ['SWARM_0_2', 'SWARM_0_3']) expect(await call(code, 'feedCreate', ['my-site']), code).toEqual(FEED)
    expect(sheets).toHaveLength(0)
    expect(node.calls).toEqual(['SWARM_0_2 feedCreate', 'SWARM_0_3 feedCreate'])
  })
})
