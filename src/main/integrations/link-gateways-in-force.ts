// Which link hosts a protocol integration declared write a link now, and the table that holds them (src/main/name-gateways/link-gateway-table.ts), fed at start and at every change
// of the rows, as the gateways of a name resolver are (./gateways-in-force.ts). A link host is in force while its protocol is the integration in use for the scheme it names: its row on
// and not revoked, and the first such row of the scheme, so an idle, off or revoked integration's hosts write no link and no other integration's row takes their place. No grant holds
// it: it opens nothing. A host the install would refuse now (it overlaps what a resolver or the browser lists, is under a top-level domain a resolver serves, or is no
// name) is left out, so a link is never written to a host that opens as a name here. Plain TypeScript over the rows: it branches on no scheme.
import type { NameGateway } from '../../contracts/index.js'
import { claimedSchemes } from '../../integrations/claimed-schemes.js'
import type { LinkGatewayTable } from '../name-gateways/link-gateway-table.js'
import { installedGatewayClaims, installedNamespaceClaims } from './gateway-claims.js'
import { gatewayWhy } from './gateway-words.js'
import type { GatewaySource } from './gateways-in-force.js'
import { linkGatewaysOf, linkHostRefusal } from './link-gateway-refusal.js'

/** What the link hosts in force are read from: the rows, and whether each is revoked. */
export type LinkGatewaySource = Pick<GatewaySource, 'entries' | 'revocationOf'>

/**
 * The link hosts in force: those each claimed scheme's integration in use lists for that scheme, the schemes in the order of the rows and each integration's in the order it lists
 * them, so the first of a scheme is the one a link to its addresses uses. `left` hears why a host was left out.
 */
export function linkGatewaysInForce (source: LinkGatewaySource, left: (why: string) => void = () => {}): readonly NameGateway[] {
  const entries = source.entries()
  const claims = installedGatewayClaims(entries, new Set())
  const served = installedNamespaceClaims(entries, new Set())
  return claimedSchemes(entries, source.revocationOf).flatMap((claim) => {
    const declaration = entries.find((entry) => entry.id === claim.row && entry.key === claim.scheme)?.declaration
    return linkGatewaysOf(declaration).filter((gateway) => {
      if (gateway.namespace !== `${claim.scheme}:`) return false
      const refusal = linkHostRefusal(gateway.host, claims, served)
      if (refusal !== undefined) left(`the link host ${gateway.host} of ${claim.name} was left out: ${gatewayWhy(refusal)}`)
      return refusal === undefined
    })
  })
}

/** Feeds `table` now and at every change of the rows. Returns how to stop. `left` hears a host left out once, when it first is, and again only if it comes back and is left out anew. */
export function followLinkGateways (source: LinkGatewaySource & Pick<GatewaySource, 'onChange'>, table: Pick<LinkGatewayTable, 'set'>, left?: (why: string) => void): () => void {
  let told = new Set<string>()
  const feed = (): void => {
    const now = new Set<string>()
    table.set(linkGatewaysInForce(source, (why) => { now.add(why) }))
    for (const why of now) if (!told.has(why)) left?.(why)
    told = now
  }
  feed()
  return source.onChange(feed)
}
