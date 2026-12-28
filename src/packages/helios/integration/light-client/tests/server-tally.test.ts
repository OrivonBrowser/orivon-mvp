import { describe, expect, it } from 'vitest'
import { countedFetch, outcomeOf, ServerTally } from '../server-tally.js'
import type { ServerOutcome } from '../server-tally.js'
import { failureCode } from '../helios-errors.js'
import { NO_ANSWER, problemOf } from '../rpc-failover.js'

describe('outcomeOf', () => {
  it('reads the failover words as answered, refused, silent, not found or unreachable', () => {
    expect(outcomeOf(undefined)).toBe('answered')
    expect(outcomeOf('answered 403')).toBe('refused')
    expect(outcomeOf('answered a JSON-RPC error (code -32000)')).toBe('refused')
    expect(outcomeOf(NO_ANSWER)).toBe('silent')
    expect(outcomeOf(problemOf(new Error('net::ERR_NAME_NOT_RESOLVED')))).toBe('nameNotFound')
    expect(outcomeOf(problemOf(Object.assign(new Error('x'), { code: 'ENOTFOUND' })))).toBe('nameNotFound')
    expect(outcomeOf(problemOf(new Error('net::ERR_CONNECTION_TIMED_OUT')))).toBe('silent')
    expect(outcomeOf(problemOf(new Error('net::ERR_CONNECTION_REFUSED')))).toBe('refused')
    expect(outcomeOf(problemOf(new Error('net::ERR_CERT_AUTHORITY_INVALID')))).toBe('unreachable')
    expect(outcomeOf('could not be reached')).toBe('unreachable')
  })
})

describe('ServerTally', () => {
  it('counts by place, and says at once only a first answer or anything else', () => {
    const tally = new ServerTally()
    expect(tally.note('execution', 2, 'answered')).toBe(true)
    expect(tally.note('execution', 2, 'answered')).toBe(false)
    expect(tally.note('execution', 2, 'silent')).toBe(true)
    expect(tally.note('execution', 0, 'silent')).toBe(false)
    expect(tally.snapshot()).toEqual([{ role: 'execution', place: 2, answered: 2, cut: 0, refused: 0, silent: 1, nameNotFound: 0, unreachable: 0 }])
  })
})

describe('countedFetch', () => {
  async function counted (answer: () => Promise<Response>, signal?: AbortSignal): Promise<ServerOutcome[]> {
    const seen: ServerOutcome[] = []
    await countedFetch(answer, (outcome) => { seen.push(outcome) })('https://a.example/', signal === undefined ? undefined : { signal }).catch(() => {})
    return seen
  }

  it('counts an answer, a refusal and a failure', async () => {
    expect(await counted(async () => new Response('ok'))).toEqual(['answered'])
    expect(await counted(async () => new Response('no', { status: 503 }))).toEqual(['refused'])
    expect(await counted(async () => { throw new Error('net::ERR_NAME_NOT_RESOLVED') })).toEqual(['nameNotFound'])
  })

  it('says nothing of a request its caller cancelled', async () => {
    const left = new AbortController()
    left.abort()
    expect(await counted(async () => { throw new DOMException('gone', 'AbortError') }, left.signal)).toEqual([])
  })
})

describe('failureCode', () => {
  const code = (message: string, lead?: number, noMainnet = false): string => failureCode(new Error(message), lead, noMainnet)

  it('names each failure the light client tells apart, and calls anything else other', () => {
    expect(code('sync failed: invalid timestamp')).toBe('clock-behind')
    expect(code('out of sync: 90 seconds behind')).toBe('clock-ahead')
    expect(code('out of sync: 90 seconds behind', 0)).toBe('server-behind')
    expect(code(`out of sync: ${String(Math.floor(Date.now() / 1000))} seconds behind`, 0)).toBe('no-block')
    expect(code('could not fetch bootstrap: status: 404')).toBe('bootstrap-missing')
    expect(code('could not fetch bootstrap: error sending request')).toBe('bootstrap-unfetched')
    expect(code('syncing took longer than 300 s')).toBe('sync-timeout')
    expect(code('invalid account proof')).toBe('proof-failed')
    expect(code('whatever', undefined, true)).toBe('wrong-chain')
    expect(code('something https://user.example/key said')).toBe('other')
  })
})
