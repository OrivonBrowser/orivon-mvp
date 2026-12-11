// What the page says of Gnosis Chain's servers for the bug report: closed words and whole, bounded counts, and nothing a server or a connection said.
import { describe, expect, it } from 'vitest'
import { problemOf } from '../light-client/rpc-failover.js'
import { MAX_OWN_SERVERS, MAX_REPORTED_CALLS, REPORT_AFTER_MS, SERVER_PROBLEMS, createServerCounts, createServerReporter, serverProblemOf, serversOfReport, serversReport } from '../server-report.js'
import type { ServerChange } from '../server-report.js'

describe('the closed word of how an execution server failed', () => {
  it('folds each trouble the light client notes to one word, and what it does not know to other', () => {
    expect(serverProblemOf('did not answer in time')).toBe('no-answer')
    expect(serverProblemOf('could not be reached')).toBe('unreachable')
    expect(serverProblemOf('could not be reached (ECONNREFUSED)')).toBe('unreachable')
    expect(serverProblemOf('answered 429')).toBe('rate-limited')
    expect(serverProblemOf('answered 503')).toBe('server-error')
    expect(serverProblemOf('answered 401')).toBe('refused')
    expect(serverProblemOf('answered something that is not JSON-RPC')).toBe('not-rpc')
    expect(serverProblemOf('answered a JSON-RPC error (code -32005)')).toBe('rpc-error')
    expect(serverProblemOf('answered a JSON-RPC error')).toBe('rpc-error')
    expect(serverProblemOf('the server of someone-else.example said hello')).toBe('other')
    expect(serverProblemOf('')).toBe('other')
  })

  it('reads every trouble the failover itself can note as one of the words, never the text', () => {
    const noted = [problemOf(Object.assign(new Error('net::ERR_CONNECTION_REFUSED at https://secret.example/key'), { code: 'ECONNREFUSED' })), problemOf(new DOMException('x', 'TimeoutError')), problemOf(new Error('anything'))]
    for (const problem of noted) expect(SERVER_PROBLEMS).toContain(serverProblemOf(problem))
    expect(JSON.stringify(noted.map(serverProblemOf))).not.toMatch(/secret|ECONN|ERR_/)
  })
})

describe('what a report of the servers holds', () => {
  it('is the same change when it is made and when it is read', () => {
    const change: ServerChange = { chosen: { kind: 'custom', own: 3, beacon: true }, tried: 12, failed: 2, last: 'rate-limited' }
    expect(serversOfReport(serversReport(change))).toEqual(change)
    expect(serversOfReport(serversReport({ tried: 1, failed: 0 }))).toEqual({ tried: 1, failed: 0 })
  })

  it('bounds the counts it says, and reads none that is over a bound', () => {
    const said = serversReport({ chosen: { kind: 'custom', own: 10_000, beacon: false }, tried: 10 ** 12, failed: 10 ** 12 })
    expect(said).toMatchObject({ serversOwn: MAX_OWN_SERVERS, serversTried: MAX_REPORTED_CALLS, serversFailed: MAX_REPORTED_CALLS })
    expect(serversOfReport({ ...said, serversOwn: MAX_OWN_SERVERS + 1 })).toBeUndefined()
    expect(serversOfReport({ ...said, serversTried: MAX_REPORTED_CALLS + 1 })).toBeUndefined()
  })

  it('reads nothing of a report that names another chain, a word that is not a closed one, a count that is not whole, or more failures than calls', () => {
    const good = serversReport({ chosen: { kind: 'orivon', own: 0, beacon: false }, tried: 2, failed: 1, last: 'no-answer' })
    expect(serversOfReport(good)).toBeDefined()
    for (const bad of [{ serversChain: 'sepolia' }, { serversKind: 'rpc.example.com' }, { serversLast: 'answered a JSON-RPC error (code 7)' }, { serversLast: 'none' }, { serversTried: -1 }, { serversTried: 1.5 }, { serversTried: '2' }, { serversFailed: 3 }, { serversBeacon: 2 }, { serversOwn: '1' }]) {
      expect(serversOfReport({ ...good, ...bad }), JSON.stringify(bad)).toBeUndefined()
    }
    expect(serversOfReport({})).toBeUndefined()
    expect(serversOfReport({ logReadChain: 'gnosis', logReadOutcome: 'answered' })).toBeUndefined()
  })
})

describe('the counts of the servers of a run', () => {
  it('know nothing of the choice, and no call, until they are told', () => {
    expect(createServerCounts().read()).toEqual({ choice: 'unknown', own: 0, beacon: 0, tried: 0, failed: 0, last: 'none' })
  })

  it('take the choice of the latest start, add up calls and failures, and keep the word of the latest failure', () => {
    const counts = createServerCounts()
    counts.take({ chosen: { kind: 'custom', own: 2, beacon: true }, tried: 5, failed: 1, last: 'unreachable' })
    counts.take({ tried: 3, failed: 0 })
    expect(counts.read()).toEqual({ choice: 'custom', own: 2, beacon: 1, tried: 8, failed: 1, last: 'unreachable' })
    counts.take({ chosen: { kind: 'orivon', own: 0, beacon: false }, tried: 1, failed: 1, last: 'refused' })
    expect(counts.read()).toEqual({ choice: 'orivon', own: 0, beacon: 0, tried: 9, failed: 2, last: 'refused' })
  })

  it('add up as whole numbers, however many reports come', () => {
    const counts = createServerCounts()
    for (let each = 0; each < 3; each++) counts.take({ tried: MAX_REPORTED_CALLS, failed: MAX_REPORTED_CALLS })
    expect(counts.read().tried).toBe(3 * MAX_REPORTED_CALLS)
    expect(Number.isSafeInteger(counts.read().tried)).toBe(true)
  })
})

describe('the page saying its servers', () => {
  function rig (taken: (url: string) => boolean | Error = () => true) {
    const bodies: Array<Record<string, unknown>> = []
    const waits: Array<() => void> = []
    const notes = createServerReporter({
      ownFetch: async (_url, init) => {
        const answer = taken(String(_url))
        if (answer instanceof Error) throw answer
        bodies.push((JSON.parse(String(init.body)) as { report: Record<string, unknown> }).report)
        return { ok: answer }
      },
      after: (then, ms) => { expect(ms).toBe(REPORT_AFTER_MS); waits.push(then) }
    })
    const flush = async (): Promise<void> => { waits.splice(0).forEach((then) => { then() }); await new Promise<void>((resolve) => { setTimeout(resolve, 0) }) }
    return { notes, bodies, flush, waits }
  }

  it('says a burst of calls as one report, with the words of how each failed and no text of a server', async () => {
    const { notes, bodies, flush, waits } = rig()
    notes.chosen({ kind: 'custom', own: 1, beacon: false })
    notes.outcome(undefined)
    notes.outcome('answered 429')
    notes.outcome('could not be reached (ECONNRESET)')
    expect(waits, 'one wait for the burst').toHaveLength(1)
    await flush()
    expect(bodies).toEqual([{ serversChain: 'gnosis', serversKind: 'custom', serversOwn: 1, serversBeacon: 0, serversTried: 3, serversFailed: 2, serversLast: 'unreachable' }])
    expect(JSON.stringify(bodies)).not.toMatch(/429|ECONN/)
    notes.outcome(undefined)
    await flush()
    expect(bodies[1]).toEqual({ serversChain: 'gnosis', serversTried: 1, serversFailed: 0 })
    await flush()
    expect(bodies, 'nothing is said when nothing changed').toHaveLength(2)
  })

  it('says a report the browser did not take again with what changed since, and never fails a call for it', async () => {
    let refuse: boolean | Error = false
    const { notes, bodies, flush } = rig(() => refuse)
    notes.outcome('answered 500')
    await flush()
    expect(bodies).toHaveLength(1)
    refuse = new Error('door closed')
    notes.outcome(undefined)
    await flush()
    refuse = true
    notes.outcome('did not answer in time')
    await flush()
    expect(bodies.at(-1)).toEqual({ serversChain: 'gnosis', serversTried: 3, serversFailed: 2, serversLast: 'no-answer' })
  })

  it('says a report the browser did not take again by itself, without waiting for another call', async () => {
    let taking = false
    const { notes, bodies, flush, waits } = rig(() => taking)
    notes.outcome('answered 500')
    await flush()
    expect(bodies, 'the report was sent and not taken').toHaveLength(1)
    expect(waits, 'a second wait is set, so the counts do not wait for the next call').toHaveLength(1)
    taking = true
    await flush()
    expect(bodies).toHaveLength(2)
    expect(bodies[1]).toEqual({ serversChain: 'gnosis', serversTried: 1, serversFailed: 1, serversLast: 'server-error' })
    await flush()
    expect(bodies, 'nothing more is said once it was taken').toHaveLength(2)
  })

  it('has one report on its way at a time, so a later word is never replaced by an older one that was not taken', async () => {
    const bodies: Array<Record<string, unknown>> = []
    const replies: Array<(reply: { ok: boolean }) => void> = []
    const waits: Array<() => void> = []
    const notes = createServerReporter({
      ownFetch: async (_url, init) => {
        bodies.push((JSON.parse(String(init.body)) as { report: Record<string, unknown> }).report)
        return await new Promise<{ ok: boolean }>((resolve) => { replies.push(resolve) })
      },
      after: (then) => { waits.push(then) }
    })
    const flush = async (): Promise<void> => { waits.splice(0).forEach((then) => { then() }); await new Promise<void>((resolve) => { setTimeout(resolve, 0) }) }
    notes.outcome('answered 500')
    await flush()
    notes.outcome('did not answer in time')
    await flush()
    expect(bodies, 'the first report is still on its way, so nothing else is sent').toHaveLength(1)
    replies[0]?.({ ok: false })
    await new Promise<void>((resolve) => { setTimeout(resolve, 0) })
    await flush()
    expect(bodies).toHaveLength(2)
    expect(bodies[1], 'what the first said and what changed since, with the newer word').toEqual({ serversChain: 'gnosis', serversTried: 2, serversFailed: 2, serversLast: 'no-answer' })
  })

  it('keeps the start it told of until a report is taken, and says it again with the next', async () => {
    const { notes, bodies, flush } = rig(() => false)
    notes.chosen({ kind: 'orivon', own: 0, beacon: false })
    for (let each = 0; each < 5; each++) notes.outcome(undefined)
    await flush()
    notes.outcome(undefined)
    await flush()
    expect(bodies.map((body) => [body['serversKind'], body['serversTried']])).toEqual([['orivon', 5], ['orivon', 6]])
  })
})
