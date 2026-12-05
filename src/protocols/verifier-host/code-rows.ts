// A principal's code read of a scheme whose protocol brought rows, through one of those rows as a typed address is: read by the first row the person has On in the order the code's table walks
// (`codeOrderOf`) whose word counts, as that row, so the integration reads what that row reads and no other, and a tunnel's site is held to that row's own reach. A typed address names no row, and
// an integration asked with none could read through a program on this computer whatever the person set that row to. Decided from the rows the claiming protocol declared and the claim's record
// type, never from a scheme, an integration or a row id.

import type { LoadRow } from '../resolution/load-order.js'
import { ResolutionError } from '../resolution/records.js'
import { firstCounting } from './reader-counts.js'
import type { TunnelRoute } from './protocol.js'
import { viaOfRow } from './scheme-row.js'
import { acceptedRowSources, rowsOfClaim } from './scheme-row-source.js'
import type { SchemeRowSource } from './scheme-row-source.js'
import type { RowMountDeps } from './scheme-walk.js'
import type { SchemeMounter } from './serve/scheme-mount.js'
import { tunnelReadRefusal } from './tunnel-reads.js'

export interface CodeRowDeps extends RowMountDeps {
  /** Whether main says the word of the reader behind a row counts (`readerWordCounts`): an ask that failed, was never answered or was stopped is a word that does not count. */
  readonly readerCounts: (row: string, signal?: AbortSignal) => Promise<boolean>
}

/**
 * `base`, with a principal's read of a scheme whose protocol brought rows made through them. The word of a row counts only while main says so (`readerCounts`: how the person's Web3 Score providers
 * rate the reader, the rule a page's `fetch` is held to); a row whose word does not count is passed over, and with none left the read is `unverifiable`. With no row of the claim On nothing is read;
 * a scheme with no such rows is asked as before.
 */
export function byRows ({ config, claimOf, answerer, readerCounts }: CodeRowDeps, base: SchemeMounter, tunnel: TunnelRoute | undefined, walked: () => readonly LoadRow[]): SchemeMounter {
  return {
    mount: async (scheme, name, partition, signal, progress, scope) => {
      const claim = claimOf(scheme)
      const ofClaim = rowsOfClaim(acceptedRowSources(config.protocolRows), claim)
      if (ofClaim.length === 0) return await base.mount(scheme, name, partition, signal, progress, scope)
      const turnedOn = walked().filter((step) => step.mode === 'on').map((step) => ofClaim.find((each) => each.row === step.id)).filter((found): found is SchemeRowSource => found !== undefined)
      if (turnedOn.length === 0) throw new ResolutionError('unavailable', `no source you have turned on loads ${scheme}://${name.slice(0, 80)} for a page's code`)
      const source = await firstCounting(turnedOn, readerCounts, signal)
      if (source === undefined) throw new ResolutionError('unverifiable', `no source you have turned on that the providers you use rate above Level 1 loads ${scheme}://${name.slice(0, 80)} for a page's code`)
      const via = viaOfRow(source)
      const refused = tunnelReadRefusal(config, tunnel, via)
      if (refused !== undefined) throw refused
      return await answerer.mount(scheme, name, partition, signal, progress, scope, tunnel ?? 'direct', via)
    }
  }
}
