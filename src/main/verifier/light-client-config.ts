// The light client's part of the host's config, built each time the host starts: the servers it asks (Orivon's or the
// person's), the checkpoint it starts from, and why there is no light client when there can not be. No `electron` import.

import type { HostConfig, LightClientOffNotice } from '../../protocols/verifier-host/protocol.js'
import type { CheckpointChoice } from './checkpoint.js'
import type { FetchProblem, ToldSilence } from './checkpoint-fetch.js'
import { ethServersLine } from './eth-servers.js'
import type { EthServers } from './eth-servers.js'
import { checkpointProblem } from './status-view.js'

export interface LightClientConfigDeps {
  readonly switchedOff: boolean
  /** The renewal of the checkpoint under way, if one: the choice is made after it ends. */
  readonly renewing: Promise<void> | undefined
  readonly renewal: { readonly chooseForStart: () => CheckpointChoice, readonly problem: () => FetchProblem | undefined, readonly clockLeadMs: () => number | undefined, readonly retryAt?: () => number, readonly silent?: () => readonly ToldSilence[] }
  readonly servers: EthServers
  /** Whether a server was found unreachable lately (`VerifierStore.beaconSilent`). */
  readonly beaconSilent?: (server: string) => boolean
  /** Whether a server was found lately to stop part way through a long answer (`VerifierStore.beaconCut`). */
  readonly beaconCut?: (server: string) => boolean
}

/** Why there is no light client with no usable checkpoint, and when one is asked for again: what a host is started with, and what a running one is told. */
export function noCheckpoint (choice: Extract<CheckpointChoice, { ok: false }>, renewal: Omit<LightClientConfigDeps['renewal'], 'chooseForStart'>, servers: EthServers): { readonly reason: string, readonly retryAt: number | undefined, readonly cutShort?: true } {
  // A checkpoint is fetched again later, but a clock further off than is made up for does not set itself right.
  const retryAt = renewal.problem() === 'clock-off' ? undefined : renewal.retryAt?.()
  return { reason: `the Ethereum light client cannot start: ${checkpointProblem(choice, renewal.problem(), servers.own.consensus, renewal.clockLeadMs(), renewal.silent?.())}`, retryAt, ...(renewal.problem() === 'cut-short' && { cutShort: true as const }) }
}

/** Tells a running host, started with no checkpoint, that there is none still; nothing once there is one. */
export function tellNoCheckpoint (host: { readonly send: (notice: LightClientOffNotice) => unknown }, renewal: Omit<LightClientConfigDeps['renewal'], 'chooseForStart'> & { readonly choose: () => CheckpointChoice }, servers: EthServers): void {
  const choice = renewal.choose()
  if (!choice.ok) host.send({ type: 'light-client-off', ...noCheckpoint(choice, renewal, servers) })
}

export async function lightClientConfig (deps: LightClientConfigDeps): Promise<Pick<HostConfig, 'lightClient' | 'lightClientOff' | 'lightClientOffRetryAt' | 'lightClientOffCut'>> {
  if (deps.switchedOff) return { lightClient: undefined, lightClientOff: 'the Ethereum light client is switched off, so no .eth or .og name can be verified' }
  const { servers } = deps
  // The one line the log gets about the person's servers each time the host starts; the address is masked.
  const line = ethServersLine(servers)
  if (line !== undefined) console.log(`[verifier] ${line}`)
  await deps.renewing
  const choice = deps.renewal.chooseForStart()
  if (!choice.ok) {
    const { reason, retryAt, cutShort } = noCheckpoint(choice, deps.renewal, servers)
    return { lightClient: undefined, lightClientOff: reason, ...(retryAt !== undefined && { lightClientOffRetryAt: retryAt }), ...(cutShort === true && { lightClientOffCut: true as const }) }
  }
  // A lead main has measured is the host's from the start, so a clock set wrong does not cost its first poll.
  const lead = deps.renewal.clockLeadMs()
  return {
    lightClient: {
      ...(lead !== undefined && lead !== 0 && { clockLeadMs: lead }),
      executionRpcs: servers.executionRpcs,
      ...(servers.logRpcs.length > 0 && { logRpcs: servers.logRpcs }),
      consensusRpc: servers.consensusRpc,
      ...(servers.consensusFallbackRpcs.length > 0 && { consensusFallbackRpcs: servers.consensusFallbackRpcs }),
      ...(servers.consensusFallbackRpcs.length > 0 && deps.beaconSilent?.(servers.consensusRpc) === true && { consensusSilent: true as const }),
      ...(servers.consensusFallbackRpcs.length > 0 && deps.beaconCut?.(servers.consensusRpc) === true && { consensusCut: true as const }),
      checkpoint: choice.checkpoint.root,
      ...(servers.localEndpoints.length > 0 && { localEndpoints: servers.localEndpoints }),
      ...(servers.own.execution || servers.own.consensus ? { ownServers: servers.own } : {})
    }
  }
}
