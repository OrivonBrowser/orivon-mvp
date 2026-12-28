// The check an install makes of the link hosts a protocol integration lists (`ProtocolIntegration.gateways`), beside the one for a name resolver's gateways
// (./gateway-claims.ts). A link host claims nothing: it is held against what opens as a name here (the hosts a resolver and the browser list, and the top-level domains a
// resolver serves), and never against another integration's link hosts, so two integrations may list one. A host may be a public suffix (the integration chooses where it
// sends others) but must be a name by the one name rule (`nameRefusal`), which keeps a shared link from pointing its recipient at their own computer or network.
import type { Integration, NameGateway } from '../../contracts/index.js'
import { nameRefusal } from '../../standards/dns-name.js'
import { namespaceRefusal, overlapRefusal } from './gateway-claims.js'
import type { ClaimedGateway, ClaimedNamespace } from './gateway-claims.js'
import { gatewayWhy } from './gateway-words.js'
import type { GatewayRefusal } from './gateway-words.js'
import { gatewayDeclarationRefused } from './run-refusals.js'
import type { RunRefusal } from './run-refusals.js'

/** The link hosts one declaration lists; none for a declaration that lists none, and for a type that cannot. */
export function linkGatewaysOf (declaration: Integration | undefined): readonly NameGateway[] {
  return declaration?.type === 'protocol' ? declaration.gateways ?? [] : []
}

/**
 * Why `host` may not write a link: it is not a name by the one name rule (a reserved top-level domain among its refusals), it is under a top-level domain in `served`, or it is
 * equal to, under or over a host in `claimed` (a link would open as another name here). Undefined when it may.
 */
export function linkHostRefusal (host: string, claimed: readonly ClaimedGateway[] = [], served: readonly ClaimedNamespace[] = []): GatewayRefusal | undefined {
  const name = nameRefusal(host)
  if (name !== undefined) return name.why === 'reserved' ? { kind: 'reserved', top: name.top } : { kind: 'not-a-name' }
  return namespaceRefusal(host, served) ?? overlapRefusal(host, claimed)
}

/** Why the first link host of `declaration` that may not be listed is refused, or undefined when each may be; `claimed` and `served` are what the resolvers and the browser list and serve. */
export function linkGatewayRefusalOf (declaration: Integration, claimed: readonly ClaimedGateway[], served: readonly ClaimedNamespace[] = []): RunRefusal | undefined {
  for (const { host } of linkGatewaysOf(declaration)) {
    const found = linkHostRefusal(host, claimed, served)
    if (found !== undefined) return gatewayDeclarationRefused(declaration.name, `Its gateway ${host}`, gatewayWhy(found))
  }
  return undefined
}
