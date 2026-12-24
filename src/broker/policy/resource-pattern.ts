// The canonical strings a `resources` grant holds (contracts/manifest.ts's `ResourcesCapability`): `<member>:<number>`
// for each member above its safe value, in one fixed order. Pure, and in policy/ because the manifest side writes
// them and the broker, the update check and the grant prompt read them back.
import { LIMITS } from '../../contracts/index.js'
import type { Pattern, ResourcesCapability } from '../../contracts/index.js'

export type ResourceMember = keyof ResourcesCapability

/** The order a grant's patterns are written in, and the order a person reads them in. */
export const RESOURCE_MEMBERS: readonly ResourceMember[] = ['openFiles', 'programs', 'threads', 'sharedMemoryBytes']

const PATTERN = /^(openFiles|programs|threads|sharedMemoryBytes):([1-9][0-9]*)$/

/** Only what is above its safe value: an empty result means the declaration asks for nothing. */
export function resourcesToPatterns (declared: ResourcesCapability): readonly Pattern[] {
  return RESOURCE_MEMBERS.flatMap((member) => {
    const count = declared[member]
    return count !== undefined && count > LIMITS.undeclaredResources[member] ? [`${member}:${String(count)}`] : []
  })
}

/** Anything that is not exactly a canonical string above its safe value is null: a ledger line that is not understood grants nothing. */
export function parseResourcePattern (pattern: Pattern): { readonly member: ResourceMember, readonly count: number } | null {
  const match = PATTERN.exec(pattern)
  if (match === null) return null
  const member = match[1] as ResourceMember
  const count = Number(match[2])
  if (!Number.isSafeInteger(count) || count <= LIMITS.undeclaredResources[member]) return null
  return { member, count }
}

/** How many of `member` an origin holding `patterns` may use: the granted number, else the safe value. */
export function resourceAllowance (patterns: readonly Pattern[] | undefined, member: ResourceMember): number {
  for (const pattern of patterns ?? []) {
    const parsed = parseResourcePattern(pattern)
    if (parsed?.member === member) return parsed.count
  }
  return LIMITS.undeclaredResources[member]
}

/** Whether the number `granted` holds for a member is at least the one `requested` asks for. */
export function resourceCovers (granted: Pattern, requested: Pattern): boolean {
  const from = parseResourcePattern(granted)
  const to = parseResourcePattern(requested)
  return from !== null && to !== null && from.member === to.member && to.count <= from.count
}
