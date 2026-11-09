import { afterEach, describe, expect, it, vi } from 'vitest'
import { paymentsFeed, providePaymentsFeed } from '../../wallet/payments-feed.js'
import type { PaymentsView } from '../../wallet/wallet-popover-view.js'
import { SHELL_STATE_PARTS } from '../shell-state-parts.js'
import { paymentsStatePart } from '../state/payments.js'
import type { WindowContext } from '../window-context.js'

const ctx = (isPrivate = false): WindowContext => ({ services: { isPrivate } }) as unknown as WindowContext

function provide (view: () => PaymentsView): { change: () => void } {
  const listeners = new Set<() => void>()
  providePaymentsFeed({ view, askAgain: () => false, dismiss: () => false, letGo: () => false, setAside: () => false, stuckOf: () => undefined }, (listener) => { listeners.add(listener); return () => { listeners.delete(listener) } })
  return { change: () => { for (const listener of [...listeners]) listener() } }
}

afterEach(() => { provide(() => ({ items: [], active: 0 })) })

describe('the payments state part', () => {
  it('is one of the window state parts', () => {
    expect(SHELL_STATE_PARTS.map((part) => part.name)).toContain('payments')
  })

  it('says how many payments are running or waiting, from memory, and none in a private window', () => {
    provide(() => ({ items: [], active: 2 }))
    expect(paymentsStatePart.read(ctx(), {} as never)).toEqual({ paymentsInProgress: 2 })
    expect(paymentsStatePart.read(ctx(true), {} as never)).toEqual({ paymentsInProgress: 0 })
  })

  it('pushes when the count changes and not for a change that leaves it, and stops with the window', () => {
    let active = 0
    const { change } = provide(() => ({ items: [], active }))
    const push = vi.fn()
    const stop = paymentsStatePart.watch?.(ctx(), push)
    change()
    expect(push).not.toHaveBeenCalled()
    active = 1
    change()
    expect(push).toHaveBeenCalledTimes(1)
    stop?.()
    active = 2
    change()
    expect(push).toHaveBeenCalledTimes(1)
    expect(paymentsFeed.view().active).toBe(2)
  })
})
