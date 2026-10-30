// Which rows of an update's question the person already allows in full, so the question can mark them and the new row
// stands out (`describeCapabilityPrompt`'s `held`). A row is marked only when nothing about it changes: the patterns
// the person holds cover the ones asked, and no limit the patterns cannot show (a quota, a curve, a socket count) grew.
// When the manifest in force cannot be read that last fact is unknown, and no row is marked.

import { widensInvisibleLimits } from '../../broker/policy/manifest-patterns.js'
import { patternSetFromGrants, widensAuthority } from '../../broker/policy/update.js'
import type { PatternSet } from '../../broker/policy/update.js'
import type { Broker } from '../../broker/broker-contracts.js'
import type { Capabilities, CapabilityKind, Manifest } from '../../contracts/index.js'

/** The kinds of `asked` that `granted` covers in full, none at all when a limit grew from `previous` to `next`. */
export function heldInFull (granted: PatternSet, previous: Capabilities | undefined, next: Capabilities, asked: PatternSet): readonly CapabilityKind[] {
  if (previous === undefined || widensInvisibleLimits(previous, next)) return []
  // Every key here was set by patternSetFromCapabilities itself, so this cast trusts nothing untrusted.
  return (Object.keys(asked) as readonly CapabilityKind[]).filter((kind) => Object.hasOwn(granted, kind) && !widensAuthority(granted, { [kind]: asked[kind] }))
}

/** `heldInFull` for the grants and the manifest `broker` holds for `origin` now; a read that fails marks nothing. */
export async function heldKinds (broker: Broker, origin: string, next: Manifest, asked: PatternSet): Promise<readonly CapabilityKind[]> {
  try {
    const [grants, previous] = await Promise.all([broker.app.grants(origin), broker.app.manifest(origin)])
    return heldInFull(patternSetFromGrants(grants), previous.capabilities, next.capabilities, asked)
  } catch {
    return []
  }
}
