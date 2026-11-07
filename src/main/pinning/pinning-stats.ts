// What the report says of the pinning service: whether one is set, and how many requests to keep a folder there, to release it, to read its state and to
// set the connection up ended each way. Counts and fixed words only: a content id, a request id, the service's address and the token have no place here,
// in the log line each outcome writes or in the report.

import type { FailureKind } from './pin-wire.js'

export type KeepOutcome = 'asked' | 'already-held' | 'different-content' | 'no-service' | FailureKind
export type ReleaseOutcome = 'released' | 'nothing-held' | 'no-service' | FailureKind
export type PinState = 'none' | 'queued' | 'pinning' | 'pinned' | 'failed' | 'unknown'
export type SetupOutcome = 'kept' | 'forgotten' | 'bad-address' | 'bad-token' | 'bad-gateway' | 'not-kept' | FailureKind

export interface PinningReading {
  /** Whether the person has a service set, as of the report. */
  readonly serviceSet: boolean
  readonly keeps: Readonly<Record<string, number>>
  readonly releases: Readonly<Record<string, number>>
  readonly checks: Readonly<Record<string, number>>
  readonly setups: Readonly<Record<string, number>>
}

const KINDS: readonly FailureKind[] = ['token', 'funds', 'refused', 'rate', 'server', 'network', 'timeout', 'shape', 'redirect']
const KEEP: readonly KeepOutcome[] = ['asked', 'already-held', 'different-content', 'no-service', ...KINDS]
const RELEASE: readonly ReleaseOutcome[] = ['released', 'nothing-held', 'no-service', ...KINDS]
const STATES: readonly PinState[] = ['none', 'queued', 'pinning', 'pinned', 'failed', 'unknown']
const SETUP: readonly SetupOutcome[] = ['kept', 'forgotten', 'bad-address', 'bad-token', 'bad-gateway', 'not-kept', ...KINDS]

const zero = <K extends string>(keys: readonly K[]): Record<K, number> => Object.fromEntries(keys.map((key) => [key, 0])) as Record<K, number>

export class PinningStats {
  readonly #keeps = zero(KEEP)
  readonly #releases = zero(RELEASE)
  readonly #checks = zero(STATES)
  readonly #setups = zero(SETUP)

  constructor (private readonly log: (line: string) => void, private readonly serviceSet: () => boolean) {}

  kept (outcome: KeepOutcome): void {
    this.#keeps[outcome] += 1
    this.log(`[ipfs-pinning] keep: ${outcome}`)
  }

  released (outcome: ReleaseOutcome): void {
    this.#releases[outcome] += 1
    this.log(`[ipfs-pinning] release: ${outcome}`)
  }

  /** One folder read as `state`; not logged, since a page may ask for the list often. */
  checked (state: PinState): void {
    this.#checks[state] += 1
  }

  setUp (outcome: SetupOutcome): void {
    this.#setups[outcome] += 1
    this.log(`[ipfs-pinning] setup: ${outcome}`)
  }

  reading (): PinningReading {
    return { serviceSet: this.serviceSet(), keeps: { ...this.#keeps }, releases: { ...this.#releases }, checks: { ...this.#checks }, setups: { ...this.#setups } }
  }
}
