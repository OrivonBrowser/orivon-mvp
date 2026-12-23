// The words for a `resources` grant: what a site says it needs above what any site may use without asking.
import type { Pattern } from '../../contracts/index.js'
import { parseResourcePattern, type ResourceMember } from '../../broker/policy/resource-pattern.js'
import type { CapabilityGrantSummary } from './grant-prompt-connect.js'
import { WARNING_MARK } from './grant-prompt-connect.js'

const MIB = 1024 * 1024
const GIB = 1024 * MIB

/** Rounded up, so a person is never told less than the app asked for. */
function size (bytes: number): string {
  const [unit, name] = bytes >= GIB ? [GIB, 'GB'] : [MIB, 'MB']
  return `${(Math.ceil(bytes / unit * 10) / 10).toLocaleString('en-US')} ${name}`
}

const PHRASES: Readonly<Record<ResourceMember, (count: number) => string>> = {
  openFiles: (count) => `${count.toLocaleString('en-US')} open files`,
  programs: (count) => `${count.toLocaleString('en-US')} programs`,
  threads: (count) => `${count.toLocaleString('en-US')} threads`,
  sharedMemoryBytes: (count) => `${size(count)} of shared memory`
}

function list (items: readonly string[]): string {
  return items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1) ?? ''}`
}

export function describeResourcesGrant (patterns: readonly Pattern[]): CapabilityGrantSummary {
  const phrases = patterns.flatMap((pattern) => {
    const parsed = parseResourcePattern(pattern)
    return parsed === null ? [] : [PHRASES[parsed.member](parsed.count)]
  })
  // A record that names no number (hand-edited) still says what the grant is, and still warns.
  const upTo = phrases.length === 0 ? '' : `: up to ${list(phrases)} at once`
  return {
    warning: true,
    message: `${WARNING_MARK}Use a lot of this computer${upTo}`,
    explanation: 'This can slow down or stop other programs.'
  }
}
