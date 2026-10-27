// What main remembers about the partitions it names for a principal's code (`codePartition`, verifier-requests.ts): a generation
// per principal, which Delete raises so that what the IPFS node cached under the old name can no longer be asked for, and the
// principals that asked the node to keep something, the only ones whose pins Delete has to let go of. Both are cleared with the
// partition salt, because clearing cached data deletes the node's database.

import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomic } from '../../broker/adapters/atomic-write.js'
import { parsePrincipal } from '../../broker/policy/principal.js'
import type { HostReplies } from '../../protocols/verifier-host/protocol.js'

/** Generations kept at once, the oldest raised dropped first: what a dropped one gives back is blocks the node cached, never a pin, which Delete lets go of first. */
export const MAX_RETIRED_PARTITIONS = 4096
/** Principals recorded as having asked the node to keep something. Each needed a store grant from the person; the oldest is dropped past this. */
export const MAX_KEEPING_PRINCIPALS = 4096
/** The longest principal the host admits at generation 0 (its partition names are 200 characters, `code:` included). One of more than 185 is refused once Delete has named its partition anew, which refuses a keep and never mixes two names up. */
const MAX_PRINCIPAL = 195
const KEY = /^[0-9a-f]{64}$/
const MAX_GENERATION = 1_000_000_000

interface State {
  readonly generations: Map<string, number>
  readonly kept: Set<string>
}

/** Whether a principal is one whose code Delete can forget: a site, or an integration a site offers. */
function isKeeper (principal: string): boolean {
  if (principal.length > MAX_PRINCIPAL) return false
  const parsed = parsePrincipal(principal)
  return parsed !== null && parsed.kind !== 'internal'
}

/** The origin a principal runs for, or undefined for one that is neither a site nor an integration. */
function originOfKeeper (principal: string): string | undefined {
  const parsed = parsePrincipal(principal)
  return parsed === null || parsed.kind === 'internal' ? undefined : parsed.origin
}

export class CodePartitions {
  private state: State | undefined
  private salted: string | undefined
  private readonly path: string

  /** @param salt the partition salt (`VerifierStore.partitionSalt`); the generations are keyed by a hash made with it, so the file is not a list of the sites deleted */
  constructor (private readonly dir: string, private readonly salt: () => string) {
    this.path = join(dir, 'code-partitions.json')
  }

  /** How many times the principal's partition has been retired: 0 until then, which names the partition as it was named before generations existed. */
  generationOf (principal: string): number {
    const key = this.keyOf(principal)
    return this.loaded().generations.get(key) ?? 0
  }

  /**
   * Records that the principal asked the node to keep something, before the ask is sent: an ask that times out can still land
   * in the node. Throws when the record cannot be written, so a keep that Delete could not find again is never started.
   */
  noteKept (principal: string): void {
    if (!isKeeper(principal)) return
    const { kept } = this.loaded()
    if (kept.has(principal)) return
    kept.add(principal)
    for (const oldest of kept) {
      if (kept.size <= MAX_KEEPING_PRINCIPALS) break
      kept.delete(oldest)
    }
    this.save()
  }

  /** Whether the principal has asked the node to keep something since the record was last emptied or the principal retired. */
  hasKept (principal: string): boolean {
    return this.loaded().kept.has(principal)
  }

  /** The principals that run for `origin` and whose files Delete forgets: the site's own, and each integration of it that asked the node to keep something. */
  principalsOf (origin: string): string[] {
    return [origin, ...[...this.loaded().kept].filter((principal) => principal !== origin && originOfKeeper(principal) === origin)]
  }

  /** Names the principal's partition anew, so what the node cached under the old name is out of reach, and forgets that it kept anything. Throws when that cannot be written. */
  retire (principal: string): void {
    const key = this.keyOf(principal)
    const { generations, kept } = this.loaded()
    const next = Math.min((generations.get(key) ?? 0) + 1, MAX_GENERATION)
    generations.delete(key)
    generations.set(key, next)
    for (const oldest of generations.keys()) {
      if (generations.size <= MAX_RETIRED_PARTITIONS) break
      generations.delete(oldest)
    }
    kept.delete(principal)
    this.save()
  }

  /** Forgets everything, in memory and on disk: the node's database is gone, and so is everything these name. */
  clear (): void {
    this.state = { generations: new Map(), kept: new Set() }
    this.salted = undefined
    rmSync(this.path, { force: true })
  }

  private keyOf (principal: string): string {
    this.salted ??= this.salt()
    return createHash('sha256').update(`orivon-code-partition\0${this.salted}\0${principal}`).digest('hex')
  }

  private loaded (): State {
    this.state ??= this.fromDisk()
    return this.state
  }

  private fromDisk (): State {
    let stored: unknown
    try {
      stored = JSON.parse(readFileSync(this.path, 'utf8'))
    } catch {
      return { generations: new Map(), kept: new Set() }
    }
    const { generations, kept } = (typeof stored === 'object' && stored !== null ? stored : {}) as { generations?: unknown, kept?: unknown }
    const numbered = typeof generations === 'object' && generations !== null ? Object.entries(generations) : []
    const named = Array.isArray(kept) ? kept : []
    return {
      generations: new Map(numbered.filter((entry): entry is [string, number] => KEY.test(entry[0]) && Number.isSafeInteger(entry[1]) && entry[1] >= 1 && entry[1] <= MAX_GENERATION).slice(-MAX_RETIRED_PARTITIONS)),
      kept: new Set(named.filter((principal): principal is string => typeof principal === 'string' && isKeeper(principal)).slice(-MAX_KEEPING_PRINCIPALS))
    }
  }

  private save (): void {
    const { generations, kept } = this.loaded()
    mkdirSync(this.dir, { recursive: true })
    writeFileAtomic(this.path, JSON.stringify({ generations: Object.fromEntries(generations), kept: [...kept] }))
  }
}

/** The most a round of the node's list is waited for, and each let-go of a pin. Both stay on this computer. */
const CALL_DEADLINE_MS = 30_000
/** One list holds at most 1000 pins, so this many rounds let go of far more than a store can hold. */
const MAX_ROUNDS = 20

export interface CodeFilesDeps {
  readonly partitions: () => CodePartitions
  readonly pins: (principal: string, deadlineMs: number) => Promise<HostReplies['ipfs-pins']>
  readonly unpin: (principal: string, cid: string, deadlineMs: number) => Promise<HostReplies['ipfs-pin']>
}

/** Lets go of every pin of the principal, listing again until the node lists none; undefined when it holds none, else why some may remain. */
async function letGoOfPins (principal: string, deps: CodeFilesDeps): Promise<string | undefined> {
  for (let round = 0; round < MAX_ROUNDS; round++) {
    const listed = await deps.pins(principal, CALL_DEADLINE_MS)
    if (!listed.ok) return listed.reason
    if (listed.pins.length === 0) return undefined
    let letGo = 0
    for (const { cid } of listed.pins) {
      const reply = await deps.unpin(principal, cid, CALL_DEADLINE_MS)
      if (reply.ok) letGo++
      else if (reply.failure !== 'not-found') return reply.reason
    }
    // A list that names pins the node says it does not hold cannot be emptied by asking again.
    if (letGo === 0) return undefined
  }
  return 'the node still listed pins after every round'
}

/**
 * The forget of one principal's files in the node, for Delete and for the removal of one integration: it lets go of the pins
 * the principal's code made (only when it asked the node to keep something: the node is not started for any other), then
 * names the partition anew whatever happened, so blocks left behind as cache can no longer be read. Unpinning comes first: a pin
 * left under the old name can never be listed again. Throws when the node could not be asked or did not let go of a pin.
 */
export function createCodeFilesForgetter (deps: CodeFilesDeps): (principal: string) => Promise<void> {
  return async (principal) => {
    const partitions = deps.partitions()
    let remains: string | undefined
    try {
      if (partitions.hasKept(principal)) remains = await letGoOfPins(principal, deps)
    } finally {
      partitions.retire(principal)
    }
    if (remains !== undefined) throw new Error(`the IPFS node may still hold files this site kept: ${remains}`)
  }
}
