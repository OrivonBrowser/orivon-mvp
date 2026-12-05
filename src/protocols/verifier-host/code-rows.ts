// A principal's code read of a scheme whose protocol brought rows, through one of those rows as a typed address is: read by the first row the person has On in the order the code's table walks
// (`codeOrderOf`) that checks the content and whose word counts, as that row, so the integration reads what that row reads and no other, and a tunnel's site is held to that row's own reach. A typed
// address names no row, and an integration asked with none could read through a program on this computer whatever the person set that row to. Decided from the rows the claiming protocol
// declared and the claim's record type, never from a scheme, an integration or a row id.

import type { LoadRow } from '../resolution/load-order.js'
import type { MountedSite } from '../resolution/providers.js'
import { ResolutionError } from '../resolution/records.js'
import type { RecordType } from '../resolution/records.js'
import { checkAddressReport } from '../../standards/record-identity.js'
import { firstCounting } from './reader-counts.js'
import { clipMessage } from './protocol.js'
import type { TunnelRoute } from './protocol.js'
import { viaOfRow } from './scheme-row.js'
import { acceptedRowSources, rowsOfClaim } from './scheme-row-source.js'
import type { SchemeRowSource } from './scheme-row-source.js'
import type { RowMountDeps } from './scheme-walk.js'
import type { SchemeMounter } from './serve/scheme-mount.js'
import { tunnelReadRefusal } from './tunnel-reads.js'

export interface CodeRowDeps extends RowMountDeps {
  /** Whether main says the word of the reader behind a row counts (`readerWordCounts`): a ask that failed, was never answered or was stopped is a word that does not count. */
  readonly readerCounts: (row: string, signal?: AbortSignal) => Promise<boolean>
}

/**
 * `site`, whose reads each ask main first whether the word of `row` still counts: a mount is kept for minutes and serves every read of that time, so a row rated Level 1 meanwhile stops serving code
 * with its next read, whatever the mount that chose it held. A word that does not count refuses the read as `unverifiable`, and the mount stays: a rating that rises again serves the same row.
 */
function askedOnEveryRead (site: MountedSite, row: string, readerCounts: CodeRowDeps['readerCounts']): MountedSite {
  const counted = async (signal: AbortSignal | undefined): Promise<void> => {
    if (!await readerCounts(row, signal)) throw new ResolutionError('unverifiable', 'the providers you use now rate the source that checked this content at Level 1, so its word is no check of code')
  }
  const { folder, stat } = site
  return {
    ...site,
    open: async (path, range, signal, report, query, behind) => { await counted(signal); return await site.open(path, range, signal, report, query, behind) },
    ...(folder !== undefined && { folder: async (path, signal) => { await counted(signal); return await folder(path, signal) } }),
    ...(stat !== undefined && { stat: async (path, signal) => { await counted(signal); return await stat(path, signal) } })
  }
}

/**
 * `base`, with a principal's read of a scheme whose protocol brought rows made through them. A row whose protocol does not say it checks the content against the address (`checksIdentity`: a row
 * another integration brought, which this reader only fetches from the server that integration declared) is passed over, as the walk of a typed address never calls its page checked: bytes nothing
 * checked are no code to read. The word of a row counts only while main says so (`readerCounts`: how the person's Web3 Score providers rate the reader, the rule a page's `fetch` is held to);
 * a row whose word does not count is passed over, and with none left the read is `unverifiable`. A reader that reports the identity of other content than the address names, or no identity, is a source that sent what
 * failed its check, as it is for a page. The word is asked again at each read of the mount it chose (`askedOnEveryRead`), so a rating that falls ends the code a row serves at once, not with the mount's time. With no row of the claim
 * On nothing is read; a scheme with no such rows is asked as before.
 */
export function byRows ({ config, claimOf, answerer, readerCounts }: CodeRowDeps, base: SchemeMounter, tunnel: TunnelRoute | undefined, walked: () => readonly LoadRow[]): SchemeMounter {
  return {
    mount: async (scheme, name, partition, signal, progress, scope) => {
      const claim = claimOf(scheme)
      const ofClaim = rowsOfClaim(acceptedRowSources(config.protocolRows), claim)
      if (claim?.identity === undefined || ofClaim.length === 0) return await base.mount(scheme, name, partition, signal, progress, scope)
      const turnedOn = walked().filter((step) => step.mode === 'on').map((step) => ofClaim.find((each) => each.row === step.id)).filter((found): found is SchemeRowSource => found !== undefined)
      if (turnedOn.length === 0) throw new ResolutionError('unavailable', `no source you have turned on loads ${scheme}://${name.slice(0, 80)} for a page's code`)
      const checking = turnedOn.filter((each) => each.checksIdentity === true)
      if (checking.length === 0) throw new ResolutionError('unverifiable', `no source you have turned on checks the content of ${scheme}://${name.slice(0, 80)} for a page's code`)
      const source = await firstCounting(checking, readerCounts, signal)
      if (source === undefined) throw new ResolutionError('unverifiable', `no source you have turned on that the providers you use rate above Level 1 loads ${scheme}://${name.slice(0, 80)} for a page's code`)
      const via = viaOfRow(source)
      const refused = tunnelReadRefusal(config, tunnel, via)
      if (refused !== undefined) throw refused
      const mounted = await answerer.mount(scheme, name, partition, signal, progress, scope, tunnel ?? 'direct', via)
      const report = checkAddressReport(claim.identity as RecordType, name, mounted.root)
      if (!report.ok) throw new ResolutionError('unverifiable', clipMessage(`its report of what it loaded was refused: ${report.reason}`), true)
      // The bar of a page's walk and of a fetch's `checked`: a row's word is the check only when it reported the identity the address names.
      if (!report.fixed) throw new ResolutionError('unverifiable', 'its report of what it loaded names no identity, so nothing says the bytes are the address\'s', true)
      return askedOnEveryRead(mounted, source.row, readerCounts)
    }
  }
}
