import { describe, expect, it } from 'vitest'
import { MAX_STEP_DETAIL } from '../../protocols/resolution/progress.js'
import { parseFromIntegration, parseToIntegration } from '../host-protocol.js'
import { isProgressLine } from '../progress-line.js'

const CALL = { type: 'call', id: 4, code: 'ETH_NET_0_1_READONLY', fn: 'chainId', args: [], depth: 1, deadlineAt: 1_000 }

describe('the line an integration says of what a call is doing', () => {
  it('is already clean when it is accepted as it is', () => {
    expect(isProgressLine('3 of 5 chunks')).toBe(true)
    expect(isProgressLine('x'.repeat(MAX_STEP_DETAIL))).toBe(true)
    for (const value of ['', 'x'.repeat(MAX_STEP_DETAIL + 1), 'a\u202eb', 'a\nb', `e${'\u0301'.repeat(4)}`, 5, undefined]) expect(isProgressLine(value), String(value)).toBe(false)
  })
})

describe('the progress message', () => {
  it('is read with and without a fraction', () => {
    expect(parseFromIntegration({ type: 'progress', id: 3, detail: '3 of 5 chunks' })).toEqual({ ok: true, message: { type: 'progress', id: 3, detail: '3 of 5 chunks' } })
    expect(parseFromIntegration({ type: 'progress', id: 3, detail: '3 of 5 chunks', fraction: 0.6 })).toEqual({ ok: true, message: { type: 'progress', id: 3, detail: '3 of 5 chunks', fraction: 0.6 } })
  })

  it('is refused for a line of two thousand characters, keeping the id', () => {
    expect(parseFromIntegration({ type: 'progress', id: 3, detail: 'x'.repeat(2_000) })).toMatchObject({ ok: false, id: 3 })
    expect(parseFromIntegration({ type: 'progress', id: 3, detail: 'x'.repeat(MAX_STEP_DETAIL + 1) })).toMatchObject({ ok: false })
  })

  it.each([NaN, Infinity, -Infinity, -1, 2, '0.5', null])('is refused for a fraction of %s', (fraction) => {
    expect(parseFromIntegration({ type: 'progress', id: 3, detail: 'x', fraction })).toMatchObject({ ok: false, id: 3 })
  })

  it('is refused without text, with text that is not clean, without the id of a call, or with a field that is not its own', () => {
    for (const data of [
      { type: 'progress', id: 3 },
      { type: 'progress', id: 3, detail: '' },
      { type: 'progress', id: 3, detail: 5 },
      { type: 'progress', id: 3, detail: 'a‮b' },
      { type: 'progress', detail: 'x' },
      { type: 'progress', id: 0, detail: 'x' },
      { type: 'progress', id: 1.5, detail: 'x' },
      { type: 'progress', id: 3, detail: 'x', serving: 3 },
      { type: 'progress', id: 3, detail: 'x', caller: 'https://site.example' }
    ]) expect(parseFromIntegration(data).ok, JSON.stringify(data)).toBe(false)
  })
})

describe('the call message', () => {
  it('has no field that says whether the browser wants the call\'s lines: the document does the same for every call', () => {
    expect(parseToIntegration(CALL)).toMatchObject({ ok: true })
    for (const progress of [true, false, 1, 'yes', null]) expect(parseToIntegration({ ...CALL, progress }), String(progress)).toMatchObject({ ok: false, id: 4 })
  })
})
