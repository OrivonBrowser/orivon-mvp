// The https address any browser opens for what the address bar shows: `<scheme>://name.eth/x` is not a link another
// browser follows, `https://name.eth.limo/x` is, once a gateway of its namespace is in force, and `<scheme>://<label>/x` is
// `https://<label>.<host>/x` once the integration in use for the scheme lists a host for it. String work over the two tables of
// hosts and the claimed schemes, with no wait; an address with no such form has none, and the caller offers no item for it
// rather than a link that goes somewhere else.
import type { NameGateway } from '../../contracts/index.js'
import { BUILTIN_ADDRESSES } from '../../protocols/builtin.js'
import { ADDRESS_SUFFIX } from '../../protocols/protocol.js'
import { dnsName, isDnsLabel } from '../../protocols/resolution/dns-name.js'
import { GATEWAY_TABLE } from '../name-gateways/gateway-table.js'
import { LINK_GATEWAY_TABLE } from '../name-gateways/link-gateway-table.js'

const ADDRESS = /^([A-Za-z][A-Za-z0-9+.-]*):\/\/([^/?#]*)([^?#]*)(\?[^#]*)?(#.*)?$/
const CONTROL_OR_SPACE = /[\s\u0000-\u001f\u007f]/
/** A name with no scheme and the path after it, which is how the bar writes a top-level-domain name nothing is known about: at least two labels, no port and no user. */
const BARE_NAME = /^[^\s/?#:@]+(?:\.[^\s/?#:@]+)+(?:[/?#]|$)/

/** The menu wording: it names what the link does for a reader elsewhere, and claims nothing about how it was checked. */
export const WEB_LINK_LABEL = 'Copy web link (opens in any browser)'

/** `https://<host><path><query><fragment>` as the URL parser spells it, or undefined when it is not one. */
function httpsUrl (host: string, path: string, query: string, fragment: string): string | undefined {
  const target = `${path === '' ? '/' : path}${query}${fragment}`
  try {
    return new URL(`https://${host}${target.startsWith('/') ? '' : '/'}${target}`).href
  } catch {
    return undefined
  }
}

/** The namespace of a host, a dot and its last label. */
const namespaceOf = (host: string): string => `.${host.slice(host.lastIndexOf('.') + 1)}`

/** The gateway a link to the name `host` is written with: the first in force for its namespace, and the name as lowercase ASCII labels (no port, no user, no empty label); undefined for a host with no gateway. */
function gatewayFor (host: string, gateways: (namespace: string) => NameGateway | undefined): { readonly name: string, readonly gateway: NameGateway } | undefined {
  const name = dnsName(host)
  const gateway = name === undefined ? undefined : gateways(namespaceOf(name))
  return name === undefined || gateway === undefined ? undefined : { name, gateway }
}

/** `<labels>.<gateway host>` for a name: the name without its namespace, then the gateway's host. */
const gatewayHost = (name: string, gateway: NameGateway): string => `${name.slice(0, -gateway.namespace.length)}.${gateway.host}`

/**
 * `https://<label>.<gateway host><path><query><fragment>` for a name that is one lower-case DNS label of at most 63 characters, whose host is the one written and no other; undefined for any other
 * name, so what a page chooses to call an address never moves the link to another host. The prefix is fixed and the URL parser has the last word.
 */
function linkOf (name: string, gateway: NameGateway, path: string, query: string, fragment: string): string | undefined {
  if (!isDnsLabel(name)) return undefined
  const host = `${name}.${gateway.host}`
  const link = httpsUrl(host, path, query, fragment)
  return link !== undefined && new URL(link).hostname === host ? link : undefined
}

/** The link of a bare name read as the `https` address it opens: only a name with a gateway has one, since another name opens nowhere but in Orivon. */
function webLinkOfBareName (text: string, gateways: (namespace: string) => NameGateway | undefined): string | undefined {
  const link = webLinkFor(`https://${text}`, gateways)
  return link === `https://${text}` ? undefined : link
}

/**
 * The https address that opens `address` in any browser, or undefined when it has none: a name through the first gateway in force for its
 * namespace (`gateways`, the table's by default), an address of a claimed scheme through the first host the integration in use for the scheme lists for it
 * (`linkGateways`, the table's by default: the scheme and a colon is the namespace), and a web address as it is. Orivon's own pages, `file:`, a scheme no
 * integration claims or lists a host for, a name of a namespace with no gateway, and a name that is not one lower-case label of at most 63 characters have none.
 */
export function webLinkFor (
  address: string,
  gateways: (namespace: string) => NameGateway | undefined = GATEWAY_TABLE.firstFor,
  linkGateways: (namespace: string) => NameGateway | undefined = LINK_GATEWAY_TABLE.firstFor
): string | undefined {
  const text = address.trim()
  if (text === '' || CONTROL_OR_SPACE.test(text)) return undefined
  const match = ADDRESS.exec(text)
  if (match === null) return BARE_NAME.test(text) ? webLinkOfBareName(text, gateways) : undefined
  const [, rawScheme = '', host = '', path = '', query = '', fragment = ''] = match
  const scheme = rawScheme.toLowerCase()
  if (scheme === 'http' || scheme === 'https') {
    let parsed: URL
    try {
      parsed = new URL(text)
    } catch {
      return undefined
    }
    const labels = parsed.hostname.split('.')
    const last = labels[labels.length - 1]
    if (last === ADDRESS_SUFFIX) return undefined
    const gateway = gateways(`.${last ?? ''}`)
    // A name of a namespace with no gateway in force has none, so no link another browser follows.
    if (gateway === undefined) return BUILTIN_ADDRESSES.nameOrigin(parsed.hostname) === undefined ? text : undefined
    if (parsed.port !== '' || parsed.username !== '' || parsed.password !== '') return undefined
    const named = gatewayFor(parsed.hostname, gateways)
    return named === undefined ? undefined : httpsUrl(gatewayHost(named.name, named.gateway), parsed.pathname, parsed.search, parsed.hash)
  }
  // Only an address of a scheme an integration claims now, and only while the one in use for it lists a host for its addresses: with none, the scheme is no link another browser follows.
  const claim = BUILTIN_ADDRESSES.claimedSchemes().find((each) => each.scheme === scheme)
  if (claim === undefined) return undefined
  const own = linkGateways(`${scheme}:`)
  if (own === undefined) return undefined
  // A name under a top-level domain the scheme follows is the site of that name, so its link is the name's own; any other name is a label of the integration's own host.
  if (host.includes('.')) {
    const named = claim.followsNames ? gatewayFor(host, gateways) : undefined
    return named === undefined ? undefined : httpsUrl(gatewayHost(named.name, named.gateway), path, query, fragment)
  }
  return linkOf(host, own, path, query, fragment)
}

/** `webLinkFor`, but only when it says something the address does not already: a web page's own address is what Copy link copies. */
export function webLinkDiffering (address: string): string | undefined {
  const link = webLinkFor(address)
  return link === undefined || link === address.trim() ? undefined : link
}
