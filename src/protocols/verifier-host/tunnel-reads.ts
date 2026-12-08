// The one rule for what a website in a tunnel's profile may be read through when the reader is an installed integration: a row a protocol brought, or the scheme a protocol claims
// (`SchemeRowSource`, `SchemeClaim`). Their pages are answered by an instance on the tunnel, so the integrations flag must hold for the tunnel: it has an address to leave by (`HostConfig.tunnelSitesReadIntegrations`). One that reaches a
// node, a program on this computer, reads through it, and the node keeps the route it was started with: it is read for the tunnel's website only while the nodes run through that same
// tunnel (`HostConfig.tunnelSitesReadNodes`). What reaches a node is main's word, from the declaration alone (`reachesNode`); nothing here knows an integration, a scheme or a row.
// Asked before anything is read or asked of the integration, so a refused read wakes no node.

import { ResolutionError } from '../resolution/records.js'
import { INTEGRATION_NOT_TUNNELLED, NODE_NOT_TUNNELLED } from './integration-source.js'
import type { HostConfig, TunnelRoute } from './protocol.js'

/** What a read of a row or a claimed scheme says of itself: whether its declaration reaches a node. */
export interface ReachesNode { readonly reachesNode?: true }

/** Why a website of `tunnel` may not be read through `reader`, as the error the load fails with, or undefined when it may. A read on no tunnel is never refused here. */
export function tunnelReadRefusal (config: Pick<HostConfig, 'tunnelSitesReadIntegrations' | 'tunnelSitesReadNodes'>, tunnel: TunnelRoute | undefined, reader: ReachesNode): ResolutionError | undefined {
  if (tunnel === undefined) return undefined
  if (config.tunnelSitesReadIntegrations?.[tunnel] !== true) return new ResolutionError('unavailable', INTEGRATION_NOT_TUNNELLED)
  if (reader.reachesNode === true && config.tunnelSitesReadNodes?.[tunnel] !== true) return new ResolutionError('unavailable', NODE_NOT_TUNNELLED)
  return undefined
}

/**
 * Why a load on `tunnel` that would look up a name for `readers` (the rows a protocol brought for it) is refused, or undefined when some reader may be asked: every one of them refused is a load that
 * serves nothing, so nothing is looked up for it. A load with no reader is not refused here: the walk finds no row to ask.
 */
export function lookupRefusal (config: Pick<HostConfig, 'tunnelSitesReadIntegrations' | 'tunnelSitesReadNodes'>, tunnel: TunnelRoute | undefined, readers: readonly ReachesNode[]): ResolutionError | undefined {
  const refusals = readers.map((reader) => tunnelReadRefusal(config, tunnel, reader))
  return refusals.length > 0 && refusals.every((refusal) => refusal !== undefined) ? refusals[0] : undefined
}
