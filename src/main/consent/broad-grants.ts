// Which grants a person is asked about again when a site they gave them while its files were checked loads from a server
// that cannot be checked, and the name that says a person already confirmed one. Pure: no I/O, no Electron.
import { createHash } from 'node:crypto'
import type { CapabilityKind, Pattern } from '../../contracts/index.js'
import { describeCapabilityGrant } from './grant-prompt-capability.js'

/** Kinds whose wording carries no warning, yet that reach what the person keeps or is: a key, an identity, a device. */
const BROAD_WITHOUT_WARNING: ReadonlySet<CapabilityKind> = new Set(['secrets', 'id', 'devices.hid'])

/** The longest key written out in full; a longer one is named by a digest of its patterns. */
const MAX_READABLE_KEY = 256

/**
 * Whether the grant counts as high risk. Provisional: a numeric risk would be the question, but this build has none, so a
 * grant is broad when its wording warns or its kind is one of those listed. This one body is what a risk table replaces.
 * Throws for a kind with no wording yet (`describeCapabilityGrant`'s), which no live grant has.
 */
export function isBroadGrant (capability: CapabilityKind, patterns: readonly Pattern[]): boolean {
  return BROAD_WITHOUT_WARNING.has(capability) || describeCapabilityGrant(capability, patterns).warning
}

/** Names a grant for confirmation: its kind and its patterns, sorted and each once, so the same grant has the same name whatever order a manifest listed it in. */
export function grantKey (capability: CapabilityKind, patterns: readonly Pattern[]): string {
  const canonical = JSON.stringify([...new Set(patterns)].sort())
  const readable = `${capability}:${canonical}`
  return readable.length <= MAX_READABLE_KEY ? readable : `${capability}:sha256-${createHash('sha256').update(canonical).digest('hex')}`
}
