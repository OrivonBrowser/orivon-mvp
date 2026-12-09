import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MAX_REPORT_KEYS } from '../../../../integrations/host-offer-wire.js'
import { CHAIN_NAMES, CHAIN_OUTCOMES, createChainReporter, keyReportOf, pageLoad, partOfReport, reportsOf, sendChainReport } from '../chain-report.js'
import type { ChainReport } from '../chain-report.js'
import { createNodeChain } from '../chain-use.js'
import { REFUSALS } from '../node-broadcast-gate.js'
import type { BroadcastCounts } from '../node-broadcast-gate.js'
import { NODE_ADDRESS, OTHER_ADDRESS, OTHER_KEY, calls, eip1559Tx, legacyTx, toPostage, toToken } from './node-transactions.test-helpers.js'

const ZERO: BroadcastCounts = { allowed: 0, refused: Object.fromEntries(REFUSALS.map((reason) => [reason, 0])) as BroadcastCounts['refused'] }
const ask = async (chain: ReturnType<typeof createNodeChain>, fn: string, args: readonly unknown[] = []): Promise<unknown> => await chain.answer(fn, args, new AbortController().signal)

describe('the reports of the node\'s chain', () => {
  it('states each function that was asked and the gate once it decided, as flat scalars within the report door\'s keys, and leaves out what is none', () => {
    const reports = reportsOf({ blockNumber: { ok: 3, timeout: 1 }, getLogs: { ok: 2 }, other: { invalid: 1 } }, { allowed: 0, refused: { ...ZERO.refused, 'no-purchase': 3, value: 1 } })
    expect(reports).toEqual([
      { 'chain.fn': 'blockNumber', 'chain.ok': 3, 'chain.timeout': 1 },
      { 'chain.fn': 'getLogs', 'chain.ok': 2 },
      { 'chain.fn': 'other', 'chain.invalid': 1 },
      { 'gate.allowed': 0, 'gate.refused.no-purchase': 3, 'gate.refused.value': 1 }
    ])
    for (const report of reports) expect(Object.keys(report).length).toBeLessThanOrEqual(MAX_REPORT_KEYS)
    expect(reportsOf({}, ZERO)).toEqual([])
  })

  it('reads back what it wrote, and only that', () => {
    const [calls, gate] = reportsOf({ getBalance: { ok: 4, unavailable: 2 } }, { allowed: 0, refused: { ...ZERO.refused, 'other-call': 2 } })
    expect(partOfReport(calls as ChainReport)).toEqual({ kind: 'calls', fn: 'getBalance', outcomes: { ok: 4, unavailable: 2 } })
    expect(partOfReport(gate as ChainReport)).toEqual({ kind: 'gate', allowed: 0, refused: { 'other-call': 2 } })
    expect(partOfReport({ 'upload.0.phase': 'done', uploads: 1 })).toBeUndefined()
    expect(partOfReport({ 'chain.fn': '0x52908400098527886e0f7030069857d2e4169ee7', 'chain.ok': 1 })).toBeUndefined()
  })

  it('leaves out a key that names no outcome or reason, and a value that is not a whole number above none', () => {
    expect(partOfReport({ 'chain.fn': 'call', 'chain.ok': 2, 'chain.0x1234': 9, 'chain.timeout': -1, 'chain.limit': 1.5, 'chain.closed': Number.NaN, 'chain.denied': 'many' })).toEqual({ kind: 'calls', fn: 'call', outcomes: { ok: 2 } })
    expect(partOfReport({ 'gate.allowed': 1, 'gate.refused.no-purchase': 2, 'gate.refused.0xabc': 5, 'gate.refused.value': 0 })).toEqual({ kind: 'gate', allowed: 1, refused: { 'no-purchase': 2 } })
  })

  it('stamps each report of counts with the load of the page when it is given one, never the key\'s, and reads the stamp back only as a whole number', () => {
    const reports = reportsOf({ blockNumber: { ok: 1 } }, { allowed: 0, refused: { ...ZERO.refused, value: 1 } }, 1_700_000_000_123)
    expect(reports).toEqual([
      { 'chain.fn': 'blockNumber', 'chain.ok': 1, 'chain.page': 1_700_000_000_123 },
      { 'gate.allowed': 0, 'gate.refused.value': 1, 'chain.page': 1_700_000_000_123 }
    ])
    for (const report of reports) expect(Object.keys(report).length).toBeLessThanOrEqual(MAX_REPORT_KEYS)
    expect(partOfReport(reports[0] as ChainReport)).toEqual({ kind: 'calls', fn: 'blockNumber', outcomes: { ok: 1 }, page: 1_700_000_000_123 })
    expect(partOfReport(reports[1] as ChainReport)).toEqual({ kind: 'gate', allowed: 0, refused: { value: 1 }, page: 1_700_000_000_123 })
    expect(partOfReport({ 'chain.fn': 'call', 'chain.ok': 1, 'chain.page': -4 })).toMatchObject({ page: undefined })
    expect(partOfReport({ 'chain.fn': 'call', 'chain.ok': 1, 'chain.page': 'yesterday' })).toMatchObject({ page: undefined })
    expect(Number.isSafeInteger(pageLoad())).toBe(true)
  })

  it('tells where the key stands as one word, and reads back only the words it has', () => {
    expect(keyReportOf('kept')).toEqual({ 'node.key': 'kept' })
    expect(partOfReport(keyReportOf('kept'))).toEqual({ kind: 'key', state: 'kept' })
    expect(partOfReport(keyReportOf('session'))).toEqual({ kind: 'key', state: 'session' })
    expect(partOfReport({ 'node.key': 'unused' })).toBeUndefined()
    expect(partOfReport({ 'node.key': '0x52908400098527886e0f7030069857d2e4169ee7' })).toBeUndefined()
  })

  it('names every function the node may ask and every outcome the answerer counts', () => {
    expect(CHAIN_NAMES).toEqual(expect.arrayContaining(['blockNumber', 'sendRawTransaction', 'other']))
    expect(CHAIN_OUTCOMES).toEqual(['ok', 'unavailable', 'timeout', 'denied', 'limit', 'invalid', 'closed', 'oversized'])
  })
})

describe('the reporter of the node\'s chain', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  const sent: ChainReport[] = []
  const reporter = (): ReturnType<typeof createChainReporter> => {
    sent.length = 0
    return createChainReporter(async (report) => { sent.push(report); return true }, 1_000, 77)
  }

  it('tells what the node counted, and tells a count again only when it moved', async () => {
    const tell = reporter()
    const chain = createNodeChain(async () => 45_000_000)
    tell.began(chain)
    await ask(chain, 'blockNumber')
    await vi.advanceTimersByTimeAsync(1_000)
    expect(sent).toEqual([{ 'chain.fn': 'blockNumber', 'chain.ok': 1, 'chain.page': 77 }])
    await vi.advanceTimersByTimeAsync(3_000)
    expect(sent).toHaveLength(1)
    await ask(chain, 'blockNumber')
    await vi.advanceTimersByTimeAsync(1_000)
    expect(sent.at(-1)).toEqual({ 'chain.fn': 'blockNumber', 'chain.ok': 2, 'chain.page': 77 })
    tell.ended(chain)
  })

  it('keeps the counts of a run that ended with those of the run after it', async () => {
    const tell = reporter()
    const first = createNodeChain(async () => 1)
    tell.began(first)
    await ask(first, 'blockNumber')
    await ask(first, 'sendRawTransaction', ['0x02f8'])
    tell.ended(first)
    expect(sent).toEqual([{ 'chain.fn': 'blockNumber', 'chain.ok': 1, 'chain.page': 77 }, { 'chain.fn': 'sendRawTransaction', 'chain.denied': 1, 'chain.page': 77 }, { 'gate.allowed': 0, 'gate.refused.malformed': 1, 'chain.page': 77 }])
    const second = createNodeChain(async () => 2)
    tell.began(second)
    await ask(second, 'blockNumber')
    await ask(second, 'sendRawTransaction', ['0xaa'])
    await vi.advanceTimersByTimeAsync(1_000)
    expect(sent.slice(3)).toEqual([{ 'chain.fn': 'blockNumber', 'chain.ok': 2, 'chain.page': 77 }, { 'chain.fn': 'sendRawTransaction', 'chain.denied': 2, 'chain.page': 77 }, { 'gate.allowed': 0, 'gate.refused.malformed': 2, 'chain.page': 77 }])
    tell.ended(second)
  })

  it('stops looking once no run is held, and ignores a run it never held', async () => {
    const tell = reporter()
    const chain = createNodeChain(async () => 1)
    tell.began(chain)
    tell.ended(chain)
    tell.ended(createNodeChain(async () => 1))
    await ask(chain, 'blockNumber')
    await vi.advanceTimersByTimeAsync(10_000)
    expect(sent).toEqual([])
    expect(vi.getTimerCount()).toBe(0)
  })

  it('tells where the key stands at once, as the start made it, and tells it again only when it changed', async () => {
    const tell = reporter()
    tell.keyed(true)
    expect(sent).toEqual([{ 'node.key': 'kept' }])
    await vi.advanceTimersByTimeAsync(0)
    tell.keyed(true)
    expect(sent).toHaveLength(1)
    tell.keyed(false)
    expect(sent.at(-1)).toEqual({ 'node.key': 'session' })
  })

  it('sends a report the browser\'s side did not take again at the next look, and one it took no more', async () => {
    const outcomes = [false, false, true]
    const attempts: ChainReport[] = []
    const tell = createChainReporter(async (report) => { attempts.push(report); return outcomes.shift() ?? true }, 1_000, 77)
    const chain = createNodeChain(async () => 1)
    tell.began(chain)
    await ask(chain, 'blockNumber')
    await vi.advanceTimersByTimeAsync(1_000)
    expect(attempts).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(attempts).toHaveLength(2)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(attempts).toHaveLength(3)
    await vi.advanceTimersByTimeAsync(5_000)
    expect(attempts).toHaveLength(3)
    expect(new Set(attempts.map((report) => JSON.stringify(report))).size).toBe(1)
    tell.ended(chain)
  })

  it('treats a send that throws as a report not taken, and sends one report at a time, so an older count never follows a newer one', async () => {
    const attempts: ChainReport[] = []
    let finish: (taken: boolean) => void = () => {}
    let throwing = true
    const tell = createChainReporter(async (report) => {
      attempts.push(report)
      if (throwing) { throwing = false; throw new Error('the door is down') }
      return await new Promise<boolean>((resolve) => { finish = resolve })
    }, 1_000, 77)
    const chain = createNodeChain(async () => 1)
    tell.began(chain)
    await ask(chain, 'blockNumber')
    await vi.advanceTimersByTimeAsync(1_000)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(attempts).toHaveLength(2)
    await ask(chain, 'blockNumber')
    await vi.advanceTimersByTimeAsync(3_000)
    expect(attempts).toHaveLength(2)
    finish(true)
    await vi.advanceTimersByTimeAsync(0)
    expect(attempts.at(-1)).toMatchObject({ 'chain.fn': 'blockNumber', 'chain.ok': 2 })
    tell.ended(chain)
  })

  it('ends a run that ended by itself, keeping its counts and stopping the look, and a run that failed the same', async () => {
    const tell = reporter()
    const first = createNodeChain(async () => 1)
    let ended: (value: unknown) => void = () => {}
    tell.began(first, new Promise((resolve) => { ended = resolve }))
    await ask(first, 'blockNumber')
    ended(0)
    await vi.advanceTimersByTimeAsync(0)
    expect(sent).toEqual([{ 'chain.fn': 'blockNumber', 'chain.ok': 1, 'chain.page': 77 }])
    expect(vi.getTimerCount()).toBe(0)
    const second = createNodeChain(async () => 2)
    let failed: (reason: unknown) => void = () => {}
    tell.began(second, new Promise((_resolve, reject) => { failed = reject }))
    await ask(second, 'blockNumber')
    failed(new Error('trapped'))
    await vi.advanceTimersByTimeAsync(0)
    expect(sent.at(-1)).toEqual({ 'chain.fn': 'blockNumber', 'chain.ok': 2, 'chain.page': 77 })
    expect(vi.getTimerCount()).toBe(0)
    tell.ended(second)
    expect(sent).toHaveLength(2)
  })

  it('refuses every transaction a node signs, counts each by its reason, and reports them with no address and no amount', async () => {
    const tell = reporter()
    const AMOUNT = 10n ** 12n
    const chain = createNodeChain(async () => '0xhash', () => NODE_ADDRESS)
    tell.began(chain)
    const raws = [
      await legacyTx({ to: toToken, data: calls.approve(toPostage, AMOUNT), nonce: 0 }),
      await legacyTx({ data: calls.createBatch(NODE_ADDRESS, AMOUNT, 18, 16, true), nonce: 1 }),
      await legacyTx({ to: toToken, data: calls.approve(toPostage, AMOUNT), nonce: 2 }),
      await eip1559Tx({ data: calls.setPrice(1n) }),
      await legacyTx({ to: toToken, data: calls.transfer(`0x${'cd'.repeat(20)}`, 1n) }),
      await legacyTx({ to: OTHER_ADDRESS, data: calls.transfer(OTHER_ADDRESS, 1n) }),
      await legacyTx({ to: toToken, data: calls.approve(toPostage, AMOUNT), key: OTHER_KEY })
    ]
    const answers = []
    for (const raw of raws) answers.push(await ask(chain, 'sendRawTransaction', [raw]))
    expect(answers).toEqual(raws.map(() => ({ ok: false, failure: 'denied' })))
    tell.ended(chain)
    const gate = sent.map((report) => partOfReport(report)).find((part) => part?.kind === 'gate')
    expect(gate).toEqual({ kind: 'gate', allowed: 0, refused: { 'no-purchase': 3, 'other-call': 2, 'other-contract': 1, 'wrong-sender': 1 }, page: 77 })
    const text = JSON.stringify(sent)
    expect(text).not.toContain(NODE_ADDRESS.slice(2))
    expect(text).not.toContain(OTHER_ADDRESS.slice(2))
    expect(text).not.toContain(AMOUNT.toString())
  })
})

describe('what is sent to the browser\'s side', () => {
  it('posts the report to the door and says whether it was taken: a refused or lost one is not', async () => {
    const posted: { url: string, body: string }[] = []
    const answering = (status: number) => async (url: string | URL | Request, init?: RequestInit): Promise<Response> => { posted.push({ url: String(url), body: String(init?.body) }); return new Response(null, { status }) }
    expect(await sendChainReport({ 'chain.fn': 'blockNumber', 'chain.ok': 1 }, answering(204) as typeof fetch)).toBe(true)
    expect(posted[0]?.body).toBe(JSON.stringify({ report: { 'chain.fn': 'blockNumber', 'chain.ok': 1 } }))
    for (const status of [400, 403, 413, 500]) expect(await sendChainReport({ 'chain.fn': 'blockNumber', 'chain.ok': 1 }, answering(status) as typeof fetch)).toBe(false)
    expect(await sendChainReport({ 'chain.fn': 'blockNumber', 'chain.ok': 1 }, (async () => { throw new TypeError('network down') }) as unknown as typeof fetch)).toBe(false)
  })
})
