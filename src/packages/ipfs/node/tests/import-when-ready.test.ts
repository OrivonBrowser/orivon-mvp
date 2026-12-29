import { describe, expect, it } from 'vitest'
import { OFFER_INDEX } from '../../../../integrations/host-offer-wire.js'
import { CARRY_FAILED_WORDS, FIRST_ASK_MS, LONGEST_ASK_MS, nodeMayStart } from '../../../../integrations/offer-wait.js'
import { WAITING_CONDITION, WAITING_CONDITION_WORDS, importWhenReady } from '../import-when-ready.js'
import type { WaitDeps } from '../import-when-ready.js'
import { createPageFs } from '../storage/page-fs.js'
import { memoryBackend } from './memory-backend.test-helpers.js'

/** The browser's answers to the list, in turn and then the last for ever. */
function door (...statuses: Array<404 | 503 | 500>): { deps: (sleep: WaitDeps['sleep']) => WaitDeps, said: Array<[string, string | undefined]>, asks: () => number } {
  const said: Array<[string, string | undefined]> = []
  let asks = 0
  const deps = (sleep: WaitDeps['sleep']): WaitDeps => ({
    fetch: async (input) => {
      expect(input).toBe(OFFER_INDEX)
      const status = statuses[Math.min(asks, statuses.length - 1)] ?? 404
      asks += 1
      return new Response(status === 503 ? '{"state":"not-ready"}' : null, { status })
    },
    fs: createPageFs(memoryBackend()),
    keep: () => undefined,
    forget: () => undefined,
    sleep,
    condition: (id, words) => { said.push([id, words]) }
  })
  return { deps, said, asks: () => asks }
}

describe('waiting for an earlier node the browser cannot lend yet', () => {
  it('asks again until the browser answers, says it waits for as long as it does, and then clears it', async () => {
    const { deps, said, asks } = door(503, 503, 503, 404)
    const pauses: number[] = []
    expect(await importWhenReady(deps(async (ms) => { pauses.push(ms) }))).toBe('none')
    expect(asks()).toBe(4)
    expect(pauses).toEqual([FIRST_ASK_MS, FIRST_ASK_MS * 2, FIRST_ASK_MS * 4])
    expect(said).toEqual([[WAITING_CONDITION, WAITING_CONDITION_WORDS], [WAITING_CONDITION, undefined]])
  })

  it('never lets the pause grow past the longest, and never gives up while the page runs', async () => {
    const { deps, asks } = door(503)
    const pauses: number[] = []
    expect(await importWhenReady(deps(async (ms) => { pauses.push(ms); if (pauses.length === 12) throw new Error('the page closed') }))).toBe('failed')
    expect(asks()).toBe(12)
    expect(Math.max(...pauses)).toBe(LONGEST_ASK_MS)
    expect(pauses.slice(-3)).toEqual([LONGEST_ASK_MS, LONGEST_ASK_MS, LONGEST_ASK_MS])
  })

  it('clears what it said when it stops for any reason, and says nothing when there was nothing to wait for', async () => {
    const { deps, said } = door(503)
    expect(await importWhenReady(deps(async () => { throw new Error('the page closed') }))).toBe('failed')
    expect(said).toEqual([[WAITING_CONDITION, WAITING_CONDITION_WORDS], [WAITING_CONDITION, undefined], [WAITING_CONDITION, `${CARRY_FAILED_WORDS}: carry-error`]])
    const none = door(404)
    expect(await importWhenReady(none.deps(async () => { throw new Error('must not wait') }))).toBe('none')
    expect(none.said).toEqual([])
  })
})

describe('a carry that failed', () => {
  it('leaves the node down: only a carried node or none lets it start', async () => {
    expect((['imported', 'none', 'apart', 'failed'] as const).map(nodeMayStart)).toEqual([true, true, true, false])
    const { deps, said } = door(500)
    const end = await importWhenReady(deps(async () => { throw new Error('must not wait') }))
    expect(end).toBe('failed')
    expect(nodeMayStart(end)).toBe(false)
    expect(said).toEqual([[WAITING_CONDITION, `${CARRY_FAILED_WORDS}: offer-unreadable`]])
  })

  it('says why in the words, once the waiting words are cleared, and never anything but a closed code', async () => {
    const { deps, said } = door(503, 500)
    await importWhenReady(deps(async () => undefined))
    expect(said.map(([, words]) => words)).toEqual([WAITING_CONDITION_WORDS, undefined, `${CARRY_FAILED_WORDS}: offer-unreadable`])
    expect(said.every(([id]) => id === WAITING_CONDITION)).toBe(true)
    expect(said[2]?.[1]).toMatch(/^[A-Za-z ]+: [a-z-]+$/)
  })
})
