import { stringToHex } from 'viem'
import type { Hex } from 'viem'
import { namehash, normalize } from 'viem/ens'
import { ResolutionError } from '../../../protocols/resolution/records.js'

export const NAMESPACE = 'og'

/** The longest root label: the registry key holds 32 bytes. */
export const MAX_LABEL_BYTES = 32

/** The longest label of a sub-name, the most labels a name has before `.og`, and the longest name, `.og` included: what the OG.LIMO wrapper creates. */
export const MAX_SUB_LABEL_BYTES = 63
export const MAX_LABELS = 8
export const MAX_NAME_BYTES = 255

/** A URL host: already lowercase ASCII, as the URL parser leaves it. */
const ASCII_HOST = /^[\x21-\x7e]+$/

/** A label of a name with sub-names, as the OG.LIMO wrapper takes one. */
const SUB_LABEL = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/

/** A `.og` host read as a name. */
export interface OgName {
  /** The last label before `.og`: the Linagee registry key. */
  readonly root: string
  /** The labels before the root, the leftmost first; none for a name of the registry. */
  readonly subs: readonly string[]
  /** The full name, `.og` included. */
  readonly name: string
  /** The name without `.og`: what a lookup and the census file it under. */
  readonly path: string
}

/**
 * The key a label is filed under in the registry, the resolver and the wrapper: its UTF-8 bytes, then zeros.
 * @param label a label of a host `ogNameFromHost` took
 */
export function keyOf (label: string): Hex {
  return `0x${stringToHex(label).slice(2).padEnd(64, '0')}`
}

/**
 * The node a name is filed under in the OG.LIMO wrapper and the OG Resolver: the ENS namehash of the full name.
 * @param path a name without `.og`
 */
export const nodeOf = (path: string): Hex => namehash(`${path}.${NAMESPACE}`)

/** The one label of a registry name, held to ENSIP-15 form: the registry takes any bytes, so one spelling per name, and none a lookalike can stand in for. */
function registryLabel (host: string, label: string): void {
  if (label.startsWith('xn--')) throw new ResolutionError('invalid-name', `${host} is an internationalised name in punycode form, which this build does not resolve`)
  if (label.length > MAX_LABEL_BYTES) throw new ResolutionError('invalid-name', `${host} is longer than the ${String(MAX_LABEL_BYTES)} bytes a .${NAMESPACE} name holds`)
  let normalised: string
  try {
    normalised = normalize(label)
  } catch (error) {
    throw new ResolutionError('invalid-name', `${host} is not a valid name: ${error instanceof Error ? error.message : String(error)}`)
  }
  if (normalised !== label) throw new ResolutionError('invalid-name', `${host} is not in ENS normal form (${normalised})`)
}

/** Each label of a name that has sub-names: the root is the registry key, and no label is punycode. */
function subNameLabels (host: string, labels: readonly string[]): void {
  if (labels.length > MAX_LABELS) throw new ResolutionError('invalid-name', `${host} has more than the ${String(MAX_LABELS)} labels a .${NAMESPACE} name holds`)
  labels.forEach((label, index) => {
    const limit = index === labels.length - 1 ? MAX_LABEL_BYTES : MAX_SUB_LABEL_BYTES
    if (!SUB_LABEL.test(label) || label.startsWith('xn--') || label.length > limit) throw new ResolutionError('invalid-name', `${host} is not a .${NAMESPACE} name: "${label}" is no label of one`)
  })
  if (`${labels.join('.')}.${NAMESPACE}`.length > MAX_NAME_BYTES) throw new ResolutionError('invalid-name', `${host} is longer than the ${String(MAX_NAME_BYTES)} bytes a .${NAMESPACE} name holds`)
}

/** The name of a `.og` host, refused before any request when there is none. */
export function ogNameFromHost (host: string): OgName {
  const trimmed = host.endsWith('.') ? host.slice(0, -1) : host
  if (!ASCII_HOST.test(trimmed)) throw new ResolutionError('invalid-name', `${host} is not a URL host`)
  const labels = trimmed.split('.')
  if (labels.pop() !== NAMESPACE) throw new ResolutionError('invalid-name', `${host} is not a .${NAMESPACE} name`)
  const root = labels.at(-1)
  if (root === undefined || root === '') throw new ResolutionError('invalid-name', `${host} has no name before .${NAMESPACE}`)
  if (labels.length === 1) registryLabel(host, root)
  else subNameLabels(host, labels)
  const path = labels.join('.')
  return { root, subs: labels.slice(0, -1), name: `${path}.${NAMESPACE}`, path }
}
