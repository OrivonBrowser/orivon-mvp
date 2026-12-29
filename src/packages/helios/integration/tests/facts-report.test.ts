import { describe, expect, it } from 'vitest'
import type { CheckpointReading } from '../checkpoints.js'
import { createFactsReporter, factsOfReport } from '../facts-report.js'
import type { ChainFacts, ChainFactsNotes } from '../facts-report.js'
import type { ServerCounts } from '../light-client/server-tally.js'

const ORIVON = { execution: false, consensus: false }
const counts = (place: number, answered: number): ServerCounts => ({ role: 'execution', place, answered, cut: 0, refused: 0, silent: 0, nameNotFound: 0, unreachable: 0 })

function page (): { notes: ChainFactsNotes, said: () => Promise<ChainFacts>, answers: { ok: boolean, status?: number }, clock: { now: number }, reading: { value: CheckpointReading } } {
  const waiting: Array<() => void> = []
  const sent: ChainFacts[] = []
  const answers: { ok: boolean, status?: number } = { ok: true }
  const clock = { now: 1000 }
  const reading: { value: CheckpointReading } = { value: { ok: true, source: 'fetched', ageSeconds: 7200, asked: [] } }
  const notes = createFactsReporter({
    chain: 'ethereum',
    run: 7,
    now: () => clock.now,
    reading: () => reading.value,
    after: (then) => { waiting.push(then) },
    ownFetch: async (_url, init) => {
      sent.push(factsOfReport((JSON.parse(init.body as string) as { report: Record<string, string | number> }).report) as ChainFacts)
      return answers
    }
  })
  const said = async (): Promise<ChainFacts> => {
    waiting.splice(0).forEach((then) => { then() })
    await new Promise((resolve) => { setTimeout(resolve, 0) })
    return sent.at(-1) as ChainFacts
  }
  return { notes, said, answers, clock, reading }
}

describe('what the page says of a chain for the bug report', () => {
  it('keeps the failures, the first sync and the lead, with the checkpoint at hand', async () => {
    const { notes, said, clock } = page()
    notes.state({ state: 'syncing', since: 0 })
    notes.state({ state: 'failed', reason: 'r', retryAt: undefined, code: 'clock-behind', clockLeadMs: 40_000 })
    clock.now = 9000
    notes.state({ state: 'synced', block: 1, at: 0 })
    expect(await said()).toMatchObject({ run: 7, state: 'synced', failure: 'clock-behind', failedStarts: 1, msToFirstSync: 8000, secondsBehind: 40, source: 'fetched', ageHours: 2 })
  })

  it('keeps how old the block read is while a backup beacon server is followed, and drops it once it is not', async () => {
    const { notes, said } = page()
    notes.state({ state: 'synced', block: 1, at: 0, olderHeadMinutes: 7 })
    expect((await said()).olderHeadMinutes).toBe(7)
    notes.state({ state: 'synced', block: 2, at: 0 })
    expect(await said()).not.toHaveProperty('olderHeadMinutes')
    notes.state({ state: 'synced', block: 3, at: 0, olderHeadMinutes: 12 })
    notes.state({ state: 'syncing', since: 0 })
    expect(await said()).not.toHaveProperty('olderHeadMinutes')
  })

  it('adds up the counts of each client started, none of a server the person named', async () => {
    const { notes, said } = page()
    notes.client(ORIVON)([counts(1, 2)])
    const second = notes.client(ORIVON)
    second([counts(1, 1)])
    second([counts(1, 3)])
    notes.checkpointServer(2, 'silent', ORIVON)
    expect((await said()).servers).toEqual([{ role: 'checkpoint', place: 2, answered: 0, cut: 0, refused: 0, silent: 1, nameNotFound: 0, unreachable: 0 }, counts(1, 5)].sort((a, b) => a.role === 'execution' ? -1 : b.role === 'execution' ? 1 : 0))
    const own = { execution: true, consensus: true }
    notes.client(own)([counts(2, 9)])
    notes.checkpointServer(3, 'answered', own)
    const facts = await said()
    expect(facts.own).toEqual(own)
    expect(facts.servers).toHaveLength(2)
  })

  it('takes the clock: the client\'s lead once synced, taken back when it is off, and before that only a broad one of a checkpoint fetch', async () => {
    const { notes, said } = page()
    notes.lead({ ms: 90_000, broad: false })
    expect(await said()).not.toHaveProperty('lead')
    notes.lead({ ms: 90_000_000, broad: true })
    expect((await said()).lead).toEqual({ ms: 90_000_000, broad: true })
    notes.state({ state: 'starting' })
    expect(await said()).not.toHaveProperty('lead')
    notes.state({ state: 'synced', block: 1, at: 0, clockLeadMs: -5000, clockLeadBroad: true })
    expect((await said()).lead).toEqual({ ms: -5000, broad: true })
    notes.lead({ ms: 1000, broad: true })
    expect(await said()).not.toHaveProperty('lead')
    notes.state({ state: 'off' })
    expect((await said()).lead).toBeNull()
  })

  it('says again what the browser did not take', async () => {
    const { notes, said, answers } = page()
    answers.ok = false
    notes.state({ state: 'off' })
    await said()
    answers.ok = true
    expect((await said()).lead).toBeNull()
  })

  it('states a checkpoint that cannot be had and why the last fetch failed', async () => {
    const { notes, said, reading } = page()
    reading.value = { ok: false, problem: 'too-old', ageSeconds: 90_000, fetchProblem: 'disagree', asked: [] }
    notes.changed()
    expect(await said()).toMatchObject({ state: 'off', problem: 'too-old', ageHours: 25, fetchProblem: 'disagree' })
  })
})

describe('the counts of a server in a report', () => {
  it('are left out when they are not one for each way a request can end', () => {
    const report = { factsChain: 'ethereum', factsRun: 1, factsState: 'synced', factsFailed: 0, factsOwn: 0, factsExecution1: '1,0,0,0,0', factsExecution2: '1,2,0,0,0,0' }
    expect(factsOfReport(report)?.servers).toEqual([{ ...counts(2, 1), cut: 2 }])
  })
})

describe('a page that is lent no report door', () => {
  it('stops saying its facts once the door answers 404, and keeps trying after any other failure', async () => {
    for (const [status, tries] of [[404, 1], [500, 4]] as const) {
      const waiting: Array<() => void> = []
      let posts = 0
      const notes = createFactsReporter({
        chain: 'ethereum', run: 1, now: () => 0, reading: () => ({ ok: true, source: 'fetched', ageSeconds: 0, asked: [] }),
        after: (then) => { waiting.push(then) },
        ownFetch: async () => { posts++; return { ok: false, status } }
      })
      for (let turn = 0; turn < 4; turn++) {
        if (turn < 2) notes.state({ state: 'synced', block: turn, at: 0 })
        waiting.splice(0).forEach((then) => { then() })
        await new Promise((resolve) => { setTimeout(resolve, 0) })
      }
      expect(posts, String(status)).toBe(tries)
    }
  })
})
