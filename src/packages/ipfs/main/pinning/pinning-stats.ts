// What the report says of the pinning service: whether one is set, and how many requests to keep a folder there, to release it and to read its state ended
// each way. Counts and fixed words only: a content id, a request id, the service's address and the token have no place here, in the log line each outcome
// writes or in the report. Setting the connection up is the page's own act, through the integration, and the browser counts nothing of it.

import type { KeepOutcome, PinState, ReleaseOutcome } from '../../../../main/announce/pin-port.js'
import type { FailureKind } from '../../pinning/pin-wire.js'

export interface PinningReading {
  /** Whether the person has a service set, as of the report. */
  readonly serviceSet: boolean
  readonly keeps: Readonly<Record<string, number>>
  readonly releases: Readonly<Record<string, number>>
  readonly checks: Readonly<Record<string, number>>
}

const KINDS: readonly FailureKind[] = ['token', 'funds', 'refused', 'rate', 'server', 'network', 'timeout', 'shape', 'redirect', 'local-address']
const KEEP: readonly KeepOutcome[] = ['asked', 'already-held', 'different-content', 'no-service', ...KINDS]
const RELEASE: readonly ReleaseOutcome[] = ['released', 'nothing-held', 'no-service', 'kept-for-another', 'unchecked', ...KINDS]
const STATES: readonly PinState[] = ['none', 'queued', 'pinning', 'pinned', 'failed', 'unknown']

const zero = <K extends string>(keys: readonly K[]): Record<K, number> => Object.fromEntries(keys.map((key) => [key, 0])) as Record<K, number>

export class PinningStats {
  readonly #keeps = zero(KEEP)
  readonly #releases = zero(RELEASE)
  readonly #checks = zero(STATES)

  constructor (private readonly log: (line: string) => void, private readonly serviceSet: () => boolean) {}

  kept (outcome: KeepOutcome): void {
    this.#keeps[outcome] += 1
    this.log(`[ipfs-pinning] keep: ${outcome}`)
  }

  released (outcome: ReleaseOutcome): void {
    this.#releases[outcome] += 1
    this.log(`[ipfs-pinning] release: ${outcome}`)
  }

  /** `count` folders were left at the service because another site still keeps or announces them: a number, never which. */
  keptForAnother (count: number): void {
    this.#releases['kept-for-another'] += count
    this.log('[ipfs-pinning] release: kept-for-another')
  }

  /** One folder read as `state`; not logged, since a page may ask for the list often. */
  checked (state: PinState): void {
    this.#checks[state] += 1
  }

  reading (): PinningReading {
    return { serviceSet: this.serviceSet(), keeps: { ...this.#keeps }, releases: { ...this.#releases }, checks: { ...this.#checks } }
  }
}
