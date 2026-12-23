// What this run has seen of `.eth` names, kept for a bug report: the light client's failures and first sync, the clock
// lead the servers gave, how each server answered and how page loads ended. Counts, codes and milliseconds only; the
// host's counts start again with each host process, so they are added up here. No `electron` import: the clock comes in.

import type { CheckpointChoice } from './checkpoint.js'
import type { FetchProblem } from './checkpoint-fetch.js'
import type { EthNamesReading } from '../diagnostics/eth-names-facts.js'
import type { EthPageLoad, LightClientState } from '../../protocols/verifier-host/protocol.js'
import { SERVER_OUTCOMES, ServerTally } from '../../protocols/verifier-host/light-client/server-tally.js'
import type { ServerCounts, ServerOutcome } from '../../protocols/verifier-host/light-client/server-tally.js'

/** What the caller reads at the moment of the report. */
export interface EthNow {
  /** The last status of the host that runs now; `off` while it has no light client. */
  readonly lightClient: LightClientState['state']
  readonly switchedOff: boolean
  readonly hostAsleep: boolean
  readonly hostDown: boolean
  readonly checkpoint: CheckpointChoice
  readonly fetchProblem: FetchProblem | undefined
  readonly ownServers: { readonly execution: boolean, readonly consensus: boolean }
  readonly nodeDns: EthNamesReading['nodeDns']
  /** The lead the checkpoint requests measured (`CheckpointRenewal.clockLeadMs`). */
  readonly checkpointLeadMs?: number | undefined
  readonly ipfsNode: EthNamesReading['ipfsNode']
}

function added (into: ServerCounts[], from: readonly ServerCounts[]): ServerCounts[] {
  const all = into.map((counts) => ({ ...counts }))
  for (const counts of from) {
    const same = all.find((other) => other.role === counts.role && other.place === counts.place)
    if (same === undefined) all.push({ ...counts })
    else for (const outcome of SERVER_OUTCOMES) (same as Record<ServerOutcome, number>)[outcome] += counts[outcome]
  }
  return all
}

export class EthReport {
  private failure: string | undefined
  private failedStarts = 0
  private startedAt: number | undefined
  private msToFirstSync: number | undefined
  private clockLeadMs: number | undefined
  private olderHeadMinutes: number | undefined
  /** Servers of host processes gone, and of the checkpoint requests main makes itself. */
  private past: ServerCounts[] = []
  /** The counts of the host that runs now, replaced by each message. */
  private current: readonly ServerCounts[] = []
  private readonly checkpoints = new ServerTally()
  private readonly loads = { opened: 0, name: 0, content: 0 }
  private lastFailedLoad: { readonly at: 'name' | 'content', readonly code: string, readonly ms: number } | undefined

  constructor (private readonly now: () => number) {}

  status (state: LightClientState): void {
    if (state.state === 'starting' || state.state === 'syncing') this.startedAt ??= this.now()
    if (state.state === 'failed') {
      this.failedStarts++
      this.failure = state.code ?? 'other'
    }
    this.olderHeadMinutes = state.state === 'synced' ? state.olderHeadMinutes : undefined
    if (state.state === 'synced' && this.startedAt !== undefined) this.msToFirstSync ??= Math.round(this.now() - this.startedAt)
    if ((state.state === 'synced' || state.state === 'failed') && state.clockLeadMs !== undefined) this.clockLeadMs = state.clockLeadMs
  }

  hostStarting (): void {
    this.past = added(this.past, this.current)
    this.current = []
  }

  servers (counts: readonly ServerCounts[]): void {
    this.current = counts
  }

  checkpointServer (place: number, outcome: ServerOutcome): void {
    this.checkpoints.note('checkpoint', place, outcome)
  }

  page (load: EthPageLoad): void {
    this.loads[load.result]++
    if (load.result !== 'opened') this.lastFailedLoad = { at: load.result, code: load.failure ?? 'unavailable', ms: load.ms }
  }

  reading (now: EthNow): EthNamesReading {
    const { checkpoint } = now
    return {
      lightClient: {
        state: now.switchedOff ? 'switched-off' : now.hostDown ? 'down' : now.hostAsleep ? 'asleep' : now.lightClient,
        failure: this.failure,
        failedStarts: this.failedStarts,
        msToFirstSync: this.msToFirstSync,
        olderHeadMinutes: this.olderHeadMinutes
      },
      checkpoint: {
        source: 'source' in checkpoint ? checkpoint.source : undefined,
        ageSeconds: 'ageSeconds' in checkpoint ? checkpoint.ageSeconds : undefined,
        problem: checkpoint.ok ? undefined : checkpoint.problem,
        fetchProblem: now.fetchProblem
      },
      // With no synced or failed light client to say it, the checkpoint requests may have measured it.
      clockLeadMs: this.clockLeadMs ?? now.checkpointLeadMs,
      ownServers: now.ownServers,
      nodeDns: now.nodeDns,
      servers: added(added(this.past, this.current), this.checkpoints.snapshot()),
      ipfsNode: now.ipfsNode,
      pageLoads: { opened: this.loads.opened, failedAtName: this.loads.name, failedAtContent: this.loads.content, last: this.lastFailedLoad }
    }
  }
}
