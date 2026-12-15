// The check an install makes of the link hosts a protocol integration lists (`ProtocolIntegration.gateways`), beside the one for a name resolver's gateways
// (./gateway-claims.ts). A link host claims nothing: it is held against the hosts that open as names (what a resolver lists and the browser lists), and never against
// another integration's link hosts, so two integrations may list one. A host may be a public suffix (the integration chooses where it sends others) but may never be under a
// name only Orivon or this computer answers, which would point a shared link at its recipient's own computer.
import type { Integration, NameGateway } from '../../contracts/index.js'
import { ADDRESS_SUFFIX } from '../../protocols/protocol.js'
import { overlapRefusal } from './gateway-claims.js'
import type { ClaimedGateway } from './gateway-claims.js'
import { gatewayWhy } from './gateway-words.js'
import type { GatewayRefusal } from './gateway-words.js'
import { gatewayDeclarationRefused } from './run-refusals.js'
import type { RunRefusal } from './run-refusals.js'

/** The last labels a link host may not end in: Orivon's own and the reader's own computer's. */
const ANSWERED_HERE = [ADDRESS_SUFFIX, 'localhost']

/** The link hosts one declaration lists; none for a declaration that lists none, and for a type that cannot. */
export function linkGatewaysOf (declaration: Integration | undefined): readonly NameGateway[] {
  return declaration?.type === 'protocol' ? declaration.gateways ?? [] : []
}

/** Why `host` may not write a link: under a name only Orivon or this computer answers, or equal to, under or over a host in `claimed` (a link would open as another name here). Undefined when it may. */
export function linkHostRefusal (host: string, claimed: readonly ClaimedGateway[] = []): GatewayRefusal | undefined {
  return ANSWERED_HERE.includes(host.slice(host.lastIndexOf('.') + 1)) ? { kind: 'reserved' } : overlapRefusal(host, claimed)
}

/** Why the first link host of `declaration` that may not be listed is refused, or undefined when each may be; `claimed` is what the resolvers and the browser list. */
export function linkGatewayRefusalOf (declaration: Integration, claimed: readonly ClaimedGateway[]): RunRefusal | undefined {
  for (const { host } of linkGatewaysOf(declaration)) {
    const found = linkHostRefusal(host, claimed)
    if (found !== undefined) return gatewayDeclarationRefused(declaration.name, `Its gateway ${host}`, gatewayWhy(found))
  }
  return undefined
}
