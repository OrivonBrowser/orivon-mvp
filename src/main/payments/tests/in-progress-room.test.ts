import { describe, expect, it } from 'vitest'
import { fileText, MAX_PAYMENTS, readFile } from '../in-progress-model.js'
import type { StoredPayment } from '../in-progress-model.js'
import { heldOf, paymentOf, storedLeg } from './payments-fixture.js'

const KNOWN = new Set(['fake'])
const idOf = (n: number): string => n.toString(16).padStart(16, '0')
const active = (n: number): StoredPayment => paymentOf({ id: idOf(n), legs: [storedLeg({ state: 'broadcast', held: heldOf({ phase: 'broadcast' }) })] })
const refundDue = (n: number): StoredPayment => paymentOf({ id: idOf(n), legs: [storedLeg({ state: 'refund-pending', held: heldOf({ phase: 'refund-pending', refundAfterBlock: 870_123 }) })] })
/** A payment that ended at its first leg, with a leg after it that was never started: it has no work left. */
const failedBeforeAnother = (n: number): StoredPayment => paymentOf({ id: idOf(n), legs: [storedLeg({ state: 'failed', stop: 'rejected' }), storedLeg({ state: 'quoted' })] })

const readIds = (payments: readonly StoredPayment[]): string[] => readFile(fileText(payments), KNOWN).payments.map((payment) => payment.id)
const keptIds = (payments: readonly StoredPayment[]): string[] => readFile(fileText(payments), KNOWN).layout.kept.map((each) => each.name ?? '')

describe('the payments that give way when the file holds more than the room', () => {
  it('give way as ended when a leg failed, however many legs after it were never started', () => {
    const payments = [active(0), ...Array.from({ length: MAX_PAYMENTS - 1 }, (_, n) => active(n + 1)), failedBeforeAnother(99)]
    expect(keptIds(payments)).toEqual([idOf(99)])
    expect(readIds(payments)).toHaveLength(MAX_PAYMENTS)
    expect(readIds(payments)).toContain(idOf(0))
  })

  it('leave a payment with a refund due for last: a payment with other work gives way before it, whatever their order', () => {
    const payments = [refundDue(0), refundDue(1), ...Array.from({ length: MAX_PAYMENTS }, (_, n) => active(n + 2))]
    expect(readIds(payments).slice(0, 2)).toEqual([idOf(0), idOf(1)])
    expect(keptIds(payments)).toEqual([idOf(2), idOf(3)])
  })

  it('give way in the order ended, then the rest, then a refund due, the oldest of each first', () => {
    const payments = [refundDue(0), active(1), failedBeforeAnother(2), ...Array.from({ length: MAX_PAYMENTS - 3 }, (_, n) => active(n + 3)), active(50), active(51)]
    expect(payments).toHaveLength(MAX_PAYMENTS + 2)
    // The ended payment gives way first and then the oldest of the rest; the file lists what it keeps in its own order.
    expect(keptIds(payments)).toEqual([idOf(1), idOf(2)])
    expect(readIds(payments)).toContain(idOf(0))
  })
})
