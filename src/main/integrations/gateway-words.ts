// What an install says about the web hosts a name resolver lists as gateways: the one row of the question, and the words of each refusal.
// Every sentence is the browser's own, and a host appears only once the manifest reader has accepted it (lower-case letters, digits, hyphens, dots).
import type { NameGateway } from '../../contracts/index.js'

/** The id of the grant row an install of a resolver that lists gateways adds. */
export const GATEWAYS_GRANT_ID = 'name-gateways'

/** AI-chosen, provisional: what a website loads from a listed host, scripts included, is then served by the resolver, so it is high. */
const GATEWAYS_RISK = 7

/** `a`, `a and b`, `a, b and c`. */
function listed (items: readonly string[]): string {
  return items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1] ?? ''}`
}

/** The hosts of `gateways` by namespace, in the order each namespace and host first appears. */
function hostsByNamespace (gateways: readonly NameGateway[]): ReadonlyArray<{ readonly namespace: string, readonly hosts: readonly string[] }> {
  const groups: Array<{ namespace: string, hosts: string[] }> = []
  for (const { host, namespace } of gateways) {
    const found = groups.find((group) => group.namespace === namespace)
    if (found === undefined) groups.push({ namespace, hosts: [host] })
    else if (!found.hosts.includes(host)) found.hosts.push(host)
  }
  return groups
}

/** The grant of a resolver that lists gateways: what the install tells the person the hosts will do, for links and for what websites load. One row names every host. */
export function gatewaysRow (gateways: readonly NameGateway[]): { readonly risk: number, readonly words: string } {
  const mapped = listed(hostsByNamespace(gateways).map((group) => `${listed(group.hosts)} as ${group.namespace} names`))
  return { risk: GATEWAYS_RISK, words: `Opens links to ${mapped}, and replaces what any website loads from there, scripts included, with those names' files` }
}

/** Why a gateway is refused, finishing "Its gateway <host> is refused:". `by` names the integration (or the browser) whose host it overlaps. */
export type GatewayRefusal =
  | { readonly kind: 'public-suffix' }
  | { readonly kind: 'reserved', readonly top: string }
  | { readonly kind: 'not-a-name' }
  | { readonly kind: 'namespace', readonly namespace: string, readonly by: string }
  | { readonly kind: 'equal' | 'under' | 'over', readonly by: string }

export function gatewayWhy (refusal: GatewayRefusal): string {
  switch (refusal.kind) {
    case 'public-suffix': return 'it is a public suffix, so every site under it would be a gateway'
    case 'reserved': return `it is under .${refusal.top}, a top-level domain kept for special use, which its recipient would not find on the web`
    case 'not-a-name': return 'it is not a host name the one name rule accepts (letters, digits and inner hyphens, at most nine labels, a top-level domain that starts with a letter)'
    case 'namespace': return `it is under ${refusal.namespace}, which ${refusal.by} answers as names`
    case 'equal': return `${refusal.by} lists it already`
    case 'under': return `it is under a host ${refusal.by} lists`
    case 'over': return `a host ${refusal.by} lists is under it`
  }
}
