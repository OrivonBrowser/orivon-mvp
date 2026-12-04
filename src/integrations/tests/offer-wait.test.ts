import { describe, expect, it } from 'vitest'
import { CARRY_FAILED_WORDS, FIRST_ASK_MS, LONGEST_ASK_MS, OFFER_WAITING, askUntilAnswered, carryFailedWords, nodeMayStart } from '../offer-wait.js'

type Answer = typeof OFFER_WAITING | 'none' | 'imported'

/** A door that answers `answers` in turn and then the last for ever, and the pauses and the on/off words a caller saw. */
function door (...answers: Answer[]): { run: (sleep?: (ms: number) => Promise<void>) => Promise<Exclude<Answer, typeof OFFER_WAITING>>, pauses: number[], said: boolean[], asks: () => number } {
  const pauses: number[] = []
  const said: boolean[] = []
  let asks = 0
  return {
    pauses,
    said,
    asks: () => asks,
    run: async (sleep = async () => undefined) => await askUntilAnswered<Answer>({
      ask: async () => answers[Math.min(asks++, answers.length - 1)] ?? 'none',
      sleep: async (ms) => { pauses.push(ms); await sleep(ms) },
      waiting: (on) => { said.push(on) }
    })
  }
}

describe('asking a door that is not ready yet', () => {
  it('asks again with a pause that doubles until the door answers, and says it waits for as long as it does', async () => {
    const { run, pauses, said, asks } = door(OFFER_WAITING, OFFER_WAITING, OFFER_WAITING, 'imported')
    expect(await run()).toBe('imported')
    expect(asks()).toBe(4)
    expect(pauses).toEqual([FIRST_ASK_MS, FIRST_ASK_MS * 2, FIRST_ASK_MS * 4])
    expect(said).toEqual([true, false])
  })

  it('never lets the pause grow past the longest, and never gives up while the page runs', async () => {
    const { run, pauses, asks } = door(OFFER_WAITING)
    await expect(run(async () => { if (pauses.length === 12) throw new Error('the page closed') })).rejects.toThrow('the page closed')
    expect(asks()).toBe(12)
    expect(Math.max(...pauses)).toBe(LONGEST_ASK_MS)
    expect(pauses.slice(-3)).toEqual([LONGEST_ASK_MS, LONGEST_ASK_MS, LONGEST_ASK_MS])
  })

  it('tells the caller the wait is over when it stops for any reason, and says nothing when the first look is answered', async () => {
    const stopped = door(OFFER_WAITING)
    await expect(stopped.run(async () => { throw new Error('the page closed') })).rejects.toThrow()
    expect(stopped.said).toEqual([true, false])
    const none = door('none')
    expect(await none.run(async () => { throw new Error('must not wait') })).toBe('none')
    expect(none.said).toEqual([])
  })
})

describe('what a carry that ended lets the node do', () => {
  it('starts the node only on an earlier node carried in or none, never after a failure', () => {
    expect(nodeMayStart('imported')).toBe(true)
    expect(nodeMayStart('none')).toBe(true)
    expect(nodeMayStart('failed')).toBe(false)
  })

  it('words a failure as the fixed sentence and a closed code, within what a condition shows', () => {
    expect(carryFailedWords('copy-failed')).toBe(`${CARRY_FAILED_WORDS}: copy-failed`)
    expect(carryFailedWords('x'.repeat(200))).toHaveLength(80)
    expect(CARRY_FAILED_WORDS).toBe('The earlier node could not be carried')
  })
})
