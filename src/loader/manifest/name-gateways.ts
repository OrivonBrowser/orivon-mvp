// The `gateways` member of a name resolver (contracts/name-gateways.ts carries the meaning): read into exactly the members the contract names.
// This is the form only. Whether a host may be declared (a public suffix, or another integration's) is the install's to decide
// (src/main/integrations/gateway-claims.ts), so a refusal there reads in words and none of its limits is restated here.
import type { Fields } from './integration-values.js'
import { describeValue, reject } from './manifest.js'
import { listOf, strict, text } from './name-call-contracts.js'

/** The parity guard (scripts/guards/manifest-parity.mjs) reads this list against `contracts/name-gateways.ts`. */
export const NAME_GATEWAY_KEYS = ['host', 'namespace']

/** The most gateways one resolver lists. */
const MAX_GATEWAYS = 4
const MAX_HOST = 253
const ENDING = /^\.[a-z0-9-]{1,63}$/
/** Lower-case ASCII labels of 1-63 letters, digits and inner hyphens, two or more, the last not all digits (an address is no host). */
const HOST = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?![0-9]+$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/

function readGateway (value: unknown, at: string, namespaces: readonly string[]): Fields {
  const declared = strict(value, at, NAME_GATEWAY_KEYS)
  const host = text(declared, at, 'host', HOST, 'lower-case ASCII of two labels or more, with no scheme, port or path')
  if (host.length > MAX_HOST) reject(`${at}.host is longer than a host can be, ${String(MAX_HOST)} characters`)
  const namespace = text(declared, at, 'namespace', ENDING, 'a dot and a lower-case label such as ".sol", never "*"')
  if (!namespaces.includes(namespace)) reject(`${at}.namespace must be one of the resolver's own namespaces, got ${describeValue(namespace)}`)
  return { host, namespace }
}

/** The gateways of the entry at `path`, whose own namespaces are `namespaces`, or undefined when it declares none. An empty list is refused: omit the member instead. */
export function readNameGateways (raw: Fields, path: string, namespaces: readonly string[]): readonly Fields[] | undefined {
  const list = listOf(raw, path, 'gateways', MAX_GATEWAYS, false)
  if (list === undefined) return undefined
  if (list.length === 0) reject(`${path}.gateways must not be empty when present -- omit the field instead`)
  const read = list.map((entry, index) => readGateway(entry, `${path}.gateways[${String(index)}]`, namespaces))
  const seen = new Set<string>()
  for (const gateway of read) {
    const host = gateway['host'] as string
    if (seen.has(host)) reject(`${path}.gateways lists ${host} twice`)
    seen.add(host)
  }
  return read
}
