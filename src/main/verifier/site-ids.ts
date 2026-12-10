// The id of the site a call serves (`IntegrationCallContext.siteId`): named here, recorded for the host it is handed to, and ended by a Delete of the site.
// - A site's own id is made over the site's principal and its generation in the profile it runs in, as every id the IPFS node's store held a site's lasting data under has been made (`verifier-host/partition-key.ts`, generation 0),
//   so a site's id is the one it has always had until it is deleted; the next is the same construction at the next generation. A pair (the site at the root of a chain, the integration that made a call inside it)
//   has an id of its own, made over the pair's principal (`nestedSpacePrincipal`), never the site's own and never another integration's.
// - The salt is the one made once per profile and replaced by nothing, and the generations are kept in a file of their own, so a Clear of cached data, which replaces the partition salt and empties the
//   store of generations, leaves every id where it was. Only `end` (a Delete retiring the site in a profile) names a site's id anew, and tells each host that was handed one of the ids it ended.
// - What is kept holds no origin: a record names a site by a digest made with that salt.
// A host is told what it is owed whenever it runs: each id is owed from the moment the Delete ends it until the host's page says its handler received it. Plain TypeScript.
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomic } from '../../broker/adapters/atomic-write.js'
import { fail } from '../../broker/errors.js'
import { parsePrincipal } from '../../broker/policy/principal.js'
import { MAX_FORGET_PARTITIONS } from '../../integrations/host-protocol.js'
import { keyScopeOf } from '../../protocols/verifier-host/partition-key.js'
import type { Profile } from '../route/site-partition.js'
import { codePartition } from './code-partitions.js'
import { nestedSpacePrincipal } from './nested-space.js'

/** The file in the verifier's folder that holds the generations and what each host was handed. Nothing empties it but the person's removal of the profile. */
export const SITE_IDS_FILE = 'site-ids.json'
/** The most ids one host may hold at once: past it a new id for that host is refused (`unavailable`) and nothing is let go of, so no id a Delete could not tell of is ever lost. *Provisional*: the ids one profile hands in real use settle it. */
export const MAX_IDS_PER_HOST = 8192
/** The most hosts that may hold an id at once. */
export const MAX_ID_HOSTS = 1024
/** The most generations remembered, the oldest dropped first: a site past it that was deleted so long ago is named from generation 0 again, which no host holds anything under. */
export const MAX_ID_GENERATIONS = 65_536

/** Sends ids to a live host, or false (or a promise of false) when it cannot be sent or the page received no handler. True once the page's handler received them. */
export type SiteIdSend = (ids: readonly string[]) => boolean | Promise<boolean>

/** Whose id it is: a site, or a pair of a site and the integration that made a call inside its chain, in a profile (undefined: the shared one). */
export interface SiteIdSpace {
  readonly owner: string
  readonly through?: string
  readonly profile?: Profile | undefined
}

/** The id of `principal` at `generation` in `profile`: the construction every earlier id was made with, so a site that was never deleted keeps the one it has. */
export function siteIdOf (salt: string, principal: string, generation: number, profile?: Profile): string {
  return keyScopeOf(salt, codePartition(principal, generation, profile))
}

interface State {
  /** The generation of each owner in each profile, by `tagOf`. */
  readonly generations: Map<string, number>
  /** The ids each host was handed, each with the tag of the owner it is for. */
  readonly handed: Map<string, Map<string, string>>
  /** The ids each host has still to be told a Delete ended. */
  readonly owed: Map<string, Set<string>>
}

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
  private readonly path: string
  private readonly live = new Map<string, Set<SiteIdSend>>()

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
      this.log('[site-ids] the file of site ids cannot be read: no id is named until it is removed')
      throw new Error('the file of site ids cannot be read')
    }
    this.state = state
    return state
  }

  private save (state: State): void {
    mkdirSync(this.dir, { recursive: true })
    writeFileAtomic(this.path, JSON.stringify({
      version: 1,
      generations: Object.fromEntries(state.generations),
      handed: Object.fromEntries([...state.handed].map(([host, ids]) => [host, Object.fromEntries(ids)])),
      owed: Object.fromEntries([...state.owed].filter(([, ids]) => ids.size > 0).map(([host, ids]) => [host, [...ids]]))
    }))
  }

  /**
   * The id of `space`, handed to `host` and recorded for it before it is returned, so a Delete that comes after finds the host to tell. Named and recorded in one turn: the generation the id is made at is the one
   * a Delete that follows ends. Throws `unavailable` when the file cannot be used, or the host holds as many ids as it may, and nothing is recorded.
   */
  hand (host: string, { owner, through, profile }: SiteIdSpace): string {
    let state: State
    try {
      state = this.loaded()
    } catch {
      throw fail('unavailable', 'the id of the site this call serves cannot be named')
    }
    const tag = this.tagOf(owner, profile)
    const generation = state.generations.get(tag) ?? 0
    let id: string
    try {
      id = through === undefined ? siteIdOf(this.salt(), owner, generation, profile) : siteIdOf(this.salt(), nestedSpacePrincipal(owner, through, generation, 0), 0, profile)
    } catch {
      throw fail('unavailable', 'the id of the site this call serves cannot be named')
    }
    const held = state.handed.get(host)
    if (held?.has(id) === true) return id
    if (held === undefined && state.handed.size >= MAX_ID_HOSTS) throw fail('unavailable', 'the browser holds as many integrations as it may hold ids for')
    if ((held?.size ?? 0) >= MAX_IDS_PER_HOST) throw fail('unavailable', 'the integration holds as many site ids as it may')
    const ids = held ?? new Map<string, string>()
    ids.set(id, tag)
    state.handed.set(host, ids)
    try {
      this.save(state)
    } catch {
      ids.delete(id)
      if (ids.size === 0) state.handed.delete(host)
      throw fail('unavailable', 'the id of the site this call serves cannot be recorded')
    }
    return id
  }

  /**
   * A Delete retired the principal `owner` in `profile`: the id of the site and the ids of its pairs there end, and the next call made for it is handed a new one. Every host that was handed one is owed it, and
   * told at once when it runs. Only a site has an id: any other principal is no one's. A file that cannot be used names no id, so there is nothing to end.
   */
  end (owner: string, profile?: Profile): void {
    if (parsePrincipal(owner)?.kind !== 'site') return
    let state: State
    try {
      state = this.loaded()
    } catch {
      return
    }
    const tag = this.tagOf(owner, profile)
    const next = (state.generations.get(tag) ?? 0) + 1
    state.generations.delete(tag)
    state.generations.set(tag, next)
    for (const oldest of [...state.generations.keys()]) {
      if (state.generations.size <= MAX_ID_GENERATIONS) break
      state.generations.delete(oldest)
    }
    const told: string[] = []
    for (const [host, ids] of state.handed) {
      for (const [id, each] of [...ids]) {
        if (each !== tag) continue
        ids.delete(id)
        const owing = state.owed.get(host) ?? new Set<string>()
        owing.add(id)
        state.owed.set(host, owing)
        if (!told.includes(host)) told.push(host)
      }
      if (ids.size === 0) state.handed.delete(host)
    }
    try {
      this.save(state)
    } catch {
      // Told of at this run all the same; a host asleep or a quit before the file is written is the one cost.
      this.log('[site-ids] the ids a Delete ended could not be written down')
    }
    for (const host of told) this.tell(host)
  }

  /** Sends `host` every id it is owed, to each live page of it, and stops owing them once every one has received them. */
  private tell (host: string): void {
    const state = this.state
    const owing = state?.owed.get(host)
    const senders = this.live.get(host)
    if (state === undefined || owing === undefined || owing.size === 0 || senders === undefined || senders.size === 0) return
    const persist = (): void => {
      try {
        this.save(state)
      } catch {
        this.log('[site-ids] what a host was told was ended could not be written down')
      }
    }
    const ids = [...owing]
    let settled = false
    for (let at = 0; at < ids.length; at += MAX_FORGET_PARTITIONS) {
      const chunk = ids.slice(at, at + MAX_FORGET_PARTITIONS)
      const answers: Array<boolean | Promise<boolean>> = [...senders].map((send) => {
        try { return send(chunk) } catch { return false }
      })
      if (answers.some((answer) => answer === false)) continue
      const done = (): void => {
        for (const id of chunk) owing.delete(id)
        if (owing.size === 0) state.owed.delete(host)
      }
      if (answers.every((answer) => answer === true)) {
        done()
        settled = true
        continue
      }
      void Promise.all(answers).then((all) => {
        if (!all.every(Boolean)) return
        done()
        persist()
      }, () => {})
    }
    if (settled) persist()
  }

  /** A host of an integration is live: it is sent what it is owed, and told every id a Delete ends while it runs. Returns the call that ends it, for the host that exits. */
  attach (host: string, send: SiteIdSend): () => void {
    const senders = this.live.get(host) ?? new Set<SiteIdSend>()
    senders.add(send)
    this.live.set(host, senders)
    try {
      this.loaded()
      this.tell(host)
    } catch {
      // Nothing is owed that cannot be read: the file is left as it is.
    }
    return () => {
      senders.delete(send)
      if (senders.size === 0 && this.live.get(host) === senders) this.live.delete(host)
    }
  }

  /** The integration was removed with everything it held: nothing is owed to any of its hosts, and a reinstall is handed ids of its own and told nothing of what was ended before it. */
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
    if (!changed) return
    try {
      this.save(state)
    } catch {
      this.log('[site-ids] the release of an integration could not be written down')
    }
  }
}
