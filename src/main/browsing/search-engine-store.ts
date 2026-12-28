// The engines a person can search by keyword: the ones the registry has open (search integrations, the browser's own and a site's, alike) and the
// site and custom engines kept in `search-engines.json`. The file holds only what a person may edit; the integrations' engines come from
// ./search-engines.ts and the starting site engines from the file a new profile ships (`resources/default-profile/site-engines.json`), merged in on load
// unless one was removed.
//
// A keyword an integration declares takes effect only while no other engine holds it: the person's own engines hold theirs first, then each open
// integration engine in the person's order holds its declared one, and an engine whose word is held has none.
import { randomBytes } from 'node:crypto'
import { mkdir, readFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { writeFileAtomicAsync } from '../../broker/adapters/atomic-write.js'
import { DebouncedWriter } from '../storage/debounced-writer.js'
import { checkDraft, isKeywordText, MAX_ENGINES, MAX_KEYWORD_LENGTH } from './search-engine-rules.js'
import type { EngineDraft, EngineField, EngineReason } from './search-engine-rules.js'
import { isValidSearchTemplate, web2Engines } from './search-engines.js'
import type { EngineView } from './search-resolve.js'

const FILE_VERSION = 1

/** What the id of a starting site engine begins with: a removal of one is remembered, so it stays removed. */
export const SEED_PREFIX = 'seed-'

interface StoredEngine {
  readonly id: string
  readonly name: string
  readonly keyword: string
  readonly template: string
}

export type StoreResult =
  | { readonly ok: true, readonly engine: EngineView }
  | { readonly ok: false, readonly field?: EngineField, readonly reason: EngineReason | 'limit' | 'private' | 'not-found' | 'builtin', readonly usedBy?: string }

export interface SearchEngineStoreOptions {
  /** A private session: the list is what the profile had, and nothing is written. */
  readonly readOnly?: boolean
  /** The file of the site engines a new profile starts with (`{ version, engines }`, as this store writes its own). Absent, or unreadable, a profile starts with none. */
  readonly seedsFile?: string | undefined
  readonly newId?: () => string
}

/**
 * The engines the registry has open, in the person's order, each with the keyword it holds: its declared one while the person's engines (`kept`) and the
 * engines before it do not hold the word, else none.
 */
function openEngines (kept: readonly StoredEngine[]): EngineView[] {
  const held = new Set(kept.map((engine) => engine.keyword.toLowerCase()))
  return web2Engines().map((engine): EngineView => {
    const wanted = engine.keyword?.toLowerCase()
    const keyword = wanted !== undefined && !held.has(wanted) ? engine.keyword ?? '' : ''
    if (keyword !== '') held.add(keyword.toLowerCase())
    return {
      id: engine.id, name: engine.label, keyword, template: engine.template, kind: 'integration',
      ...(engine.origin === undefined ? {} : { origin: engine.origin }),
      ...(engine.iconUrl === undefined ? {} : { iconUrl: engine.iconUrl })
    }
  })
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null

export class SearchEngineStore {
  private engines: StoredEngine[] = []
  private seeds: readonly StoredEngine[] = []
  private removedSeeds = new Set<string>()
  private loading: Promise<void> | null = null
  private readonly listeners = new Set<() => void>()
  private readonly writer = new DebouncedWriter(async () => { await this.writeNow() })
  private readonly readOnly: boolean
  private readonly seedsFile: string | undefined
  private readonly newId: () => string

  constructor (private readonly filePath: string, options: SearchEngineStoreOptions = {}) {
    this.readOnly = options.readOnly === true
    this.seedsFile = options.seedsFile
    this.newId = options.newId ?? (() => `e-${randomBytes(6).toString('hex')}`)
  }

  /** Reads the file once. A missing, unreadable or corrupt file leaves the starting site engines; an entry that
   * is not a valid engine, or whose keyword another of the person's engines already owns, is dropped. */
  load (): Promise<void> {
    this.loading ??= this.start()
    return this.loading
  }

  private async start (): Promise<void> {
    this.seeds = this.seedsFile === undefined ? [] : await readSeeds(this.seedsFile)
    this.engines = this.seeds.map((seed) => ({ ...seed }))
    await this.readFromDisk()
  }

  private async readFromDisk (): Promise<void> {
    let parsed: unknown
    try {
      parsed = JSON.parse(await readFile(this.filePath, 'utf8'))
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') console.warn('[orivon] search engines file unreadable, using the starting list:', error)
      return
    }
    if (!isRecord(parsed) || parsed['version'] !== FILE_VERSION || !Array.isArray(parsed['engines'])) return
    const removed = new Set(Array.isArray(parsed['removedSeeds']) ? parsed['removedSeeds'].filter((id): id is string => typeof id === 'string') : [])
    const kept: StoredEngine[] = []
    const taken = new Set<string>()
    const ids = new Set<string>()
    for (const entry of parsed['engines'] as unknown[]) {
      const engine = readEngine(entry)
      if (engine === null || taken.has(engine.keyword.toLowerCase()) || ids.has(engine.id)) continue
      if (kept.length >= MAX_ENGINES) break
      taken.add(engine.keyword.toLowerCase())
      ids.add(engine.id)
      kept.push(engine)
    }
    // A starting engine this file does not know yet (added since it was written) joins, unless its keyword is taken.
    for (const seed of this.seeds) {
      if (removed.has(seed.id) || ids.has(seed.id) || taken.has(seed.keyword.toLowerCase())) continue
      taken.add(seed.keyword.toLowerCase())
      kept.push({ ...seed })
    }
    this.engines = kept
    this.removedSeeds = removed
  }

  /** The engines open in the registry (search integrations, the browser's own and a site's), then the site and custom ones in the order the person keeps them. */
  all (): EngineView[] {
    return [...openEngines(this.engines), ...this.kept()]
  }

  private kept (): EngineView[] {
    return this.engines.map((engine) => ({ ...engine, kind: kindOf(engine.id) }))
  }

  /** What a draft's keyword must not collide with: the keywords the open engines hold now, and the ones the person keeps. */
  private reserved (): EngineView[] {
    return this.all()
  }

  get (id: string): EngineView | undefined {
    return this.all().find((engine) => engine.id === id)
  }

  add (draft: EngineDraft): StoreResult {
    if (this.readOnly) return { ok: false, reason: 'private' }
    if (this.engines.length >= MAX_ENGINES) return { ok: false, reason: 'limit' }
    const check = checkDraft(draft, this.reserved())
    if (!check.ok) return check
    const engine: StoredEngine = { id: this.newId(), ...check.value }
    this.engines.push(engine)
    this.commit()
    return { ok: true, engine: { ...engine, kind: 'custom' } }
  }

  update (id: string, draft: EngineDraft): StoreResult {
    if (this.readOnly) return { ok: false, reason: 'private' }
    const at = this.engines.findIndex((engine) => engine.id === id)
    if (at === -1) return { ok: false, reason: web2Engines().some((engine) => engine.id === id) ? 'builtin' : 'not-found' }
    const check = checkDraft(draft, this.reserved().filter((engine) => engine.id !== id))
    if (!check.ok) return check
    const engine: StoredEngine = { id, ...check.value }
    this.engines[at] = engine
    this.commit()
    return { ok: true, engine: { ...engine, kind: kindOf(id) } }
  }

  remove (id: string): StoreResult {
    if (this.readOnly) return { ok: false, reason: 'private' }
    const at = this.engines.findIndex((engine) => engine.id === id)
    if (at === -1) return { ok: false, reason: web2Engines().some((engine) => engine.id === id) ? 'builtin' : 'not-found' }
    const [gone] = this.engines.splice(at, 1) as [StoredEngine]
    if (id.startsWith(SEED_PREFIX)) this.removedSeeds.add(id)
    this.commit()
    return { ok: true, engine: { ...gone, kind: kindOf(id) } }
  }

  onChange (listener: () => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  /** The engines the registry has open changed: the listeners read the list again. Nothing is written. */
  announce (): void {
    for (const listener of this.listeners) listener()
  }

  /** Resolves once the file reflects every change made so far. */
  async flush (): Promise<void> {
    await this.writer.flush()
  }

  private commit (): void {
    for (const listener of this.listeners) listener()
    this.writer.schedule()
  }

  private async writeNow (): Promise<void> {
    try {
      await mkdir(dirname(this.filePath), { recursive: true })
      await writeFileAtomicAsync(this.filePath, JSON.stringify({ version: FILE_VERSION, engines: this.engines, removedSeeds: [...this.removedSeeds] }, null, 2))
    } catch (error) {
      console.error('[orivon] failed to persist search engines:', error)
      throw error
    }
  }
}

const kindOf = (id: string): 'site' | 'custom' => id.startsWith(SEED_PREFIX) ? 'site' : 'custom'

/** One file entry, or null when any part is not what this store would have written. */
function readEngine (entry: unknown): StoredEngine | null {
  if (!isRecord(entry)) return null
  const { id, name, keyword, template } = entry
  // A row of the registry has a `:` in its id, so no engine kept here can be taken for one.
  if (typeof id !== 'string' || id === '' || id.length > 64 || id.includes(':') || typeof name !== 'string' || name.trim() === '' || name.length > 60) return null
  if (typeof keyword !== 'string' || keyword.length > MAX_KEYWORD_LENGTH || !isKeywordText(keyword)) return null
  if (typeof template !== 'string' || !isValidSearchTemplate(template)) return null
  return { id, name, keyword, template }
}

/** The site engines a new profile starts with, from the file it ships: each entry as this store would have written it, with an id that begins `seed-`. A file that cannot be read starts the profile with none. */
async function readSeeds (path: string): Promise<StoredEngine[]> {
  try {
    const parsed: unknown = JSON.parse(await readFile(path, 'utf8'))
    if (!isRecord(parsed) || parsed['version'] !== FILE_VERSION || !Array.isArray(parsed['engines'])) throw new Error('not a list of engines')
    const seeds: StoredEngine[] = []
    for (const entry of parsed['engines'] as unknown[]) {
      const engine = readEngine(entry)
      if (engine !== null && engine.id.startsWith(SEED_PREFIX) && !seeds.some((seed) => seed.id === engine.id)) seeds.push(engine)
    }
    return seeds
  } catch (error) {
    console.warn('[orivon] the starting site engines cannot be read:', error)
    return []
  }
}
