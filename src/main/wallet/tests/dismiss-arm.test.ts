import { describe, expect, it } from 'vitest'
import { createDismissArm, DISMISS_ARM_MS, DISMISS_GAP_MS } from '../dismiss-arm.js'
import type { PaymentItemView } from '../wallet-popover-view.js'

const RISK = 'If it still arrives, you will have paid twice.'
const item = (id: string, over: Partial<PaymentItemView> = {}): PaymentItemView => ({ id, title: '25.00 USD to shop.eth', status: 'active', legs: [{ icon: 'sending', text: 'Send BTC' }], now: 'Now: sent', ifItStops: 'If it stops: nothing', actions: ['dismiss'], dismissRisk: RISK, ...over })

/** The same item as one whose Dismiss carries no risk. */
const plain = (id: string, over: Partial<PaymentItemView> = {}): PaymentItemView => { const { dismissRisk: _risk, ...rest } = item(id, over); return rest }

function clock (): { now: () => number, advance: (ms: number) => void } {
  let at = 1_000_000
  return { now: () => at, advance: (ms) => { at += ms } }
}

describe('the two presses of a Dismiss that carries a risk, decided in main', () => {
  it('refuses a press that no arm came before', () => {
    const arm = createDismissArm(clock().now)
    expect(arm.press(item('a'))).toBe('unarmed')
  })

  it('refuses a double-click: the second press inside the gap starts the pair over, and a press after the gap from that one is honoured', () => {
    const time = clock()
    const arm = createDismissArm(time.now)
    const a = item('a')
    expect(arm.arm(a)).toBe(true)
    time.advance(40)
    expect(arm.press(a)).toBe('early')
    time.advance(DISMISS_GAP_MS - 1)
    expect(arm.press(a)).toBe('early')
    time.advance(DISMISS_GAP_MS)
    expect(arm.press(a)).toBe('dismiss')
  })

  it('honours the second press once the gap has passed since the arm, and only once', () => {
    const time = clock()
    const arm = createDismissArm(time.now)
    const a = item('a')
    arm.arm(a)
    time.advance(DISMISS_GAP_MS)
    expect(arm.press(a)).toBe('dismiss')
    expect(arm.press(a)).toBe('unarmed')
  })

  it('refuses a press after the arm timed out, and the arm is gone', () => {
    const time = clock()
    const arm = createDismissArm(time.now)
    const a = item('a')
    arm.arm(a)
    time.advance(DISMISS_ARM_MS)
    expect(arm.press(a)).toBe('unarmed')
    time.advance(DISMISS_GAP_MS)
    expect(arm.press(a)).toBe('unarmed')
  })

  it('keeps the last press of an early pair in the window: it times out from the restart, not from the first arm', () => {
    const time = clock()
    const arm = createDismissArm(time.now)
    const a = item('a')
    arm.arm(a)
    time.advance(DISMISS_ARM_MS - 100)
    expect(arm.press(a)).toBe('dismiss')
    arm.arm(a)
    time.advance(10)
    expect(arm.press(a)).toBe('early')
    time.advance(DISMISS_ARM_MS - 100)
    expect(arm.press(a)).toBe('dismiss')
  })

  it('disarms an item that changed, and one that left the panel, so the words read were about the item as it was', () => {
    const time = clock()
    const arm = createDismissArm(time.now)
    const a = item('a')
    arm.arm(a)
    arm.arm(item('b'))
    time.advance(DISMISS_GAP_MS)
    expect(arm.press(item('a', { now: 'Now: a node shows it' }))).toBe('unarmed')
    arm.sync([a])
    expect(arm.press(item('b'))).toBe('unarmed')
    expect(arm.press(a)).toBe('unarmed')
  })

  it('does not carry an arm across a state in which the item offers no Dismiss', () => {
    const time = clock()
    const arm = createDismissArm(time.now)
    arm.arm(item('a'))
    arm.sync([plain('a', { actions: [] })])
    arm.sync([item('a')])
    time.advance(DISMISS_GAP_MS)
    expect(arm.press(item('a'))).toBe('unarmed')
  })

  it('keeps the arms of two items apart', () => {
    const time = clock()
    const arm = createDismissArm(time.now)
    arm.arm(item('a'))
    time.advance(DISMISS_GAP_MS)
    arm.arm(item('b'))
    expect(arm.press(item('a'))).toBe('dismiss')
    expect(arm.press(item('b'))).toBe('early')
  })

  it('dismisses at once an item that carries no risk, and arms nothing for it', () => {
    const arm = createDismissArm(clock().now)
    const risk = plain('a')
    expect(arm.arm(risk)).toBe(false)
    expect(arm.press(risk)).toBe('dismiss')
  })

  it('marks the armed items of the view, and returns the view itself when none is armed', () => {
    const time = clock()
    const arm = createDismissArm(time.now)
    const view = { items: [item('a'), item('b')], active: 2 }
    expect(arm.mark(view)).toBe(view)
    arm.arm(item('b'))
    expect(arm.mark(view).items.map((each) => each.dismissArmed)).toEqual([undefined, true])
    expect(arm.nextExpiry()).toBe(time.now() + DISMISS_ARM_MS)
    time.advance(DISMISS_ARM_MS)
    expect(arm.mark(view)).toBe(view)
    expect(arm.nextExpiry()).toBeUndefined()
  })
})
