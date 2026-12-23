import { describe, expect, it } from 'vitest'
import { NO_PAYMENTS, paymentsFeed, privatePaymentsFeed, providePaymentsFeed } from '../payments-feed.js'
import type { PaymentsFeed } from '../payments-feed.js'
import type { PaymentsView } from '../wallet-popover-view.js'

const VIEW: PaymentsView = { items: [], active: 2 }

describe('the door to the payments in progress', () => {
  it('shows none, answers no one and holds no stuck payment until the payments exist', () => {
    expect(paymentsFeed.view()).toBe(NO_PAYMENTS)
    expect(paymentsFeed.askAgain('x')).toBe(false)
    expect(paymentsFeed.dismiss('x')).toBe(false)
    expect(paymentsFeed.setAside('payments-file')).toBe(false)
    expect(paymentsFeed.stuckOf('direct')).toBeUndefined()
  })

  it('tells a listener added before the payments existed about the first change, then every later one, until it is removed', () => {
    let heard = 0
    const stop = paymentsFeed.onChange(() => { heard += 1 })
    const changes = new Set<() => void>()
    const asked: string[] = []
    const feed: PaymentsFeed = { view: () => VIEW, askAgain: () => true, dismiss: () => true, letGo: () => true, setAside: (id) => { asked.push(id); return true }, stuckOf: () => ({ reason: 'a payment is stuck: x', since: 1 }) }
    providePaymentsFeed(feed, (listener) => { changes.add(listener); return () => { changes.delete(listener) } })
    expect(heard).toBe(1)
    expect(paymentsFeed.view()).toBe(VIEW)
    expect(paymentsFeed.askAgain('x')).toBe(true)
    expect(paymentsFeed.setAside('payments-file')).toBe(true)
    expect(asked).toEqual(['payments-file'])
    expect(paymentsFeed.stuckOf('direct')).toEqual({ reason: 'a payment is stuck: x', since: 1 })
    for (const change of changes) change()
    expect(heard).toBe(2)
    stop()
    for (const change of changes) change()
    expect(heard).toBe(2)
  })

  it('shows a private window no way to set a file aside, and does none for it', () => {
    const FILE: PaymentsView = { items: [{ id: 'payments-file', title: 'Saved payments', status: 'stopped', legs: [], now: 'x', ifItStops: 'y', actions: ['set-aside'] }, { id: 'p1', title: 'A payment', status: 'waiting', legs: [], now: 'x', ifItStops: 'y', actions: ['ask-again', 'set-aside'] }], active: 1 }
    const asked: string[] = []
    const feed: PaymentsFeed = { view: () => FILE, askAgain: () => true, dismiss: () => true, letGo: () => true, setAside: (id) => { asked.push(id); return true }, stuckOf: () => undefined }
    providePaymentsFeed(feed, () => () => {})
    const inPrivate = privatePaymentsFeed(paymentsFeed)
    expect(inPrivate.view().items.map((item) => item.actions)).toEqual([[], ['ask-again']])
    expect(inPrivate.view().active).toBe(1)
    expect(inPrivate.setAside('payments-file')).toBe(false)
    expect(asked).toEqual([])
    expect(paymentsFeed.view().items[0]?.actions).toEqual(['set-aside'])
  })

  it('does not let a listener that throws keep the others from hearing', () => {
    let heard = 0
    const quiet = paymentsFeed.onChange(() => { throw new Error('broken') })
    const loud = paymentsFeed.onChange(() => { heard += 1 })
    providePaymentsFeed({ view: () => VIEW, askAgain: () => false, dismiss: () => false, letGo: () => false, setAside: () => false, stuckOf: () => undefined }, () => () => {})
    expect(heard).toBe(1)
    quiet()
    loud()
  })
})
