// `capabilities.resources`: any positive whole number per member, no ceiling (contracts/manifest.ts's
// `ResourcesCapability`). Which of them ask for anything is policy/resource-pattern.ts's question, not this file's.
import type { ResourcesCapability } from '../../contracts/index.js'
import { ownProperty } from '../../broker/policy/own-property.js'
import { describeValue, extraKey, isAny, isRecord, reject } from './manifest.js'

/** `ResourcesCapability`'s fields. */
const RESOURCES_KEYS = ['openFiles', 'programs', 'threads', 'sharedMemoryBytes']

export function readResources (raw: unknown, path: string): ResourcesCapability {
  if (!isRecord(raw)) reject(`${path} must be an object, got ${describeValue(raw)}`)
  const extra = extraKey(raw, RESOURCES_KEYS)
  if (extra !== null) reject(`${path} has an unrecognised field: ${describeValue(extra)}`)

  const result: Record<string, number> = {}
  for (const member of RESOURCES_KEYS) {
    const value = ownProperty(raw, member, isAny)
    if (value === undefined) continue
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) {
      reject(`${path}.${member} must be a positive whole number, got ${describeValue(value)}`)
    }
    result[member] = value
  }
  return result
}
