// A step of an executor knows the payment it is for, so that a line it writes names the payment by its id.
import { describe, expect, it } from 'vitest'
import type { LegExecutor, LegState } from '../executor.js'
import { currentPayment, forPayment, paymentLine } from '../payment-scope.js'

const STATE = { phase: 'signed' } as unknown as LegState

describe('the payment a step of an executor is for', () => {
  /** An executor that notes the payment each of its calls ran for. */
  function noting (seen: Array<[string, string | undefined]>, full = true): LegExecutor {
    const note = (name: string) => (): void => { seen.push([name, currentPayment()]) }
    return {
      id: 'noting',
      start: async () => { note('start')(); return STATE },
      advance: async (state) => { note('advance')(); return state },
      adopt: note('adopt'),
      ...(full ? { release: note('release'), watch: async (state: LegState) => { note('watch')(); return state }, abandon: async () => { note('abandon')(); return undefined }, refund: async (state: LegState) => { note('refund')(); return state } } : {})
    }
  }

  it('is the payment of every call, after an await as before it, and none outside a call', async () => {
    const seen: Array<[string, string | undefined]> = []
    const executor = forPayment(noting(seen), 'a1b2c3d4e5f60718')
    await executor.start({} as never, new AbortController().signal)
    await executor.advance(STATE, new AbortController().signal)
    executor.adopt(STATE)
    executor.release?.(STATE)
    await executor.watch?.(STATE, new AbortController().signal)
    await executor.abandon?.(STATE, new AbortController().signal)
    await executor.refund?.(STATE, { origin: 'https://x.example' }, new AbortController().signal)
    expect(seen).toEqual(['start', 'advance', 'adopt', 'release', 'watch', 'abandon', 'refund'].map((name) => [name, 'a1b2c3d4e5f60718']))
    expect(currentPayment()).toBeUndefined()
  })

  it('keeps an executor without the optional calls without them, and its id', () => {
    const executor = forPayment(noting([], false), 'a1b2c3d4e5f60718')
    expect(executor.id).toBe('noting')
    expect(executor.release).toBeUndefined()
    expect(executor.watch).toBeUndefined()
    expect(executor.abandon).toBeUndefined()
    expect(executor.refund).toBeUndefined()
  })

  it('keeps two payments of one executor apart', async () => {
    const seen: Array<[string, string | undefined]> = []
    const base = noting(seen)
    await Promise.all([forPayment(base, 'aaaa').advance(STATE, new AbortController().signal), forPayment(base, 'bbbb').advance(STATE, new AbortController().signal)])
    expect(seen.map(([, id]) => id).sort()).toEqual(['aaaa', 'bbbb'])
  })

  it('writes the id into a line of the report when there is one', () => {
    expect(paymentLine('a1b2c3d4e5f60718', 'send #1 no longer holds back')).toBe('[payments] payment a1b2c3d4e5f60718: send #1 no longer holds back')
    expect(paymentLine(undefined, 'send #1 no longer holds back')).toBe('[payments] send #1 no longer holds back')
  })
})
