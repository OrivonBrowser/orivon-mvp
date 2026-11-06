import { describe, expect, it } from 'vitest'
import { parseFromIntegration, parseToIntegration } from '../host-protocol.js'
import { MAX_PROGRESS_LINE, isProgressLine, progressFractionOf, progressLineOf } from '../progress-line.js'

const CALL = { type: 'call', id: 4, code: 'ETH_NET_0_1_READONLY', fn: 'chainId', args: [], depth: 1, deadlineAt: 1_000 }

describe('the line an integration says of what a call is doing', () => {
  it('is plain text cut to a hundred characters with an ellipsis, control and direction characters removed, whitespace collapsed', () => {
    expect(progressLineOf('  3 of 5\tchunks \n')).toBe('3 of 5 chunks')
    expect(progressLineOf('a‮b\u0000c')).toBe('abc')
    const cut = progressLineOf('x'.repeat(2_000))
    expect(cut).toHaveLength(MAX_PROGRESS_LINE)
    expect(cut?.endsWith('…')).toBe(true)
  })

  it('never ends in half a surrogate pair when the cut falls inside one', () => {
    const cut = progressLineOf(`${'x'.repeat(98)}\u{1F600}\u{1F600}`)
    expect(cut).toBeDefined()
    expect(/[\ud800-\udbff]…$/.test(cut ?? '')).toBe(false)
  })

  it('is nothing for what is not text or is empty once cleaned', () => {
    for (const value of [undefined, null, 7, {}, [], '', '   ', '‮\u0000']) expect(progressLineOf(value), String(value)).toBeUndefined()
  })

  it('is a fraction only when it is a finite number from 0 to 1', () => {
    expect([0, 0.5, 1].map(progressFractionOf)).toEqual([0, 0.5, 1])
    for (const value of [NaN, Infinity, -Infinity, -0.1, 1.1, '0.5', null, undefined]) expect(progressFractionOf(value), String(value)).toBeUndefined()
  })

  it('is already clean when it is accepted as it is', () => {
    expect(isProgressLine('3 of 5 chunks')).toBe(true)
    expect(isProgressLine('x'.repeat(MAX_PROGRESS_LINE))).toBe(true)
    for (const value of ['', 'x'.repeat(MAX_PROGRESS_LINE + 1), 'a‮b', 'a\nb', 5, undefined]) expect(isProgressLine(value), String(value)).toBe(false)
  })
})

describe('the progress message', () => {
  it('is read with and without a fraction', () => {
    expect(parseFromIntegration({ type: 'progress', id: 3, detail: '3 of 5 chunks' })).toEqual({ ok: true, message: { type: 'progress', id: 3, detail: '3 of 5 chunks' } })
    expect(parseFromIntegration({ type: 'progress', id: 3, detail: '3 of 5 chunks', fraction: 0.6 })).toEqual({ ok: true, message: { type: 'progress', id: 3, detail: '3 of 5 chunks', fraction: 0.6 } })
  })

  it('is refused for a line of two thousand characters, keeping the id', () => {
    expect(parseFromIntegration({ type: 'progress', id: 3, detail: 'x'.repeat(2_000) })).toMatchObject({ ok: false, id: 3 })
    expect(parseFromIntegration({ type: 'progress', id: 3, detail: 'x'.repeat(MAX_PROGRESS_LINE + 1) })).toMatchObject({ ok: false })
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

describe('the call message that asks for the lines', () => {
  it('carries progress: true when the browser wants the call\'s lines, and nothing when it does not', () => {
    expect(parseToIntegration(CALL)).toMatchObject({ ok: true })
    expect(parseToIntegration({ ...CALL, progress: true })).toMatchObject({ ok: true, message: { progress: true } })
    expect((parseToIntegration(CALL) as { message: object }).message).not.toHaveProperty('progress')
  })

  it('refuses any other value of that field', () => {
    for (const progress of [false, 1, 'yes', null]) expect(parseToIntegration({ ...CALL, progress }), String(progress)).toMatchObject({ ok: false, id: 4 })
  })
})
