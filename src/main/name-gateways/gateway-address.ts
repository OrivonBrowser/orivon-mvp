// Which web addresses are a name gateway's copy of a name, and the address of the name each stands for: `<labels>.<host>` of a gateway
// `{ host, namespace }` stands for `<labels><namespace>`. Pure -- no `electron`; the redirect itself is ./gateway-redirect.ts.
import type { NameGateway } from '../../contracts/index.js'
import { BUILTIN_ADDRESSES } from '../../protocols/builtin.js'
import { dnsName } from '../../protocols/resolution/dns-name.js'

/** Hosts under a gateway that are the gateway's own services, never a name: `www` is its site and `dns` its DNS-over-HTTPS endpoint. */
const GATEWAY_SERVICE_LABELS: readonly string[] = ['www', 'dns']

/** The gateway `parsed` sits under, over http or https, the one with the longest host when two fit; undefined for any other address. */
function gatewayOf (parsed: URL, gateways: readonly NameGateway[]): NameGateway | undefined {
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return undefined
  let found: NameGateway | undefined
  for (const candidate of gateways) {
    if (parsed.hostname.endsWith(`.${candidate.host}`) && (found === undefined || candidate.host.length > found.host.length)) found = candidate
  }
  return found
}

/** Whether `url` is an http or https address under one of `gateways`: the web-request handler's own test, so it runs for gateway hosts alone even once another handler widens the shared URL filter. */
export function isGatewayAddress (url: string, gateways: readonly NameGateway[]): boolean {
  try {
    return gatewayOf(new URL(url), gateways) !== undefined
  } catch {
    return false
  }
}

/**
 * The address of the name a gateway address stands for, with its path, query and fragment kept; undefined for anything else. The scheme is
 * `https:`, or `http:` for a developer-mode name (`isDevName`). The name is one the browser serves in the gateway's namespace, and it never
 * ends in a gateway host (a name is not a web address under one), so a redirect cannot loop.
 */
export function gatewayTarget (url: string, gateways: readonly NameGateway[], isDevName: (name: string) => boolean): string | undefined {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return undefined
  }
  const gateway = gatewayOf(parsed, gateways)
  if (gateway === undefined || parsed.port !== '') return undefined
  const labels = parsed.hostname.slice(0, -(gateway.host.length + 1))
  if (labels === '' || GATEWAY_SERVICE_LABELS.includes(labels)) return undefined
  const name = dnsName(`${labels}${gateway.namespace}`)
  if (name === undefined || name.split('.').some((label) => label.startsWith('xn--'))) return undefined
  if (BUILTIN_ADDRESSES.servedName(name)?.namespace !== gateway.namespace) return undefined
  if (gatewayOf(new URL(`https://${name}/`), gateways) !== undefined) return undefined
  parsed.protocol = isDevName(name) ? 'http:' : 'https:'
  parsed.hostname = name
  parsed.username = ''
  parsed.password = ''
  parsed.port = ''
  return parsed.toString()
}
