import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { isLimited } from '../../../integrations/condition-report.js'
import { reportedWords } from '../channel-words.js'
import { NET, SITE, callsOf, rig } from './channel-fakes.js'
import type { Rig } from './channel-fakes.js'

beforeEach(() => { vi.useFakeTimers({ now: 1_000_000 }) })
afterEach(() => { vi.useRealTimers() })

const settle = async (): Promise<void> => { await vi.advanceTimersByTimeAsync(0) }

/** Asks the document for a call, waits until it was sent, and returns the call's id and its outcome. */
async function ask (r: Rig): Promise<{ id: number, settled: Promise<unknown> }> {
  const before = callsOf(r.sent).length
  const deadlineAt = Date.now() + 10_000
  const settled = r.channel.call({ code: NET, fn: 'getBlockHeight', args: [], depth: 1, deadlineAt, signal: new AbortController().signal, serves: { caller: SITE, depth: 1, deadlineAt } })
  settled.catch(() => {})
  await settle()
  const sent = callsOf(r.sent)
  expect(sent.length).toBe(before + 1)
  return { id: sent[sent.length - 1]?.id ?? 0, settled }
}

describe('the words the document gave for a failed call', () => {
  it('are kept beside the error of an unavailable failure, a declined call and a limit, and of no other failure', async () => {
    const r = rig()
    const failures: Array<[Record<string, unknown>, string | undefined]> = [
      [{ code: 'unavailable', words: 'the explorer is down' }, 'the explorer is down'],
      [{ code: 'invalid', refused: true, words: 'the explorer said no' }, 'the explorer said no'],
      [{ code: 'limit', limited: true, words: 'this site keeps as much as it may' }, 'this site keeps as much as it may'],
      [{ code: 'invalid', words: 'plain invalid' }, undefined],
      [{ code: 'limit', words: 'a nested limit' }, undefined],
      [{ code: 'denied', words: 'you may not' }, undefined],
      [{ code: 'unavailable' }, undefined]
    ]
    for (const [failure, words] of failures) {
      const { id, settled } = await ask(r)
      r.channel.receive({ type: 'reply', id, ok: false, ...failure })
      const error = await settled.catch((caught: unknown) => caught)
      expect(reportedWords(error), JSON.stringify(failure)).toBe(words)
    }
    expect(r.strikes).toEqual([])
  })

  it('mark the error of a limit the integration said it keeps, so the router ends its walk', async () => {
    const r = rig()
    const { id, settled } = await ask(r)
    r.channel.receive({ type: 'reply', id, ok: false, code: 'limit', limited: true, words: 'full' })
    expect(isLimited(await settled.catch((caught: unknown) => caught))).toBe(true)
  })
})
