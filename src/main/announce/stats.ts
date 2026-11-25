// What the report says of announcing: how many announces, withdrawals, key makings and name publishes there were and how each ended, the verdicts of
// the check before publishing by kind, what the person answered to the yes sheet, and whether a relay is set. Counts and fixed words only: a content
// id, a key label, a name or the relay's address has no place here, in the log line each outcome writes or in the report.

import type { Reach } from '../../protocols/ipfs-node/reach.js'
import type { ReachReading } from '../diagnostics/publishing-stated.js'

/** How a call that threw ended: refused, over a bound, no provider able, no way for visitors to reach this computer, announcing switched off, or the call ended first. */
export type ThrownOutcome = 'invalid' | 'limit' | 'unavailable' | 'no-way' | 'paused' | 'stopped'
export type VerdictKind = 'ok' | 'exclude' | 'ask-agent' | 'dismissed' | 'unscanned'
/** What an announce or a name publish ended with: the verdict of the check, `declined` for a person who said Not now, or how it threw. */
export type AnnounceOutcome = VerdictKind | 'declined' | ThrownOutcome
export type WithdrawOutcome = 'withdrawn' | 'not-announced' | ThrownOutcome
export type KeyOutcome = 'made' | ThrownOutcome
/** What a put of a record a site handed in, or a site's letting go of one, ended with: how far the put got, a newer record on the network, whether the site kept the name, or how it threw. */
export type PutOutcome = 'done' | 'pending' | 'stale' | 'unkept' | 'not-kept' | ThrownOutcome
/** `idle`: listed while the node ran without having been started to publish, so nothing was announced to list. */
export type ListOutcome = 'listed' | 'idle' | ThrownOutcome
export type SheetAnswer = 'asked' | 'publish' | 'not-now' | 'remembered' | 'switched-off' | 'previewed'

export interface AnnouncingReading {
  /** Whether the person has set a relay the node can publish through, as of the report. */
  readonly relaySet: boolean
  readonly reach: ReachReading
  readonly announces: Readonly<Record<string, number>>
  readonly withdrawals: Readonly<Record<string, number>>
  readonly keys: Readonly<Record<string, number>>
  readonly names: Readonly<Record<string, number>>
  readonly lists: Readonly<Record<string, number>>
  readonly puts: Readonly<Record<string, number>>
  /** How many names sites keep put again, and how many sites keep one: counts, never a name or a site. */
  readonly kept: { readonly names: number, readonly sites: number }
  readonly verdicts: Readonly<Record<string, number>>
  readonly sheet: Readonly<Record<string, number>>
}

const zero = <K extends string>(keys: readonly K[]): Record<K, number> => Object.fromEntries(keys.map((key) => [key, 0])) as Record<K, number>

const THROWN: readonly ThrownOutcome[] = ['invalid', 'limit', 'unavailable', 'no-way', 'paused', 'stopped']
const VERDICT: readonly VerdictKind[] = ['ok', 'exclude', 'ask-agent', 'dismissed', 'unscanned']
const ANNOUNCE: readonly AnnounceOutcome[] = [...VERDICT, 'declined', ...THROWN]
const WITHDRAW: readonly WithdrawOutcome[] = ['withdrawn', 'not-announced', ...THROWN]
const KEY: readonly KeyOutcome[] = ['made', ...THROWN]
const PUT: readonly PutOutcome[] = ['done', 'pending', 'stale', 'unkept', 'not-kept', ...THROWN]
const LIST: readonly ListOutcome[] = ['listed', 'idle', ...THROWN]
const SHEET: readonly SheetAnswer[] = ['asked', 'publish', 'not-now', 'remembered', 'switched-off', 'previewed']

export class AnnounceStats {
  readonly #announces = zero(ANNOUNCE)
  readonly #withdrawals = zero(WITHDRAW)
  readonly #keys = zero(KEY)
  readonly #names = zero(ANNOUNCE)
  readonly #lists = zero(LIST)
  readonly #puts = zero(PUT)
  readonly #verdicts = zero(VERDICT)
  readonly #sheet = zero(SHEET)

  #reach: Pick<ReachReading, 'reach' | 'reason'> = { reach: 'unknown', reason: 'none' }

  constructor (private readonly log: (line: string) => void, private readonly relaySet: () => boolean, private readonly facts: () => Pick<ReachReading, 'portOpening' | 'mapping' | 'via' | 'fellBack'> = () => ({ portOpening: false, mapping: 'off', via: 'none', fellBack: 'none' }), private readonly keeps: () => { readonly names: number, readonly sites: number } = () => ({ names: 0, sites: 0 })) {}

  /** Records the reach the last reading found. */
  reached (reach: Reach): void {
    const next = { reach: reach.reach, reason: reach.reach === 'unreachable' ? reach.reason : 'none' } as const
    // Only a change is a line: a page that lists its sites every few seconds would fill the log.
    if (next.reach !== this.#reach.reach || next.reason !== this.#reach.reason) this.log(`[ipfs-announce] reach: ${next.reach}${next.reason === 'none' ? '' : ` (${next.reason})`}`)
    this.#reach = next
  }

  announced (outcome: AnnounceOutcome): void {
    this.#announces[outcome] += 1
    this.log(`[ipfs-announce] announce: ${outcome}`)
  }

  withdrew (outcome: WithdrawOutcome): void {
    this.#withdrawals[outcome] += 1
    this.log(`[ipfs-announce] withdraw: ${outcome}`)
  }

  keyed (outcome: KeyOutcome): void {
    this.#keys[outcome] += 1
    this.log(`[ipfs-announce] key: ${outcome}`)
  }

  named (outcome: AnnounceOutcome): void {
    this.#names[outcome] += 1
    this.log(`[ipfs-announce] name: ${outcome}`)
  }

  listed (outcome: ListOutcome): void {
    this.#lists[outcome] += 1
    this.log(`[ipfs-announce] list: ${outcome}`)
  }

  put (outcome: PutOutcome): void {
    this.#puts[outcome] += 1
    this.log(`[ipfs-announce] put: ${outcome}`)
  }

  verdict (kind: VerdictKind): void {
    this.#verdicts[kind] += 1
  }

  sheetAnswer (answer: SheetAnswer): void {
    this.#sheet[answer] += 1
    this.log(`[ipfs-announce] sheet: ${answer}`)
  }

  reading (): AnnouncingReading {
    return {
      relaySet: this.relaySet(),
      reach: { ...this.facts(), ...this.#reach },
      announces: { ...this.#announces },
      withdrawals: { ...this.#withdrawals },
      keys: { ...this.#keys },
      names: { ...this.#names },
      lists: { ...this.#lists },
      puts: { ...this.#puts },
      kept: this.keeps(),
      verdicts: { ...this.#verdicts },
      sheet: { ...this.#sheet }
    }
  }
}
