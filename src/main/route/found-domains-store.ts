// The record of found domains, kept across restarts in `found-domains.json` under the profile (memory only in a private session). Disposable:
// plain JSON, tied to nothing but Node. A file that cannot be read as a whole is read as no record, said once to the person's report, and a copy
// of it is kept beside it before anything is written over it; a record in it that this build does not know is left out, so nothing acts for it.

import { copyFileSync, mkdirSync, readFileSync, statSync } from 'node:fs'
import { dirname } from 'node:path'
import { writeFileAtomic } from '../../broker/adapters/atomic-write.js'
import { MAX_FOUND_DOMAINS, readFound } from '../../protocols/found-domains.js'
import type { FoundDomain } from '../../protocols/found-domains.js'
import { noteProblem } from '../diagnostics/problem-hook.js'

export const FOUND_DOMAINS_FILE = 'found-domains.json'
const FILE_VERSION = 1
/** A file past this is not one this build wrote: a full record is a few kilobytes. */
const MAX_BYTES = 64 * 1024

export class FoundDomainsStore {
  readonly #path: string | undefined
  readonly #log: (message: string) => void

  /** An undefined path keeps the record in memory only, for a private session. */
  constructor (path: string | undefined, log: (message: string) => void = (message) => { console.error(message) }) {
    this.#path = path
    this.#log = log
  }

  /** What the file holds that this build can read, at most `MAX_FOUND_DOMAINS`, each domain once. A missing file is no record; one that cannot be read is no record, noted. */
  read (): FoundDomain[] {
    if (this.#path === undefined) return []
    let parsed: unknown
    try {
      if (statSync(this.#path).size > MAX_BYTES) throw new Error('the file is larger than this build writes')
      parsed = JSON.parse(readFileSync(this.#path, 'utf8'))
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
      this.#setAside(error)
      return []
    }
    const listed = typeof parsed === 'object' && parsed !== null && (parsed as { version?: unknown }).version === FILE_VERSION ? (parsed as { found?: unknown }).found : undefined
    if (!Array.isArray(listed)) {
      this.#setAside(new Error('not a record of found domains'))
      return []
    }
    const list: FoundDomain[] = []
    for (const item of listed) {
      const entry = readFound(item)
      if (entry !== undefined && list.length < MAX_FOUND_DOMAINS && !list.some((held) => held.domain === entry.domain)) list.push(entry)
    }
    return list
  }

  /** Whether the record is on disk as `list` says: true for a private session, which keeps none. A failure is logged and the caller goes on with its memory, which says what the person was shown. */
  write (list: readonly FoundDomain[]): boolean {
    if (this.#path === undefined) return true
    try {
      mkdirSync(dirname(this.#path), { recursive: true })
      writeFileAtomic(this.#path, JSON.stringify({ version: FILE_VERSION, found: list }, null, 2))
      return true
    } catch (error) {
      this.#log(`[route] could not save the domains found for a proxy: ${error instanceof Error ? error.message : String(error)}`)
      return false
    }
  }

  #setAside (reason: unknown): void {
    this.#log(`[route] the domains found for a proxy cannot be read, so none is known: ${reason instanceof Error ? reason.message : String(reason)}`)
    try {
      if (this.#path !== undefined) copyFileSync(this.#path, `${this.#path}.corrupt`)
    } catch (error) {
      this.#log(`[route] could not keep a copy of the unreadable domains found for a proxy: ${error instanceof Error ? error.message : String(error)}`)
    }
    noteProblem({ area: 'names', code: 'found-domains-unread', summary: 'Orivon could not read the domains it had found for a proxy, so it knows none until a proxy opens one again.' })
  }
}
