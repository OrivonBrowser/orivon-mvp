// The web hosts that serve names now, one list the whole shell reads: each is a `NameGateway` a name resolver declared that is in force
// (src/main/integrations/gateways-in-force.ts decides which), in the order a link to a name should prefer them. Fed at start and at every
// change of the registry or of what the person accepted; read by the rule every tab hook and the web-request handler share
// (./gateway-rule.ts), the handler's filter and the link another browser opens (src/main/os/web-link.ts). Durable: no `electron`.
import type { NameGateway } from '../../contracts/index.js'

export interface GatewayTable {
  /** The gateways in force, a host once: when two lists name one host, the first stays. */
  readonly list: () => readonly NameGateway[]
  /** The gateway a link to a name of `namespace` is written with: the first in force for it, or undefined when it has none. */
  readonly firstFor: (namespace: string) => NameGateway | undefined
  /** Replaces the list. Listeners hear of it only when it differs from the list held. */
  readonly set: (gateways: readonly NameGateway[]) => void
  /** Called after the list changes. Returns the removal. */
  readonly onChange: (listener: () => void) => () => void
}

export function createGatewayTable (): GatewayTable {
  let held: readonly NameGateway[] = []
  const listeners = new Set<() => void>()
  return {
    list: () => held,
    firstFor: (namespace) => held.find((gateway) => gateway.namespace === namespace),
    set: (gateways) => {
      const seen = new Set<string>()
      const next = gateways.filter((gateway) => !seen.has(gateway.host) && seen.add(gateway.host)).map(({ host, namespace }) => ({ host, namespace }))
      if (JSON.stringify(next) === JSON.stringify(held)) return
      held = next
      for (const listener of [...listeners]) listener()
    },
    onChange: (listener) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    }
  }
}

/** The one table of this process. */
export const GATEWAY_TABLE: GatewayTable = createGatewayTable()
