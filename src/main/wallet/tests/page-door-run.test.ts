import { describe, expect, it, vi } from 'vitest'
import { MAX_STEPS, runDoor } from '../page-door-run.js'
import type { DoorStepEnv } from '../page-door-run.js'
import { toolsOf, unwire, wire } from './page-door-support.js'
import type { PageFn } from './page-door-support.js'

const FIRST = { kind: 'request', method: 'sign', args: [] }

function env (page: PageFn, more: Partial<DoorStepEnv> = {}) {
  const calls: any[] = []
  const sent = vi.fn()
  const made: DoorStepEnv = {
    page: async (event, state) => { const read = unwire(event); calls.push(read); return await page(read, state === null ? null : unwire(state)) },
    tools: toolsOf(),
    codes: ['COIN_0_1', 'NET_0_1'] as never,
    unnamed: vi.fn(),
    gone: () => false,
    ask: vi.fn(async () => {}),
    held: () => [],
    revoke: () => true,
    keys: vi.fn(async () => []),
    pay: vi.fn(async () => null),
    nonces: { sent },
    ...more
  }
  return { made, calls, sent }
}
const call = (code: string, fn: string, args: unknown[]) => ({ do: 'call', state: wire(null), target: JSON.stringify({ code, fn, args: wire(args as never) }) })
const done = { do: 'answer', value: wire('ok') }

describe('a look at what a page is owed', () => {
  const LOOK = { kind: 'watch', told: null }
  const looks = (_code: string, fn: string): boolean => fn === 'getAddresses'
  const ends = { do: 'events', value: wire([]), state: wire({}) }

  it('reads, and may not ask, pay, take back or sign: the page asked for nothing', async () => {
    const reading = env((event) => event.kind === 'watch' ? call('COIN_0_1', 'getAddresses', []) : ends)
    expect(await runDoor(reading.made, LOOK, looks)).toMatchObject({ do: 'events' })
    expect(reading.made.tools.call).toHaveBeenCalledTimes(1)
    const rows = JSON.stringify([{ code: 'COIN_0_1', group: 'sign' }])
    for (const step of [{ do: 'ask', state: wire(null), rows }, { do: 'pay', state: wire(null), value: wire({}) }, { do: 'revoke', state: wire(null), rows }, call('COIN_0_1', 'signMessage', ['x'])]) {
      const revoke = vi.fn(() => true)
      const { made } = env((event) => event.kind === 'watch' ? step : ends, { revoke })
      expect(await runDoor(made, LOOK, looks), step.do).toMatchObject({ do: 'broke' })
      for (const did of [made.ask, made.pay, revoke, made.tools.call]) expect(did, step.do).not.toHaveBeenCalled()
    }
  })
})

describe('the steps of one request', () => {
  it('stops a Crypto that never answers', async () => {
    const { made, calls } = env(() => ({ do: 'revoke', state: wire(null), rows: JSON.stringify([{ code: 'COIN_0_1', group: 'sign' }]) }))
    expect(await runDoor(made, FIRST)).toEqual({ do: 'broke', reason: 'took more steps than one request has' })
    expect(calls).toHaveLength(MAX_STEPS)
  })

  const rows = (...codes: string[]): string => JSON.stringify(codes.map((code) => ({ code, group: 'x' })))

  it.each([
    ['call', call('OTHER_0_1', 'read', []), { kind: 'failed', code: 'denied' }],
    ['question', { do: 'ask', state: wire(null), rows: rows('OTHER_0_1') }, { kind: 'failed', code: 'denied' }],
    ['question that also names a row it may', { do: 'ask', state: wire(null), rows: rows('COIN_0_1', 'OTHER_0_1') }, { kind: 'failed', code: 'denied' }],
    ['revoke', { do: 'revoke', state: wire(null), rows: rows('OTHER_0_1') }, { kind: 'done', value: false }]
  ])('does no %s of a code neither the coin nor the door names, says so to the Crypto and holds nothing against it', async (_what, step, told) => {
    const revoke = vi.fn(() => true)
    const { made, calls } = env((event) => event.kind === 'request' ? step : done, { revoke })
    expect(await runDoor(made, FIRST)).toMatchObject({ do: 'answer' })
    expect(calls[1]).toEqual(told)
    expect(made.unnamed).toHaveBeenCalledExactlyOnceWith('OTHER_0_1')
    expect(made.tools.call).not.toHaveBeenCalled()
    expect(made.ask).not.toHaveBeenCalled()
    expect(revoke).not.toHaveBeenCalled()
  })

  it('takes back each row it may, whatever else the revoke names', async () => {
    const revoke = vi.fn(() => true)
    const { made, calls } = env((event) => event.kind === 'request' ? { do: 'revoke', state: wire(null), rows: rows('COIN_0_1', 'OTHER_0_1', 'NET_0_1') } : done, { revoke })
    await runDoor(made, FIRST)
    expect(revoke).toHaveBeenCalledExactlyOnceWith([['COIN_0_1', 'x'], ['NET_0_1', 'x']])
    expect(calls[1]).toEqual({ kind: 'done', value: true })
  })

  it.each([
    ['a call with no function', { do: 'call', state: wire(null), target: JSON.stringify({ code: 'COIN_0_1' }) }],
    ['a question with no rows', { do: 'ask', state: wire(null), rows: '[]' }],
    ['a revoke of a row with no group', { do: 'revoke', state: wire(null), rows: JSON.stringify([{ code: 'COIN_0_1' }]) }]
  ])('ends as the Crypto\'s fault at %s', async (_what, step) => {
    expect(await runDoor(env(() => step).made, FIRST)).toMatchObject({ do: 'broke' })
  })

  it('tells the Crypto the browser\'s code of a failed call, and of its words only the closed ones', async () => {
    const tools = toolsOf({ call: async () => { throw Object.assign(new Error('/home/person/secret'), { name: 'OrivonError', code: 'denied' }) } })
    const { made, calls } = env((event) => event.kind === 'request' ? call('COIN_0_1', 'signTransaction', [{}]) : done, { tools })
    await runDoor(made, FIRST)
    expect(calls[1]).toMatchObject({ kind: 'failed' })
    expect(JSON.stringify(calls[1])).not.toContain('secret')
  })

  it('asks for keys, pays, and takes the value of each back to the Crypto', async () => {
    const steps = [{ do: 'keys', state: wire(null), keys: [{ scheme: 's', path: 'site:payment' }] }, { do: 'pay', state: wire(null), value: wire({ unit: 1 }) }, done]
    const { made, calls } = env(() => steps.shift() as never, { pay: vi.fn(async () => ({ receipt: 'r' })) })
    expect(await runDoor(made, FIRST)).toMatchObject({ do: 'answer', value: 'ok' })
    expect(calls.slice(1)).toEqual([{ kind: 'done', value: [] }, { kind: 'done', value: { receipt: 'r' } }])
  })
})

describe('a page that left', () => {
  it('gets no further step, neither before the Crypto is asked nor after it answered', async () => {
    let gone = false
    const { made, calls } = env(() => { gone = true; return call('COIN_0_1', 'signTransaction', [{}]) }, { gone: () => gone })
    expect(await runDoor(made, FIRST)).toEqual({ do: 'gone' })
    expect(made.tools.call).not.toHaveBeenCalled()
    expect(calls).toHaveLength(1)
    expect(await runDoor(made, FIRST)).toEqual({ do: 'gone' })
    expect(calls).toHaveLength(1)
  })

  it('tells the nonce ledger a transaction it signed and never sent was not sent, and sends nothing', async () => {
    const raw = new Uint8Array([1, 2, 3])
    let gone = false
    const tools = toolsOf({ call: vi.fn(async () => { return raw }) })
    let steps = 0
    const { made, sent } = env(() => {
      steps += 1
      if (steps === 1) return call('COIN_0_1', 'signTransaction', [{ from: '0xme' }])
      gone = true
      return call('NET_0_1', 'sendRawTransaction', [raw])
    }, { tools, gone: () => gone })
    expect(await runDoor(made, FIRST)).toEqual({ do: 'gone' })
    expect(tools.call).toHaveBeenCalledTimes(1)
    expect(sent).toHaveBeenCalledWith('0xme', raw, 'not-sent')
  })

  it('tells the ledger a transaction that was sent was sent', async () => {
    const raw = new Uint8Array([1, 2, 3])
    const tools = toolsOf({ call: vi.fn(async (_code: string, fn: string) => fn === 'signTransaction' ? raw : '0xhash') })
    const steps = [call('COIN_0_1', 'signTransaction', [{ from: '0xme' }]), call('NET_0_1', 'sendRawTransaction', [raw]), done]
    const { made, sent } = env(() => steps.shift() as never, { tools })
    await runDoor(made, FIRST)
    expect(sent.mock.calls).toEqual([['0xme', raw, 'sent']])
  })
})
