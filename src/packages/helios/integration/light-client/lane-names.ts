// The names Helios is given for its two servers, and the words it says about them back. Helios reaches the network through the
// process's one global fetch, so each client is told names that resolve nowhere (`.invalid`) and a dispatcher maps them to the
// real servers (lane-dispatcher.ts). A name Helios never holds the real address of can not quote it, in an error or anywhere.

import type { LightClientNetwork } from '../chain-params.js'
import type { TunnelRoute } from '../../../../protocols/verifier-host/protocol.js'
import type { LightClientConfig } from './protocol.js'
import { displayEndpoint, maskText } from '../../../../protocols/servers/endpoint-mask.js'

/** The lane of a client that is not the shared one: a tunnel's profile. */
export type ClientLane = TunnelRoute

/**
 * What a client gives Helios for its two servers: one lane per route, `direct` for the shared client and a tunnel's name for that tunnel's. A test network's client, and Gnosis Chain's, has a pair of its own on its route, since one
 * process holds the clients of several chains at once; mainnet's names carry no network.
 */
export const laneNames = (route: 'direct' | ClientLane, network: LightClientNetwork = 'mainnet'): { readonly execution: string, readonly consensus: string } => {
  const lane = network === 'mainnet' ? route : `${route}-${network}`
  return { execution: `https://${lane}-execution.orivon.invalid`, consensus: `https://${lane}-consensus.orivon.invalid` }
}

/**
 * `text` as it may be shown or logged: each lane name read as the server it stands for (the execution lane as the first of `asked`, the
 * servers still in use, which is all of the configured ones until a start drops one), masked, and no part of a configured address left in it.
 */
export function publicText (text: string, names: { readonly execution: string, readonly consensus: string }, config: Pick<LightClientConfig, 'executionRpcs' | 'logRpcs' | 'consensusRpc' | 'consensusFallbackRpcs'>, asked: readonly string[] = config.executionRpcs): string {
  const primary = asked[0]
  let out = text
  if (primary !== undefined) out = out.split(names.execution).join(displayEndpoint(primary))
  out = out.split(names.consensus).join(displayEndpoint(config.consensusRpc))
  return maskText(out, [...config.executionRpcs, ...(config.logRpcs ?? []), config.consensusRpc, ...(config.consensusFallbackRpcs ?? [])])
}

/** `error` as it may be shown or logged: itself when `clean` leaves its message as it is, else an error of the cleaned words. */
export function publicError (error: unknown, clean: (text: string) => string): unknown {
  if (!(error instanceof Error)) return error
  const text = clean(error.message)
  return text === error.message ? error : new Error(text)
}
