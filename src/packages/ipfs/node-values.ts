// The values of the IPFS node that the package keeps for the person (whether it may ask a lookup service, the relay a published site is reached through, whether published sites stay announced), the
// rules for what each takes, and how a file of them reads. Plain, so the node's page, which keeps them in its own storage, and the package's main side, which keeps the page's last word of them, hold one definition.
import { MAX_RELAY_ADDRESS, isEmptyOrRelayAddress } from '../../protocols/ipfs-node/relay.js'

/** What a change of one of the node's settings is called on the package's page and in the page's channel and reports. */
export type NodeSetting = 'lookupService' | 'relay' | 'announce'

export interface NodeValues {
  readonly lookupService: boolean
  readonly publishRelay: string
  readonly keepAnnounced: boolean
}

export type NodeValueKey = keyof NodeValues

export const NODE_DEFAULTS: NodeValues = { lookupService: true, publishRelay: '', keepAnnounced: true }

/** The value each change names, as core words it. */
export const KEY_OF: Readonly<Record<NodeSetting, NodeValueKey>> = { lookupService: 'lookupService', relay: 'publishRelay', announce: 'keepAnnounced' }

export const NODE_VALUE_KEYS: readonly NodeValueKey[] = ['lookupService', 'publishRelay', 'keepAnnounced']
export const FILE_VERSION = 1

/** Whether `value` is one `key` takes: a switch is a boolean, the relay is empty or a relay address. */
export function acceptable (key: NodeValueKey, value: unknown): boolean {
  if (key === 'publishRelay') return typeof value === 'string' && value.length <= MAX_RELAY_ADDRESS && isEmptyOrRelayAddress(value)
  return typeof value === 'boolean'
}

/** The values a file's text holds, each one it can take; a file that is not this one's reads as none. */
export function valuesOfFile (text: string | undefined): Partial<Record<NodeValueKey, boolean | string>> {
  if (text === undefined) return {}
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return {}
  }
  const { version, values } = (parsed ?? {}) as { version?: unknown, values?: unknown }
  if (version !== FILE_VERSION || typeof values !== 'object' || values === null) return {}
  const held: Partial<Record<NodeValueKey, boolean | string>> = {}
  for (const key of NODE_VALUE_KEYS) {
    const value = (values as Record<string, unknown>)[key]
    if (acceptable(key, value)) held[key] = value as boolean | string
  }
  return held
}
