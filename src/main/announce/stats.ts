// What the report says of announcing: how many announces, withdrawals, key makings and name publishes there were and how each ended, the verdicts of
// the check before publishing by kind, what the person answered to the yes sheet, and whether a relay is set. Counts and fixed words only: a content
// id, a key label, a name or the relay's address has no place here, in the log line each outcome writes or in the report.

/** How a call that threw ended: refused, over a bound, no provider able, no relay set, announcing switched off, or the call ended first. */
export type ThrownOutcome = 'invalid' | 'limit' | 'unavailable' | 'no-relay' | 'paused' | 'stopped'
export type VerdictKind = 'ok' | 'exclude' | 'ask-agent' | 'dismissed' | 'unscanned'
/** What an announce or a name publish ended with: the verdict of the check, `declined` for a person who said Not now, or how it threw. */
export type AnnounceOutcome = VerdictKind | 'declined' | ThrownOutcome
export type WithdrawOutcome = 'withdrawn' | 'not-announced' | ThrownOutcome
export type KeyOutcome = 'made' | ThrownOutcome
export type ListOutcome = 'listed' | ThrownOutcome
export type SheetAnswer = 'asked' | 'publish' | 'not-now' | 'remembered' | 'given-by-scan' | 'switched-off' | 'previewed'

export interface AnnouncingReading {
  /** Whether the person has set a relay the node can publish through, as of the report. */
  readonly relaySet: boolean
  readonly announces: Readonly<Record<string, number>>
  readonly withdrawals: Readonly<Record<string, number>>
  readonly keys: Readonly<Record<string, number>>
  readonly names: Readonly<Record<string, number>>
  readonly lists: Readonly<Record<string, number>>
  readonly verdicts: Readonly<Record<string, number>>
  readonly sheet: Readonly<Record<string, number>>
}

const zero = <K extends string>(keys: readonly K[]): Record<K, number> => Object.fromEntries(keys.map((key) => [key, 0])) as Record<K, number>

const THROWN: readonly ThrownOutcome[] = ['invalid', 'limit', 'unavailable', 'no-relay', 'paused', 'stopped']
const VERDICT: readonly VerdictKind[] = ['ok', 'exclude', 'ask-agent', 'dismissed', 'unscanned']
const ANNOUNCE: readonly AnnounceOutcome[] = [...VERDICT, 'declined', ...THROWN]
const WITHDRAW: readonly WithdrawOutcome[] = ['withdrawn', 'not-announced', ...THROWN]
const KEY: readonly KeyOutcome[] = ['made', ...THROWN]
const LIST: readonly ListOutcome[] = ['listed', ...THROWN]
const SHEET: readonly SheetAnswer[] = ['asked', 'publish', 'not-now', 'remembered', 'given-by-scan', 'switched-off', 'previewed']

export class AnnounceStats {
  readonly #announces = zero(ANNOUNCE)
  readonly #withdrawals = zero(WITHDRAW)
  readonly #keys = zero(KEY)
  readonly #names = zero(ANNOUNCE)
  readonly #lists = zero(LIST)
  readonly #verdicts = zero(VERDICT)
  readonly #sheet = zero(SHEET)

  constructor (private readonly log: (line: string) => void, private readonly relaySet: () => boolean) {}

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
      announces: { ...this.#announces },
      withdrawals: { ...this.#withdrawals },
      keys: { ...this.#keys },
      names: { ...this.#names },
      lists: { ...this.#lists },
      verdicts: { ...this.#verdicts },
      sheet: { ...this.#sheet }
    }
  }
}
