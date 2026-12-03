// The capabilities a manifest declares by presence alone (`secrets`, `trust`, `fetch`), split out of ./capabilities.ts
// (docs/development/code-guidelines.md Rule 2). Same stance as manifest.ts: THE INPUT IS ADVERSARIAL, every check
// REJECTS rather than repairs, and every rejection reason is developer-facing.

import type { Capabilities, FetchCapability, SecretsCapability, TrustCapability } from '../../contracts/index.js'
import { ownProperty } from '../../broker/policy/own-property.js'
import { describeValue, extraKey, isAny, isRecord, reject } from './manifest.js'

/** The parity guard (scripts/guards/manifest-parity.mjs) reads these lists against the contract's interfaces. */
const SECRETS_CAPABILITY_KEYS: string[] = []
const TRUST_CAPABILITY_KEYS = ['score']
const FETCH_CAPABILITY_KEYS: string[] = []

/** ADR-0033: presence alone is the declaration -- no field to read, only the
 * shape (an object, nothing unrecognised inside it) to check. */
function readSecrets (raw: unknown, path: string): SecretsCapability {
  if (!isRecord(raw)) reject(`${path} must be an object, got ${describeValue(raw)}`)
  const extra = extraKey(raw, SECRETS_CAPABILITY_KEYS)
  if (extra !== null) reject(`${path} has an unrecognised field: ${describeValue(extra)}`)
  return {}
}

/** ADR-0058: `score` is presence-only and `true`, the shape `readSecrets` has with one field to carry; `false` is refused, not read as absent. */
function readTrust (raw: unknown, path: string): TrustCapability {
  if (!isRecord(raw)) reject(`${path} must be an object, got ${describeValue(raw)}`)
  const extra = extraKey(raw, TRUST_CAPABILITY_KEYS)
  if (extra !== null) reject(`${path} has an unrecognised field: ${describeValue(extra)}`)
  const score = ownProperty(raw, 'score', isAny)
  if (score === undefined) return {}
  if (score !== true) reject(`${path}.score must be true, got ${describeValue(score)}`)
  return { score: true }
}

/** `orivon.fetch`: `"fetch": {}` is the whole declaration, read as `secrets` is. Unlike `trust`, an empty object declares something. */
function readFetch (raw: unknown, path: string): FetchCapability {
  if (!isRecord(raw)) reject(`${path} must be an object, got ${describeValue(raw)}`)
  const extra = extraKey(raw, FETCH_CAPABILITY_KEYS)
  if (extra !== null) reject(`${path} has an unrecognised field: ${describeValue(extra)}`)
  return {}
}

type PresenceKey = 'secrets' | 'trust' | 'fetch'

/** One member of `capabilities`, read when the manifest names it. */
function readPresent<K extends PresenceKey> (
  raw: object,
  path: string,
  key: K,
  read: (value: unknown, path: string) => NonNullable<Capabilities[K]>
): { [P in K]?: NonNullable<Capabilities[K]> } {
  const value = ownProperty(raw, key, isAny)
  return value === undefined ? {} : { [key]: read(value, `${path}.${key}`) } as { [P in K]?: NonNullable<Capabilities[K]> }
}

/** The presence-declared members of `capabilities`: `secrets`, `trust` and `fetch`. */
export function readPresenceCapabilities (raw: object, path: string): Pick<Capabilities, PresenceKey> {
  return {
    ...readPresent(raw, path, 'secrets', readSecrets),
    ...readPresent(raw, path, 'trust', readTrust),
    ...readPresent(raw, path, 'fetch', readFetch)
  }
}
