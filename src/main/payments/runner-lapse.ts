// What ends a payment parked before its signature when the site stops accepting it, so that it is not left to wait for an asking that could only end it.
import { fireAt } from './deadline-timer.js'
import type { DeadlineClock } from './deadline-timer.js'
import type { StoredPayment } from './in-progress-model.js'
import { isFinishedState } from './leg-states.js'

export interface Lapses {
  /** Arms the end of the payment at its deadline when it is parked before its signature, and cancels the one armed before. */
  readonly arm: (id: string) => void
  readonly disarm: (id: string) => void
  readonly cancelAll: () => void
}

export interface LapseHost {
  readonly find: (id: string) => StoredPayment | undefined
  readonly parked: ReadonlyMap<string, unknown>
  /** The payments a driver is stepping now: one of them is not ended from here. */
  readonly drivers: ReadonlyMap<string, unknown>
  /** Ends the payment at this leg as a wait that lapsed, and tells the site. */
  readonly lapsed: (payment: StoredPayment, at: number) => void
}

/** Only a leg that waits for a signature lapses: a lapse of a leg that sent something would leave it failed with no word that its send may arrive. */
export function createLapses (clock: DeadlineClock, host: LapseHost): Lapses {
  const armed = new Map<string, () => void>()
  const disarm = (id: string): void => {
    armed.get(id)?.()
    armed.delete(id)
  }
  const lapse = (id: string): void => {
    const payment = host.find(id)
    const at = payment?.legs.findIndex((leg) => !isFinishedState(leg.state)) ?? -1
    armed.delete(id)
    if (payment === undefined || at === -1 || !host.parked.has(id) || host.drivers.has(id)) return
    host.lapsed(payment, at)
  }
  return {
    arm (id) {
      disarm(id)
      const payment = host.find(id)
      const state = payment?.legs.find((leg) => !isFinishedState(leg.state))?.state
      if (payment?.deadlineAt === undefined || (state !== 'quoted' && state !== 'awaiting-signature')) return
      armed.set(id, fireAt(clock, payment.deadlineAt, () => { lapse(id) }))
    },
    disarm,
    cancelAll () {
      for (const cancel of armed.values()) cancel()
      armed.clear()
    }
  }
}
