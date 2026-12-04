// The https address any browser opens for what the address bar shows: `ipfs://name.eth/x` is not a link another
// browser follows, `https://name.eth.limo/x` is, once a gateway of its namespace is in force. Pure string work; an address
// with no such form has none, and the caller offers no item for it rather than a link that goes somewhere else.
import type { NameGateway } from '../../contracts/index.js'
import { BUILTIN_ADDRESSES } from '../../protocols/builtin.js'
import { canonicalCid, canonicalKey } from '../../protocols/ipfs/names.js'
import { ADDRESS_SUFFIX } from '../../protocols/protocol.js'
import { dnsName } from '../../protocols/resolution/dns-name.js'
import { GATEWAY_TABLE } from '../name-gateways/gateway-table.js'

const ADDRESS = /^([A-Za-z][A-Za-z0-9+.-]*):\/\/([^/?#]*)([^?#]*)(\?[^#]*)?(#.*)?$/
const CONTROL_OR_SPACE = /[\s\u0000-\u001f\u007f]/
/** A name with no scheme and the path after it, which is how the bar writes a top-level-domain name nothing is known about: at least two labels, no port and no user. */
const BARE_NAME = /^[^\s/?#:@]+(?:\.[^\s/?#:@]+)+(?:[/?#]|$)/
/** A label of a host: what a subdomain gateway can carry, so a longer CID or key has no such link. */
const MAX_LABEL = 63

/** The menu wording: it names what the link does for a reader elsewhere, and claims nothing about how it was checked. */
export const WEB_LINK_LABEL = 'Copy web link (opens in any browser)'

const IPFS_GATEWAY = 'ipfs.dweb.link'
const IPNS_GATEWAY = 'ipns.dweb.link'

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

/** The CID a subdomain carries: CIDv1 in lowercase base32 (a CIDv0 converted, an uppercase spelling lowered), at most one label long. */
function cidLabel (name: string): string | undefined {
  const cid = canonicalCid(name) ?? (name.startsWith('B') ? canonicalCid(name.toLowerCase()) : undefined)
  return cid !== undefined && cid.length <= MAX_LABEL && cid === cid.toLowerCase() ? cid : undefined
}

/** An IPNS key as a CIDv1 libp2p-key in base36, which fits one label when it is a 256-bit key. */
function keyLabel (name: string): string | undefined {
  if (!/^[A-Za-z0-9]+$/.test(name)) return undefined
  const key = canonicalKey(name)
  return key !== undefined && key.length <= MAX_LABEL ? key : undefined
}

/** The link of a bare name read as the `https` address it opens: only a name with a gateway has one, since another name opens nowhere but in Orivon. */
function webLinkOfBareName (text: string, gateways: (namespace: string) => NameGateway | undefined): string | undefined {
  const link = webLinkFor(`https://${text}`, gateways)
  return link === `https://${text}` ? undefined : link
}

/**
 * The https address that opens `address` in any browser, or undefined when it has none: a name through the first gateway in force for its
 * namespace (`gateways`, the table's by default), an IPFS or IPNS content address through `dweb.link`, and a web address as it is. Orivon's own
 * pages, `file:`, other schemes, a DNSLink domain, a name of a namespace with no gateway and a name or CID that cannot be one host label have none.
 */
export function webLinkFor (address: string, gateways: (namespace: string) => NameGateway | undefined = GATEWAY_TABLE.firstFor): string | undefined {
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
  if (scheme !== 'ipfs' && scheme !== 'ipns') return undefined
  const named = gatewayFor(host, gateways)
  if (named !== undefined) return httpsUrl(gatewayHost(named.name, named.gateway), path, query, fragment)
  if (host.includes('.')) return undefined
  const label = scheme === 'ipfs' ? cidLabel(host) : keyLabel(host)
  return label === undefined ? undefined : httpsUrl(`${label}.${scheme === 'ipfs' ? IPFS_GATEWAY : IPNS_GATEWAY}`, path, query, fragment)
}

/** `webLinkFor`, but only when it says something the address does not already: a web page's own address is what Copy link copies. */
export function webLinkDiffering (address: string): string | undefined {
  const link = webLinkFor(address)
  return link === undefined || link === address.trim() ? undefined : link
}
