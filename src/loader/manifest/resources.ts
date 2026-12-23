// `capabilities.resources`: any positive whole number per member, no ceiling (contracts/manifest.ts's
// `ResourcesCapability`). Which of them ask for anything is policy/resource-pattern.ts's question, not this file's.
import type { ResourcesCapability } from '../../contracts/index.js'
import { RESOURCE_MEMBERS } from '../../broker/policy/resource-pattern.js'
import { ownProperty } from '../../broker/policy/own-property.js'
import { describeValue, extraKey, isAny, isRecord, reject } from './manifest.js'

export function readResources (raw: unknown, path: string): ResourcesCapability {
  if (!isRecord(raw)) reject(`${path} must be an object, got ${describeValue(raw)}`)
  const extra = extraKey(raw, [...RESOURCE_MEMBERS])
  if (extra !== null) reject(`${path} has an unrecognised field: ${describeValue(extra)}`)

  const result: Record<string, number> = {}
  for (const member of RESOURCE_MEMBERS) {
    const value = ownProperty(raw, member, isAny)
    if (value === undefined) continue
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) {
      reject(`${path}.${member} must be a positive whole number, got ${describeValue(value)}`)
    }
    result[member] = value
  }
  return result
}
