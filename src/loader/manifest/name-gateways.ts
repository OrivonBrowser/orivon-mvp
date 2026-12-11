// The `gateways` member of a name resolver and of a protocol integration (contracts/name-gateways.ts carries the meaning of each): read into exactly the members the
// contract names. This is the form only. Whether a host may be declared (a public suffix, or another integration's) is the install's to decide
// (src/main/integrations/gateway-claims.ts, link-gateway-refusal.ts), so a refusal there reads in words and none of its limits is restated here.
import type { Fields } from './integration-values.js'
import { describeValue, reject } from './manifest.js'
import { listOf, strict, text } from './name-call-contracts.js'

/** The parity guard (scripts/guards/manifest-parity.mjs) reads this list against `contracts/name-gateways.ts`. */
export const NAME_GATEWAY_KEYS = ['host', 'namespace']

/** The most gateways one resolver or one protocol lists. */
const MAX_GATEWAYS = 4
const MAX_HOST = 253
/** A resolver's namespace: a dot and a label. */
const ENDING = /^\.[a-z0-9-]{1,63}$/
/** A protocol's namespace, whose scheme is then held to the integration's own: lower-case letters and digits and a colon. */
const SCHEME_AND_COLON = /^[a-z0-9]{1,31}:$/
/** Lower-case ASCII labels of 1-63 letters, digits and inner hyphens, two or more, the last not all digits (an address is no host). */
const HOST = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?![0-9]+$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/

/** The gateway at `at` with its host read and its namespace left to `readNamespace`, which says what the namespace may be. */
function readGateway (value: unknown, at: string, readNamespace: (declared: Fields) => string): Fields {
  const declared = strict(value, at, NAME_GATEWAY_KEYS)
  const host = text(declared, at, 'host', HOST, 'lower-case ASCII of two labels or more, with no scheme, port or path')
  if (host.length > MAX_HOST) reject(`${at}.host is longer than a host can be, ${String(MAX_HOST)} characters`)
  return { host, namespace: readNamespace(declared) }
}

/** The list at `path`.gateways, each entry read by `readNamespace(declared, at)`, or undefined when the entry declares none. An empty list is refused: omit the member instead. */
function readGateways (raw: Fields, path: string, readNamespace: (declared: Fields, at: string) => string): readonly Fields[] | undefined {
  const list = listOf(raw, path, 'gateways', MAX_GATEWAYS, false)
  if (list === undefined) return undefined
  if (list.length === 0) reject(`${path}.gateways must not be empty when present -- omit the field instead`)
  const read = list.map((entry, index) => {
    const at = `${path}.gateways[${String(index)}]`
    return readGateway(entry, at, (declared) => readNamespace(declared, at))
  })
  const seen = new Set<string>()
  for (const gateway of read) {
    const host = gateway['host'] as string
    if (seen.has(host)) reject(`${path}.gateways lists ${host} twice`)
    seen.add(host)
  }
  return read
}

/** The gateways of the name resolver at `path`, whose own namespaces are `namespaces`, or undefined when it declares none. */
export function readNameGateways (raw: Fields, path: string, namespaces: readonly string[]): readonly Fields[] | undefined {
  return readGateways(raw, path, (declared, at) => {
    const namespace = text(declared, at, 'namespace', ENDING, 'a dot and a lower-case label such as ".sol", never "*"')
    if (!namespaces.includes(namespace)) reject(`${at}.namespace must be one of the resolver's own namespaces, got ${describeValue(namespace)}`)
    return namespace
  })
}

/** The link gateways of the protocol integration at `path`, whose own schemes are `schemes`, or undefined when it declares none: each namespace is `<scheme>:` of one of them. */
export function readProtocolGateways (raw: Fields, path: string, schemes: readonly string[]): readonly Fields[] | undefined {
  return readGateways(raw, path, (declared, at) => {
    const namespace = text(declared, at, 'namespace', SCHEME_AND_COLON, 'a lower-case scheme and a colon such as "web3:"')
    if (!schemes.includes(namespace.slice(0, -1))) reject(`${at}.namespace must be \`<scheme>:\` of one of the integration's own schemes, got ${describeValue(namespace)}`)
    return namespace
  })
}
