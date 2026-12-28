// The web hosts that write a link now: each is a `NameGateway` a protocol integration in use for a scheme lists (`ProtocolIntegration.gateways`), with the `<scheme>:` it is for as its
// namespace, in the order a link should prefer them (src/main/integrations/link-gateways-in-force.ts decides which). Apart from `GATEWAY_TABLE` on purpose: a host here opens nothing, so
// the rule that opens a web address as a name (./gateway-rule.ts) and the web-request handler never read it, and nothing fetches from it. Read only by the link another browser opens
// (src/main/os/web-link.ts). Durable: no `electron`.
import type { NameGateway } from '../../contracts/index.js'

export interface LinkGatewayTable {
  /** The link hosts in force, in the order they were set. A host may stand for more than one scheme. */
  readonly list: () => readonly NameGateway[]
  /** The host a link to an address of `namespace` (`<scheme>:`) is written with: the first in force for it, or undefined when it has none. */
  readonly firstFor: (namespace: string) => NameGateway | undefined
  /** Replaces the list. */
  readonly set: (gateways: readonly NameGateway[]) => void
}

export function createLinkGatewayTable (): LinkGatewayTable {
  let held: readonly NameGateway[] = []
  return {
    list: () => held,
    firstFor: (namespace) => held.find((gateway) => gateway.namespace === namespace),
    set: (gateways) => { held = gateways.map(({ host, namespace }) => ({ host, namespace })) }
  }
}

/** The one table of this process. */
export const LINK_GATEWAY_TABLE: LinkGatewayTable = createLinkGatewayTable()
