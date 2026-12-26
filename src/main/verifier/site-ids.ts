// The id of the site a call serves (`IntegrationCallContext.siteId`): named here, recorded for the host it is handed to, and ended by a Delete of the site or by the removal of the integration it is for.
// - An id is made as `keyScopeOf` makes it over a principal's partition name at a generation in the profile the call runs in, with the salt a Clear never replaces. A site's id is the one of generation 0 until a Delete
//   of the site ends it in that profile (or the removal of its separate storage there): the next is the same construction at the next generation. An integration's own call is handed the integration's own id, which
//   no Delete of a site ends and the removal of the integration does (`endOwn`, in every profile): a reinstall is handed the next. A pair (the site at the root of a chain, the integration that made a call inside it)
//   has an id of its own, made over the pair's principal (`nestedSpacePrincipal`) at the generations of both, never the site's own and never another integration's: a Delete of the site ends it, and so does the removal of the
//   integration, whose id a reinstall is handed anew in every pair. A pair of an integration that was never removed is the id it always was.
// - The salt is the one made once per profile and replaced by nothing, and the generations are kept in a file of their own, so a Clear of cached data, which replaces the partition salt and empties the store of
//   generations, leaves every id where it was. Only `end` (a Delete retiring the site in a profile, which a Delete on which the person unticked the id box does not call) and `endOwn` (the removal of an integration) name an id anew, and each owes every host that was handed one of the ids it ended.
// - What is kept holds no origin: a record names a site by a digest made with that salt. The file survives a Clear and a Delete, so whoever holds the profile's files can test an origin against it.
// - What is recorded is bounded: past a host's room, the hosts', or all the ids' together, the oldest records are let go of and the site is handed its id as before; a host is then not told of the ids let go of when
//   a Delete ends them. Records are written in batches, shortly after the call that made them, so an id handed in the moments before the browser quits may not be recorded.
// - What a host is owed is told by the sender of every other retirement (`../integration-host/forget-sender.ts`), in the same message as the stamps a Delete retired; the owed list of one host is bounded, the oldest let go of.
// Plain TypeScript.
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileBehind } from '../../broker/adapters/write-behind.js'
import { fail } from '../../broker/errors.js'
import { parsePrincipal } from '../../broker/policy/principal.js'
import { keyScopeOf } from '../../protocols/verifier-host/partition-key.js'
import { allProfiles } from '../route/site-partition.js'
import type { Profile } from '../route/site-partition.js'
import { codePartition } from './code-partitions.js'
import { nestedSpacePrincipal } from './nested-space.js'

/** The file in the verifier's folder that holds the generations and what each host was handed. Nothing empties it but the person's removal of the profile. */
export const SITE_IDS_FILE = 'site-ids.json'
/** The most ids recorded for one host: past it the oldest record is let go of. *Provisional*: the ids one profile hands in real use settle it. */
export const MAX_IDS_PER_HOST = 8192
/** The most hosts that have ids recorded: past it the host recorded for longest ago is let go of whole. *Provisional*. */
export const MAX_ID_HOSTS = 1024
/** The most ids recorded for every host together, which bounds the file: past it the oldest records are let go of. *Provisional*. */
export const MAX_IDS = 65_536
/** The most ids one host is owed: past it the oldest is let go of, so a page that never receives them leaves the file as it was. *Provisional*. */
export const MAX_OWED_IDS = 4096
/** The most generations remembered, the oldest dropped first: a site past it that was deleted so long ago is named from generation 0 again, as `partition` is for its own generations. */
export const MAX_ID_GENERATIONS = 65_536
/** How long after a record is made the file is written, so the sites that call at once cost one write. */
export const SAVE_AFTER_MS = 250

/** Whose id it is: a site, a pair of a site and the integration that made a call inside its chain, or an integration's own, in a profile (undefined: the shared one). */
export interface SiteIdSpace {
  readonly owner: string
  readonly through?: string
  readonly profile?: Profile | undefined
}

/** The id of `principal` at `generation` in `profile`: the construction a site's partition is named with, hashed with the salt a Clear leaves. */
export function siteIdOf (salt: string, principal: string, generation: number, profile?: Profile): string {
  return keyScopeOf(salt, codePartition(principal, generation, profile))
}

interface State {
  /** The generation of each owner in each profile, by `tagOf`. */
  readonly generations: Map<string, number>
  /** The ids each host was handed, each with the tag of the owner it is for (a pair's, the tags of both, joined by `TAG_JOIN`), oldest first. */
  readonly handed: Map<string, Map<string, string>>
  /** The ids each host has still to be told a Delete ended, oldest first. */
  readonly owed: Map<string, Set<string>>
}

/** What joins the tags of a pair's record: a character a tag, which is base64url, never holds, so a record written before pairs had two reads as the one it was. */
const TAG_JOIN = ','
const tagsOf = (record: string): readonly string[] => record.split(TAG_JOIN)

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/** The state a file holds, or undefined when it makes no sense: it is then left as it is, and no id is named, since a name made without it could be one a Delete ended. */
function parsed (text: string): State | undefined {
  try {
    const data: unknown = JSON.parse(text)
    if (!isRecord(data) || data['version'] !== 1 || !isRecord(data['generations']) || !isRecord(data['handed']) || !isRecord(data['owed'])) return undefined
    const generations = new Map<string, number>()
    for (const [tag, generation] of Object.entries(data['generations'])) {
      if (typeof generation !== 'number' || !Number.isSafeInteger(generation) || generation < 0) return undefined
      generations.set(tag, generation)
    }
    const handed = new Map<string, Map<string, string>>()
    for (const [host, ids] of Object.entries(data['handed'])) {
      if (!isRecord(ids) || !Object.values(ids).every((tag) => typeof tag === 'string')) return undefined
      handed.set(host, new Map(Object.entries(ids) as Array<[string, string]>))
    }
    const owed = new Map<string, Set<string>>()
    for (const [host, ids] of Object.entries(data['owed'])) {
      if (!Array.isArray(ids) || !ids.every((id) => typeof id === 'string')) return undefined
      owed.set(host, new Set(ids as string[]))
    }
    return { generations, handed, owed }
  } catch {
    return undefined
  }
}

export class SiteIds {
  private state: State | undefined
  private blocked = false
  /** An ending could not be written down: no id is named until it is, since a restart would hand the id the Delete ended. */
  private unsaved = false
  private timer: ReturnType<typeof setTimeout> | undefined
  private readonly path: string
  /** The limits already noted in this run, by host and limit: one line each, with the count. */
  private readonly noted = new Set<string>()
  /** Called, in the turn after a Delete ended ids, with the hosts that owe them: their sender tells them what `owedTo` says. */
  onEnded: ((hosts: readonly string[]) => void) | undefined

  /** @param salt what ids and owner tags are made with (the salt the verifier store keeps once per profile): replaced by nothing, so a clear leaves it. */
  constructor (private readonly dir: string, private readonly salt: () => string, private readonly log: (line: string) => void = (line) => { console.warn(line) }) {
    this.path = join(dir, SITE_IDS_FILE)
  }

  /** The digest that names an owner in a profile in the file, so the file holds no origin. */
  private tagOf (owner: string, profile: Profile | undefined): string {
    return createHash('sha256').update(this.salt()).update('\0').update(profile ?? '').update('\0').update(owner).digest('base64url').slice(0, 22)
  }

  private loaded (): State {
    if (this.state !== undefined) return this.state
    if (this.blocked) throw new Error('the file of site ids cannot be read')
    let text: string | undefined
    try {
      text = readFileSync(this.path, 'utf8')
    } catch (error) {
      if ((error as { code?: unknown }).code !== 'ENOENT') throw error
    }
    const state = text === undefined ? { generations: new Map(), handed: new Map(), owed: new Map() } : parsed(text)
    if (state === undefined) {
      this.blocked = true
      this.log('[site-ids] the file of site ids cannot be read: no id is named while it cannot be read, and the file is left as it is')
      throw new Error('the file of site ids cannot be read')
    }
    this.state = state
    return state
  }

  private note (host: string, limit: string, count: number): void {
    const key = `${host}\0${limit}`
    if (this.noted.has(key) || this.noted.size >= MAX_ID_HOSTS * 4) return
    this.noted.add(key)
    this.log(`[site-ids] a limit was reached (${limit}): ${String(count)} of the oldest records were let go of, and their host is not told when a Delete ends them`)
  }

  /** Writes the file now. Throws when it cannot be written. */
  flush (): void {
    if (this.timer !== undefined) { clearTimeout(this.timer); this.timer = undefined }
    const state = this.state
    if (state === undefined) return
    mkdirSync(this.dir, { recursive: true })
    writeFileBehind(this.path, JSON.stringify({
      version: 1,
      generations: Object.fromEntries(state.generations),
      handed: Object.fromEntries([...state.handed].map(([host, ids]) => [host, Object.fromEntries(ids)])),
      owed: Object.fromEntries([...state.owed].filter(([, ids]) => ids.size > 0).map(([host, ids]) => [host, [...ids]]))
    }))
  }

  /** Writes the file once, after `SAVE_AFTER_MS`, for however many records are made before: never on the path of a call. */
  private later (): void {
    if (this.timer !== undefined) return
    this.timer = setTimeout(() => {
      this.timer = undefined
      try { this.flush() } catch { this.log('[site-ids] what was handed to the hosts could not be written down') }
    }, SAVE_AFTER_MS)
    this.timer.unref()
  }

  /** The generation of `owner` in `profile`: 0 until a Delete of the site or the removal of the integration ended its id there. Throws when the file cannot be used, since a scope named without it could be one that was ended. */
  generationOf (owner: string, profile?: Profile): number {
    return this.loaded().generations.get(this.tagOf(owner, profile)) ?? 0
  }

  /** The id of `owner`'s own calls in `profile` as it stands now, recorded for no host. Throws when the file cannot be used, since a scope named without it could be one that was ended. */
  idOf (owner: string, profile?: Profile): string {
    return siteIdOf(this.salt(), owner, this.generationOf(owner, profile), profile)
  }

  /** Lets the oldest records go of until each limit holds, never the one just made. */
  private trimmed (state: State, host: string): void {
    const ids = state.handed.get(host)
    if (ids === undefined) return
    let dropped = 0
    while (ids.size > MAX_IDS_PER_HOST) { ids.delete(ids.keys().next().value as string); dropped++ }
    if (dropped > 0) this.note(host, 'ids of one integration', dropped)
    dropped = 0
    while (state.handed.size > MAX_ID_HOSTS) {
      const oldest = state.handed.keys().next().value as string
      dropped += state.handed.get(oldest)?.size ?? 0
      state.handed.delete(oldest)
    }
    if (dropped > 0) this.note('', 'integrations', dropped)
    let total = 0
    for (const each of state.handed.values()) total += each.size
    dropped = 0
    while (total > MAX_IDS) {
      const [oldest, held] = state.handed.entries().next().value as [string, Map<string, string>]
      if (oldest === host && state.handed.size === 1) break
      held.delete(held.keys().next().value as string)
      if (held.size === 0) state.handed.delete(oldest)
      total--
      dropped++
    }
    if (dropped > 0) this.note('', 'ids in all', dropped)
  }

  /** Writes down that `host` was handed `id`, made for the owner of `tag`: the host recorded for longest ago is the one let go of first when there are too many, so a host handed a new id is the newest. */
  private record (state: State, host: string, id: string, tag: string): void {
    const held = state.handed.get(host)
    if (held?.has(id) === true) {
      // A pair id handed before it was recorded for the integration too is recorded under both now, so the integration's removal owes it to the host.
      if (held.get(id) !== tag) {
        held.set(id, tag)
        this.later()
      }
      return
    }
    const ids = held ?? new Map<string, string>()
    ids.set(id, tag)
    state.handed.delete(host)
    state.handed.set(host, ids)
    this.trimmed(state, host)
    this.later()
  }

  /** The state a call may be named from: the file is usable and no ending is waiting to be written. Throws `unavailable` when it is not. */
  private usable (): State {
    try {
      const state = this.loaded()
      if (this.unsaved) {
        this.flush()
        this.unsaved = false
      }
      return state
    } catch {
      throw fail('unavailable', 'the id of the site this call serves cannot be named')
    }
  }

  /**
   * The id of `space`, handed to `host` and recorded for it in memory before it is returned, so a Delete or a removal that comes after finds the host to tell; the file follows within `SAVE_AFTER_MS`. Throws
   * `unavailable` when the file cannot be used or an ending is not yet written down, and nothing is recorded.
   */
  hand (host: string, { owner, through, profile }: SiteIdSpace): string {
    const state = this.usable()
    let tag: string
    let pair: { readonly through: string, readonly tag: string } | undefined
    let id: string
    try {
      tag = this.tagOf(owner, profile)
      const generation = state.generations.get(tag) ?? 0
      // A pair ends with the owner's Delete and with the removal of `through`, so it is made over both generations and recorded for both tags.
      pair = through === undefined ? undefined : { through, tag: this.tagOf(through, profile) }
      id = pair === undefined ? siteIdOf(this.salt(), owner, generation, profile) : siteIdOf(this.salt(), nestedSpacePrincipal(owner, pair.through, generation, state.generations.get(pair.tag) ?? 0), 0, profile)
    } catch {
      throw fail('unavailable', 'the id of the site this call serves cannot be named')
    }
    this.record(state, host, id, pair === undefined ? tag : `${tag}${TAG_JOIN}${pair.tag}`)
    return id
  }

  /**
   * Every id each of `owners` has had in any profile, from generation 0 to the one it is at, recorded for `host` and written to the file before this returns: for a move of what an earlier build kept under the scope of a
   * principal, which a Delete that ended the principal's id since left under an earlier generation's. One list for each owner, in order, empty for one that cannot be named. Throws `unavailable` when the file cannot
   * be used or written, and then the move waits.
   */
  handEvery (host: string, owners: readonly string[]): string[][] {
    const state = this.usable()
    const every: ReadonlyArray<Profile | undefined> = [undefined, ...allProfiles()]
    const named = owners.map((owner) => {
      try {
        return every.flatMap((profile) => {
          const tag = this.tagOf(owner, profile)
          return Array.from({ length: (state.generations.get(tag) ?? 0) + 1 }, (_, generation) => ({ id: siteIdOf(this.salt(), owner, generation, profile), tag }))
        })
      } catch {
        return []
      }
    })
    for (const each of named) for (const { id, tag } of each) this.record(state, host, id, tag)
    try {
      this.flush()
    } catch {
      throw fail('unavailable', 'the ids handed to the host cannot be written down')
    }
    return named.map((each) => each.map(({ id }) => id))
  }

  /**
   * A Delete retired the principal `owner` in `profile`: the id of the site and the ids of its pairs there end, and the next call made for it is handed a new one. Every host that was handed one is owed it, and its
   * sender is asked to tell it in the turn after. Only a site's id ends here: an integration's own id ends with its removal (`endOwn`), never with the Delete of a site it was offered by. A file or a salt that cannot be used names no id, so there is nothing to end.
   */
  end (owner: string, profile?: Profile): void {
    if (parsePrincipal(owner)?.kind !== 'site') return
    this.ending(owner, [profile])
  }

  /**
   * The integration `owner` was removed: its own id ends in every profile, and so does the id of every pair it is the integration of, and every host that was handed one is owed it, as for a site a Delete retired. A reinstall
   * is handed the next, so what it keeps is never what the removed one kept, inside a site's chain included. A site is no integration and ends only with a Delete (`end`).
   */
  endOwn (owner: string): void {
    if (parsePrincipal(owner)?.kind === 'site') return
    this.ending(owner, [undefined, ...allProfiles()])
  }

  /** Names the ids of `owner` in `profiles` anew, owes each host the ones it was handed, and writes the file at once: a quit must not lose an ending. */
  private ending (owner: string, profiles: ReadonlyArray<Profile | undefined>): void {
    let state: State
    let tags: readonly string[]
    try {
      state = this.loaded()
      tags = profiles.map((profile) => this.tagOf(owner, profile))
    } catch {
      // Without the file or the salt no id can be named, and the Delete or removal this is part of goes on.
      return
    }
    for (const tag of tags) {
      const next = (state.generations.get(tag) ?? 0) + 1
      state.generations.delete(tag)
      state.generations.set(tag, next)
    }
    for (const oldest of [...state.generations.keys()]) {
      if (state.generations.size <= MAX_ID_GENERATIONS) break
      state.generations.delete(oldest)
    }
    const told: string[] = []
    for (const [host, ids] of state.handed) {
      for (const [id, each] of [...ids]) {
        if (!tagsOf(each).some((held) => tags.includes(held))) continue
        ids.delete(id)
        const owing = state.owed.get(host) ?? new Set<string>()
        owing.add(id)
        let dropped = 0
        while (owing.size > MAX_OWED_IDS) { owing.delete(owing.values().next().value as string); dropped++ }
        if (dropped > 0) this.note(host, 'ids owed to one integration', dropped)
        state.owed.set(host, owing)
        if (!told.includes(host)) told.push(host)
      }
      if (ids.size === 0) state.handed.delete(host)
    }
    try {
      this.flush()
    } catch {
      // Told of all the same; until it is written no id is named, so a restart never hands the id an ending ended.
      this.unsaved = true
      this.log('[site-ids] the ids that were ended could not be written down: no id is named until they are')
    }
    if (told.length > 0) queueMicrotask(() => { this.onEnded?.(told) })
  }

  /** Whether some host was handed an id of the site `owner` in any profile that no Delete has ended: what the Delete question asks before it offers to keep the id. False when the file cannot be used. */
  handedFor (owner: string): boolean {
    try {
      const state = this.loaded()
      const tags = new Set([undefined, ...allProfiles()].map((profile) => this.tagOf(owner, profile)))
      for (const ids of state.handed.values()) for (const record of ids.values()) if (tagsOf(record).some((held) => tags.has(held))) return true
      return false
    } catch {
      return false
    }
  }

  /** The ids `host` has still to be told a Delete ended, oldest first. Nothing when the file cannot be used. */
  owedTo (host: string): readonly string[] {
    try {
      return [...(this.loaded().owed.get(host) ?? [])]
    } catch {
      return []
    }
  }

  /** The hosts that have still to be told an id a Delete ended. Nothing when the file cannot be used. */
  hostsOwed (): readonly string[] {
    try {
      return [...this.loaded().owed].filter(([, ids]) => ids.size > 0).map(([host]) => host)
    } catch {
      return []
    }
  }

  /** `host`'s page received `ids`: they are no longer owed to it. */
  settled (host: string, ids: readonly string[]): void {
    let state: State
    try {
      state = this.loaded()
    } catch {
      return
    }
    const owing = state.owed.get(host)
    if (owing === undefined) return
    for (const id of ids) owing.delete(id)
    if (owing.size === 0) state.owed.delete(host)
    this.later()
  }

  /** The integration was removed with everything it held: nothing is owed to any of its hosts and it holds no record, so a reinstall is told nothing of what was ended before it, and is handed the ids every integration is. */
  released (hosts: readonly string[]): void {
    let state: State
    try {
      state = this.loaded()
    } catch {
      return
    }
    let changed = false
    for (const host of hosts) {
      const handed = state.handed.delete(host)
      const owed = state.owed.delete(host)
      changed = changed || handed || owed
    }
    if (changed) this.later()
  }
}
