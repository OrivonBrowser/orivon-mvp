// The payments pages asked for in this run: where each is, who may read it, and who is waiting to hear of a change. Plain data and
// timers over injected inputs, so it runs under plain vitest. A record is the asking origin's alone: another origin's id, an id nobody
// issued and an id the registry has dropped read the same.

import { fail } from '../../broker/errors.js'
import type { PaymentReceipt, PaymentStatus } from '../../contracts/index.js'

/** What one origin may have at once: records kept, and long polls waiting. Provisional bounds; none comes from an owner decision. */
export const MAX_RECORDS_PER_ORIGIN = 64
export const MAX_POLLS_PER_ORIGIN = 8
/** A long poll ends after this with the status it started from. The preload's budget for `pay.status` (`TIMEOUT_MS.payStatus`) is above it. */
export const PAY_STATUS_POLL_MS = 25_000

const TERMINAL: ReadonlySet<PaymentStatus> = new Set(['paid', 'denied', 'failed'])
export const isTerminal = (status: PaymentStatus): boolean => TERMINAL.has(status)

export interface PayRecord {
  readonly id: string
  readonly origin: string
  status: PaymentStatus
  receipt?: PaymentReceipt
  readonly listeners: Set<() => void>
}

export interface PayRecords {
  /** A new record in the status `asking`; `limit` when the origin holds the most it may and none of them has ended. */
  open (origin: string): PayRecord
  /** The record of `origin` with this id, or undefined for every other case. */
  read (origin: string, id: string): PayRecord | undefined
  /** Moves a record on and wakes whoever waits. A record that has ended stays as it is. */
  move (record: PayRecord, status: PaymentStatus, receipt?: PaymentReceipt): void
  /** Resolves when the record's status differs from `since`, after `ms`, or when `signal` aborts, whichever comes first; `limit` when the origin already has the most polls waiting. */
  changed (record: PayRecord, since: PaymentStatus, ms: number, signal: AbortSignal): Promise<void>
  /**
   * Resolves when the record's status differs from `since` (at once when `since` is absent) or when `signal` aborts. It waits on the record's changes alone, with no timer and no
   * part of the origin's polls, for a reader inside main that waits for as long as a payment takes.
   */
  wait (record: PayRecord, since: PaymentStatus | undefined, signal: AbortSignal): Promise<void>
}

export function createPayRecords (randomId: () => string): PayRecords {
  const byId = new Map<string, PayRecord>()
  const byOrigin = new Map<string, PayRecord[]>()
  const polls = new Map<string, number>()

  return {
    open (origin) {
      const held = byOrigin.get(origin) ?? []
      if (held.length >= MAX_RECORDS_PER_ORIGIN) {
        const ended = held.findIndex((record) => isTerminal(record.status))
        if (ended === -1) throw fail('limit', 'this site holds too many payments that have not ended')
        const [gone] = held.splice(ended, 1)
        if (gone !== undefined) byId.delete(gone.id)
      }
      const record: PayRecord = { id: randomId(), origin, status: 'asking', listeners: new Set() }
      byId.set(record.id, record)
      held.push(record)
      byOrigin.set(origin, held)
      return record
    },
    read: (origin, id) => {
      const found = byId.get(id)
      return found?.origin === origin ? found : undefined
    },
    move (record, status, receipt) {
      if (isTerminal(record.status)) return
      record.status = status
      if (receipt !== undefined) record.receipt = receipt
      for (const wake of [...record.listeners]) wake()
    },
    async changed (record, since, ms, signal) {
      if (record.status !== since || signal.aborted) return
      const waiting = polls.get(record.origin) ?? 0
      if (waiting >= MAX_POLLS_PER_ORIGIN) throw fail('limit', 'this site is waiting on too many payments at once')
      polls.set(record.origin, waiting + 1)
      await new Promise<void>((resolve) => {
        const done = (): void => {
          clearTimeout(timer)
          record.listeners.delete(done)
          signal.removeEventListener('abort', done)
          resolve()
        }
        const timer = setTimeout(done, ms)
        timer.unref()
        record.listeners.add(done)
        signal.addEventListener('abort', done, { once: true })
      }).finally(() => { polls.set(record.origin, (polls.get(record.origin) ?? 1) - 1) })
    },
    async wait (record, since, signal) {
      if (record.status !== since || signal.aborted) return
      await new Promise<void>((resolve) => {
        const done = (): void => {
          record.listeners.delete(done)
          signal.removeEventListener('abort', done)
          resolve()
        }
        record.listeners.add(done)
        signal.addEventListener('abort', done, { once: true })
      })
    }
  }
}
