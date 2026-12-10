// What the report says of the pinning service: whether one is set, and how many requests to let go of a folder there ended each way. Counts and fixed words
// only: a content id, a request id, the service's address and the token have no place here, in the log line each outcome writes or in the report. Setting the
// connection up is the page's own act, through the integration, and the browser counts nothing of it.

import type { ReleaseOutcome } from '../../../../main/announce/pin-port.js'
import type { FailureKind } from '../../pinning/pin-wire.js'

export interface PinningReading {
  /** Whether the person has a service set, as of the report. */
  readonly serviceSet: boolean
  readonly releases: Readonly<Record<string, number>>
}

const KINDS: readonly FailureKind[] = ['token', 'funds', 'refused', 'rate', 'server', 'network', 'timeout', 'shape', 'redirect', 'local-address']
const RELEASE: readonly ReleaseOutcome[] = ['released', 'nothing-held', 'no-service', 'kept-for-another', 'unchecked', ...KINDS]

const zero = <K extends string>(keys: readonly K[]): Record<K, number> => Object.fromEntries(keys.map((key) => [key, 0])) as Record<K, number>

export class PinningStats {
  readonly #releases = zero(RELEASE)

  constructor (private readonly log: (line: string) => void, private readonly serviceSet: () => boolean) {}

  released (outcome: ReleaseOutcome): void {
    this.#releases[outcome] += 1
    this.log(`[ipfs-pinning] release: ${outcome}`)
  }

  /** `count` folders were left at the service because another site still keeps or announces them: a number, never which. */
  keptForAnother (count: number): void {
    this.#releases['kept-for-another'] += count
    this.log('[ipfs-pinning] release: kept-for-another')
  }

  reading (): PinningReading {
    return { serviceSet: this.serviceSet(), releases: { ...this.#releases } }
  }
}
