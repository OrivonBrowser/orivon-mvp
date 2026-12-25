// A website's typed address of a scheme whose protocol brought rows (`SchemeRowSource`), loaded through the person's rows as a name's record is. A typed address names no row, and a reader asked
// with none could read through a program on this computer whatever the person set that row to, so the host never asks it that way: it plans the address over the rows of the claim's record
// type in the person's order (`planWalk`, the one rule every load takes), then asks the reader once per row the person has On, each as that row, so what it reads is that row's alone. A row
// on Ask is where the walk stops, read only after the person's yes (`SchemeWalk.consent`); a tunnel's rule is applied to each row (`tunnelReadRefusal`), so a row that reaches a node is never
// asked for a site on a tunnel the nodes do not follow, while a row that reads the network alone is; a row that cannot serve hands the address on to the next. With no row On nothing is read.
// Decided from the rows the claiming protocol declared and the claim's record type, never from a scheme, an integration or a row id.

import { LOADING_LABEL, WAITING_WORDS, keyedReader } from '../registry.js'
import { rowNameOf } from '../resolution/load-order.js'
import type { InstalledRows } from '../resolution/load-order.js'
import { openStep } from '../resolution/progress.js'
import { firstStep } from '../resolution/pointer-chain.js'
import type { ServedFrom } from '../resolution/providers.js'
import { ResolutionError, SourceOffered, mostSpecificFailure, sourceOffered } from '../resolution/records.js'
import type { NameRecord, PointerStep, RecordType } from '../resolution/records.js'
import { fixedWalkTime, unlessAborted } from '../resolution/timing.js'
import { planWalk, subDeadlineMs } from '../resolution/walk.js'
import type { SchemeClaim } from '../scheme-claims.js'
import { checkAddressReport } from '../../standards/record-identity.js'
import { clipMessage } from './protocol.js'
import type { HostConfig, TunnelRoute } from './protocol.js'
import { fixedRecordOf } from './record-fetch.js'
import { keyRecordOf } from './typed-address.js'
import { NoIntegrationNow, OpensOnlyFrom } from './scheme-answerer.js'
import type { SchemeAnswerer } from './scheme-answerer.js'
import { installedOfRow, viaOfRow } from './scheme-row.js'
import { acceptedRowSources, rowsOfClaim } from './scheme-row-source.js'
import type { SchemeRowSource } from './scheme-row-source.js'
import type { SchemeMounter } from './serve/scheme-mount.js'
import { tunnelReadRefusal } from './tunnel-reads.js'

export interface RowMountDeps {
  readonly config: Pick<HostConfig, 'protocolRows' | 'tunnelSitesReadIntegrations' | 'tunnelSitesReadNodes'>
  readonly claimOf: (scheme: string) => SchemeClaim | undefined
  readonly answerer: Pick<SchemeAnswerer, 'mount'>
}

interface Attempt {
  readonly row: string
  readonly error: ResolutionError
}

/** The claim as the integration is asked for `source`'s row: the row it serves, and the hold of the claim to one site's pages, which a row's read never lifts. */
const askedAs = (source: SchemeRowSource, claim: SchemeClaim): SchemeClaim => ({ ...viaOfRow(source), ...(claim.onlyFrom === undefined ? {} : { onlyFrom: claim.onlyFrom }) })

/** Whether `source` is a row of the integration that serves the claim, as a person reads who it is. */
const isOfClaim = (source: SchemeRowSource | undefined, claim: SchemeClaim): boolean => {
  const by = source === undefined ? undefined : viaOfRow(source).by
  return by !== undefined && by.name === claim.by.name && by.site === claim.by.site
}

/** Whether a failure leaves the next row worth asking: only a source that could not serve, or one that sent what failed its check, as a name's walk goes on after. */
const cured = (error: ResolutionError): boolean => error.failure === 'unavailable' || (error.failure === 'unverifiable' && error.sourceFault)

/**
 * What the walk says of the page `row` served for the typed address `name`: checked, by that row, when the row's protocol declares the record type its identity (`checksIdentity`: it hashes every
 * block of such content itself) and the identity it reported is the one the address names (`fixed`). That is the row's word and no more, so it is named on the answer (`ServedFrom.checkedBy`)
 * and what it is rated at limits what the page shows. A row that reported no identity, or is not marked as checking, leaves the page not checked: nothing here is said then.
 */
function checkedAs (row: string, fixed: boolean, installed: InstalledRows): ServedFrom | undefined {
  if (!fixed || !Object.hasOwn(installed, row) || installed[row]?.checksIdentity !== true) return undefined
  return { checks: 'verified', checkedBy: { id: row, name: rowNameOf(row, installed) } }
}

/**
 * The first hop of a page the walk checked against its typed address: the address itself, a content record of the claim's type that the walk was given (`via: 'address'`), as the hop of a name's
 * walk is the record it read. An install reads it (`contentAddressOf`) to keep the content id the address names. None for an address that names no content id outright, or a claim with no identity.
 */
function addressHop (claim: SchemeClaim, name: string): PointerStep | undefined {
  if (claim.identity === undefined) return undefined
  const fixed = fixedRecordOf(claim.identity, name)
  if (typeof fixed === 'string') return undefined
  const record = fixed.names.records[0]
  return record === undefined ? undefined : firstStep(fixed.names.name, record)
}

/**
 * The first hop of a typed address that names a key, as a name's record that names one is. A key names no content by its hash, so no row can check a page
 * against it; what a row that hashes every block of what it read reports for it is that row's word for the key's latest value (`keyedReader`), which a pin of an install keeps the content by, naming the row.
 * None for an address that is not a key (`keyRecordOf`).
 */
function keyHop (claim: SchemeClaim, name: string): PointerStep | undefined {
  const keyed = keyRecordOf(claim, name)
  return keyed === undefined ? undefined : firstStep(keyed.key, keyed.record)
}

/**
 * `base`, with a website's typed address of a scheme whose protocol brought rows read through them (`through`). A scheme with no such rows is asked as before, as the scheme's own claim,
 * and so is any mount that carries no walk (`mount`: a read that is no website's load).
 */
export function throughRows ({ config, claimOf, answerer }: RowMountDeps, base: SchemeMounter, tunnel: TunnelRoute | undefined): SchemeMounter {
  return {
    mount: base.mount,
    through: async (scheme, name, partition, signal, progress, scope, walk) => {
      const claim = claimOf(scheme)
      const rows = rowsOfClaim(acceptedRowSources(config.protocolRows), claim)
      if (claim === undefined || rows.length === 0) return await base.mount(scheme, name, partition, signal, progress, scope)
      const sources = new Map(rows.map((source) => [source.row, source]))
      const installed: InstalledRows = Object.fromEntries(rows.map((source) => [source.row, installedOfRow(source)]))
      const address = `${scheme}://${name.slice(0, 80)}`
      // The address as a record of the claim's type, which only plans the walk: the integration is asked about the name it was typed with.
      const typed: NameRecord = { type: claim.identity as RecordType, pointer: { kind: 'link', url: address }, provenance: { via: 'address' } }
      // A site's own choice puts a row first as On even when the person has it Off, which a name's Site info lists the rows for. A typed address shows no list to see or clear a choice by, so a row the person
      // switched Off is never read for it, whatever the site once picked, and a row the person set to Ask is asked about first, as a walk that reaches it asks: a stale pick never lifts the Ask.
      const picked = walk.prefer === undefined ? undefined : walk.order.find((row) => row.id === walk.prefer)
      const prefer = picked?.mode === 'on' ? picked.id : undefined
      const order = picked?.mode === 'ask' ? [picked, ...walk.order.filter((row) => row.id !== picked.id)] : walk.order
      const options = { gathered: new Set(sources.keys()), installed, ...(prefer !== undefined && { prefer }) }
      let plan = planWalk([typed], order, options)
      const consented = new Set<string>()
      const stop = plan.steps.at(-1)
      if (stop?.kind === 'ask' && walk.consent(stop.row)) {
        consented.add(stop.row)
        plan = planWalk([typed], order, { ...options, consented })
      }
      if (plan.steps.length === 0) throw new ResolutionError('unavailable', clipMessage(`no source you have turned on loads ${address}`))
      const attempts: Attempt[] = []
      const exhausted = (): ResolutionError => {
        const [only] = attempts
        if (attempts.length === 1 && only !== undefined) return only.error
        const failure = mostSpecificFailure(attempts.map((attempt) => attempt.error.failure))
        const reasons = attempts.map((attempt) => `${rowNameOf(attempt.row, installed)}: ${attempt.error.message}`).join('; ')
        const sourceFault = failure === 'unverifiable' && attempts.filter((attempt) => attempt.error.failure === 'unverifiable').every((attempt) => attempt.error.sourceFault)
        // The page shows these words as the claim's integration's own, so only what that integration said of the failure the page is for is kept, the first row's: the one the person put first.
        const said = attempts.find(({ row, error }) => error.said !== undefined && error.failure === failure && isOfClaim(sources.get(row), claim))?.error.said
        return new ResolutionError(failure, clipMessage(`${address} could not be loaded (${reasons})`), sourceFault, said)
      }
      const offeredAt = (row: string): ResolutionError => {
        const failed = attempts.length === 0 ? undefined : exhausted()
        // The offer survives only while nothing worse than "could not get it" was found: a lie or a missing address is not cured by asking another source.
        if (failed !== undefined && !cured(failed)) return failed
        const offer = sourceOffered(row, failed?.message ?? clipMessage(`${address} could not be loaded: ${rowNameOf(row, installed)} is set to ask`), undefined, failed?.said)
        if (offer instanceof SourceOffered) openStep(progress, { stage: 'content', by: rowNameOf(row, installed), label: LOADING_LABEL })?.asking(WAITING_WORDS)
        return offer
      }
      const time = walk.time ?? fixedWalkTime(walk.deadlineAt)
      for (const [index, step] of plan.steps.entries()) {
        if (step.kind === 'ask') throw offeredAt(step.row)
        const via = askedAs(sources.get(step.row) as SchemeRowSource, claim)
        // Before the integration is asked, so a refused row wakes nothing and the walk goes on to the next.
        const refused = tunnelReadRefusal(config, tunnel, via)
        if (refused !== undefined) {
          attempts.push({ row: step.row, error: refused })
          continue
        }
        // A row the person said yes to gets the whole remainder: the rows after it run only if it fails in time.
        const left = consented.has(step.row) ? 1 : plan.steps.slice(index).filter((later) => later.kind === 'try').length
        const budget = subDeadlineMs(time.leftMs(), left)
        const timed = time.row(signal ?? new AbortController().signal, budget)
        try {
          // The row is asked under its own scheme, as a name's record asks it: a protocol that serves several reads its rows under the first, and main answers a call for a row only under that scheme.
          const mounted = await unlessAborted(timed.run(async () => await answerer.mount(via.scheme, name, partition, timed.signal, progress, scope, tunnel ?? 'direct', via)), timed.timeout)
          // As a name's walk judges what a source reports (`checkedReport`): an identity that is not the one the address names is a source that sent what failed its check, so the next row is asked.
          const report = checkAddressReport(claim.identity as RecordType, name, mounted.root)
          if (!report.ok) throw new ResolutionError('unverifiable', clipMessage(`its report of what it loaded was refused: ${report.reason}`), true)
          // Never the integration's own word: whatever a mount carried is dropped, and only what the walk found is said.
          const { servedFrom: _own, ...site } = mounted
          const checked = checkedAs(step.row, report.fixed, installed)
          if (checked === undefined) {
            // A key's value is no check of the bytes either: the row that reported it is named beside an unchecked answer, as for a name that leads to a key.
            const keyed = keyedReader(mounted.root, report, step.row, installed) ? keyHop(claim, name) : undefined
            return keyed === undefined ? site : { ...site, pointers: [keyed], servedFrom: { checks: 'unchecked', record: claim.identity as RecordType, keyedBy: { id: step.row, name: rowNameOf(step.row, installed) } } }
          }
          // The hop is what an install may keep a content id by, so it is recorded only for a page a row checked against the very id the address names.
          const hop = addressHop(claim, name)
          return { ...site, ...(hop === undefined ? {} : { pointers: [hop] }), servedFrom: hop === undefined ? checked : { ...checked, record: claim.identity as RecordType } }
        } catch (error) {
          // The load's time ran out while this row worked: the person is given the way on a name's walk gives, the row set to Ask or what each row did.
          if (signal?.aborted === true && !(error instanceof NoIntegrationNow || error instanceof OpensOnlyFrom)) {
            attempts.push({ row: step.row, error: new ResolutionError('unavailable', 'the time for this load ran out') })
            const last = plan.steps.at(-1)
            throw last?.kind === 'ask' ? offeredAt(last.row) : exhausted()
          }
          // The integration is off for the scheme, or the scheme opens only from another place: what the claim says, not what a row did, so no other row is asked and the page is the claim's own.
          if (error instanceof NoIntegrationNow || error instanceof OpensOnlyFrom) throw error
          // A bug is not an answer: it never looks like one, nor like a proven absence.
          const failed = error instanceof ResolutionError ? error : new ResolutionError('unavailable', error instanceof Error ? error.message : String(error))
          const late = timed.timeout.aborted && !failed.sourceFault
          attempts.push({ row: step.row, error: late ? new ResolutionError('unavailable', `${rowNameOf(step.row, installed)} did not answer within ${String(Math.round(timed.tookMs() / 100) / 10)} s`) : failed })
          if (!cured(failed) && !late) throw exhausted()
        } finally {
          timed.dispose()
        }
      }
      throw exhausted()
    }
  }
}
