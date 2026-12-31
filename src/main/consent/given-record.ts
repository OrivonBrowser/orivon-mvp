// What each site of `./given-sites.ts` has held or been asked about in this profile, by key: a group of a standard code, a capability, or the site refused
// whole. What is in the record is not given again with no question: once it is gone, the person took it back.
import { mkdirSync, readFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { writeFileAtomic } from '../../broker/adapters/atomic-write.js'
import { errnoOf } from '../../broker/errors.js'

const FILE_VERSION = 1

export const groupKey = (code: string, group: string): string => `${code}/${group}`
export const capabilityKey = (kind: string): string => `capability/${kind}`
/** The person closed the site's first question with every switch off. */
export const REFUSED_KEY = 'site/refused'

export class GivenRecord {
  private readonly sites = new Map<string, Set<string>>()
  /** The file is there and does not read: what the person took back is unknown, so everything counts as recorded. */
  private unreadable = false

  /** `filePath` undefined keeps the record in memory only, for a private session. */
  constructor (private readonly filePath?: string) {
    if (filePath === undefined) return
    try {
      const parsed = JSON.parse(readFileSync(filePath, 'utf8')) as { version?: unknown, sites?: unknown } | null
      if (parsed?.version !== FILE_VERSION || typeof parsed.sites !== 'object' || parsed.sites === null) throw new Error('not a record of given permissions')
      for (const [origin, keys] of Object.entries(parsed.sites)) {
        if (Array.isArray(keys)) this.sites.set(origin, new Set(keys.filter((key) => typeof key === 'string')))
      }
    } catch (error) {
      if (errnoOf(error) === 'ENOENT') return
      this.unreadable = true
      console.error('[consent] the record of the permissions given to sites could not be read, so they are asked about:', error)
    }
  }

  has (origin: string, key: string): boolean {
    return this.unreadable || this.sites.get(origin)?.has(key) === true
  }

  add (origin: string, keys: readonly string[]): void {
    const held = this.sites.get(origin) ?? new Set<string>()
    const before = held.size
    for (const key of keys) held.add(key)
    if (held.size === before) return
    this.sites.set(origin, held)
    this.persist()
  }

  /** Back to a profile that was given nothing yet, for one site or, with no origin, for all. */
  forget (origin?: string): void {
    if (origin === undefined) {
      if (this.sites.size === 0 && !this.unreadable) return
      this.sites.clear()
      this.unreadable = false
    } else if (!this.sites.delete(origin)) return
    this.persist()
  }

  /** Never throws: a record the disk refused still holds for this run. A file that could not be read is left as it is. */
  private persist (): void {
    if (this.filePath === undefined || this.unreadable) return
    try {
      mkdirSync(dirname(this.filePath), { recursive: true })
      writeFileAtomic(this.filePath, JSON.stringify({ version: FILE_VERSION, sites: Object.fromEntries([...this.sites].map(([origin, keys]) => [origin, [...keys]])) }, null, 2))
    } catch (error) {
      console.error('[consent] the record of the permissions given to sites could not be saved:', error)
    }
  }
}
