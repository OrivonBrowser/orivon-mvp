// `capabilities.integrations` and `capabilities.install`: the two declarations that let a page read the browser's own facts, split out of
// ./capabilities.ts (docs/development/code-guidelines.md Rule 2). Same stance as manifest.ts: THE INPUT IS ADVERSARIAL, every check REJECTS
// rather than repairs, and every rejection reason is developer-facing.

import type { InstallCapability, IntegrationsCapability } from '../../contracts/index.js'
import { ownProperty } from '../../broker/policy/own-property.js'
import { describeValue, extraKey, isAny, isRecord, reject } from './manifest.js'

/** The parity guard (scripts/check-manifest-parity.mjs) reads these lists against the contract's `IntegrationsCapability` and `InstallCapability`. */
const INTEGRATIONS_CAPABILITY_KEYS = ['list'] as const
const INSTALL_CAPABILITY_KEYS = ['id'] as const

/** The block's one flag, as `readTrust` reads `score`: `true` asks, an empty block asks for nothing, and any other value is refused, not read as absent. */
function readFlag (raw: unknown, path: string, keys: readonly [string]): { [flag: string]: true } {
  const [flag] = keys
  if (!isRecord(raw)) reject(`${path} must be an object, got ${describeValue(raw)}`)
  const extra = extraKey(raw, keys)
  if (extra !== null) reject(`${path} has an unrecognised field: ${describeValue(extra)}`)
  const value = ownProperty(raw, flag, isAny)
  if (value === undefined) return {}
  if (value !== true) reject(`${path}.${flag} must be true, got ${describeValue(value)}`)
  return { [flag]: true }
}

/** The members of `capabilities` this file reads, from the whole block: each one only when the manifest names it. */
export function readBrowserReads (capabilities: Record<string, unknown>, path: string): { integrations?: IntegrationsCapability, install?: InstallCapability } {
  const result: { integrations?: IntegrationsCapability, install?: InstallCapability } = {}
  const integrations = ownProperty(capabilities, 'integrations', isAny)
  const install = ownProperty(capabilities, 'install', isAny)
  if (integrations !== undefined) result.integrations = readFlag(integrations, `${path}.integrations`, INTEGRATIONS_CAPABILITY_KEYS)
  if (install !== undefined) result.install = readFlag(install, `${path}.install`, INSTALL_CAPABILITY_KEYS)
  return result
}
