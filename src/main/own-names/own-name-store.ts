// The ways of writing addresses the person added, kept in `own-names.json`. The file holds only what a person may edit.
import { randomBytes } from 'node:crypto'
import { mkdir, readFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { writeFileAtomicAsync } from '../../broker/adapters/atomic-write.js'
import type { NameOffers } from '../omnibox/name-offers.js'
import { DebouncedWriter } from '../storage/debounced-writer.js'
import { checkOwnName, checkShape, offeredUrl } from './own-name-rules.js'
import type { OwnNameDraft, OwnNameField, OwnNameReason } from './own-name-rules.js'

const FILE_VERSION = 1
export const MAX_OWN_NAMES = 50
export const MAX_OWN_NAME_ID_LENGTH = 64

export interface OwnName extends OwnNameDraft {
  readonly id: string
}

export type OwnNameResult =
  | { readonly ok: true }
  | { readonly ok: false, readonly field?: OwnNameField, readonly reason: OwnNameReason | 'limit' | 'private' | 'not-found' }

export interface OwnNameStoreOptions {
  /** A private session: the list is what the profile had, and nothing is written. */
  readonly readOnly?: boolean
  readonly newId?: () => string
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null

export class OwnNameStore {
  private entries: OwnName[] = []
  private loading: Promise<void> | null = null
  private readonly listeners = new Set<() => void>()
  private readonly writer = new DebouncedWriter(async () => { await this.writeNow() })
  private readonly readOnly: boolean
  private readonly newId: () => string

  constructor (private readonly filePath: string, options: OwnNameStoreOptions = {}) {
    this.readOnly = options.readOnly === true
    this.newId = options.newId ?? (() => `n-${randomBytes(6).toString('hex')}`)
  }

  /** Reads the file once. A missing, unreadable or corrupt file leaves none; an entry this store would not have written is dropped. */
  load (): Promise<void> {
    this.loading ??= this.readFromDisk()
    return this.loading
  }

  private async readFromDisk (): Promise<void> {
    let parsed: unknown
    try {
      parsed = JSON.parse(await readFile(this.filePath, 'utf8'))
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') console.warn('[orivon] the added ways of writing addresses cannot be read:', error)
      return
    }
    if (!isRecord(parsed) || parsed['version'] !== FILE_VERSION || !Array.isArray(parsed['names'])) return
    const kept: OwnName[] = []
    for (const entry of parsed['names'] as unknown[]) {
      const read = readEntry(entry)
      if (read === null || kept.some((other) => other.id === read.id)) continue
      if (kept.length >= MAX_OWN_NAMES) break
      kept.push(read)
    }
    this.entries = kept
  }

  all (): readonly OwnName[] {
    return this.entries
  }

  add (draft: OwnNameDraft): OwnNameResult {
    if (this.readOnly) return { ok: false, reason: 'private' }
    if (this.entries.length >= MAX_OWN_NAMES) return { ok: false, reason: 'limit' }
    const check = checkOwnName(draft)
    if (!check.ok) return check
    this.entries = [...this.entries, { id: this.newId(), ...check.value }]
    this.commit()
    return { ok: true }
  }

  update (id: string, draft: OwnNameDraft): OwnNameResult {
    if (this.readOnly) return { ok: false, reason: 'private' }
    if (!this.entries.some((entry) => entry.id === id)) return { ok: false, reason: 'not-found' }
    const check = checkOwnName(draft)
    if (!check.ok) return check
    this.entries = this.entries.map((entry) => entry.id === id ? { id, ...check.value } : entry)
    this.commit()
    return { ok: true }
  }

  remove (id: string): OwnNameResult {
    if (this.readOnly) return { ok: false, reason: 'private' }
    if (!this.entries.some((entry) => entry.id === id)) return { ok: false, reason: 'not-found' }
    this.entries = this.entries.filter((entry) => entry.id !== id)
    this.commit()
    return { ok: true }
  }

  onChange (listener: () => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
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
      await writeFileAtomicAsync(this.filePath, JSON.stringify({ version: FILE_VERSION, names: this.entries }, null, 2))
    } catch (error) {
      console.error('[orivon] failed to persist the added ways of writing addresses:', error)
      throw error
    }
  }
}

/** One file entry, or null when a part is not what this store writes. Whether it opens is asked when it is offered: what an address can open changes with what is installed. */
function readEntry (entry: unknown): OwnName | null {
  if (!isRecord(entry)) return null
  const { id, name, written, opens } = entry
  if (typeof id !== 'string' || id === '' || id.length > MAX_OWN_NAME_ID_LENGTH) return null
  if (typeof name !== 'string' || typeof written !== 'string' || typeof opens !== 'string') return null
  const check = checkShape({ name, written, opens })
  return check.ok ? { id, ...check.value } : null
}

/** What the address bar offers for the text: one row for each way of writing it fits, in the person's order. */
export function ownNameOffers (store: Pick<OwnNameStore, 'all'>): NameOffers {
  return (text) => store.all().flatMap((entry) => {
    const url = offeredUrl(entry, text)
    return url === undefined ? [] : [{ title: text.trim().normalize('NFKC'), url, by: entry.name, icon: null }]
  })
}
