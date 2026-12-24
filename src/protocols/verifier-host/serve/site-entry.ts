// What `Sites` keeps for one mounted name in one partition, and the forgetting of a name in every partition.

import type { LoadProgress } from '../../resolution/progress.js'
import type { SiteRecord } from './sites.js'
import { STALE_SERVE_MS } from './site-limits.js'

/** A mount no page load asked for: it starts nothing ahead and remembers nothing. */
export const NO_PAGE = { page: false, ahead: false } as const

export interface Entry {
  /** The name this mount is of, kept so that every partition's mount of it can be forgotten. */
  readonly host: string
  /** Who asked for the mount: `page` once a page load the person started waits for it, `ahead` when one began it (`early-walk.ts`). */
  readonly asked: { page: boolean, readonly ahead: boolean }
  /** The mount this entry is currently waiting on: the very first one for this key, once there is no `good` yet. Once `good`
   * exists, a request within `SITE_TTL_MS` still reads this directly (it is the already-resolved record), so only the stale
   * case has to look at `good`. */
  settled: Promise<SiteRecord>
  /** Past this, `settled` is no longer served with no check at all. */
  expires: number
  /** True once `settled` has rejected. `expires` then marks when a fresh
   * attempt may start, not "still good". */
  failed: boolean
  /** The last successful mount for this key. Never cleared by a failed
   * re-prove: the whole point of keeping it is to answer with something
   * proven while a retry is pending. Explicit `| undefined`, not an
   * optional property: this codebase's `exactOptionalPropertyTypes`
   * distinguishes "absent" from "present and undefined", and this entry
   * always assigns one or the other rather than omitting the key. */
  good: SiteRecord | undefined
  /**
   * A background re-prove that landed on other bytes than `good` was served from (another root, row or check), kept
   * apart: `good` goes on describing what the open document runs until the person loads the page again.
   */
  moved: SiteRecord | undefined
  /** A re-prove already running -- kept apart from `expires`, so a stale request is served the same fast way whether or not one is in
   * flight (`expires` alone would make the second stale caller wait on a re-prove the first only started as a side effect). It
   * answers the record it found, for a caller that joins it (`proveNow`). */
  revalidating: Promise<SiteRecord> | undefined
  /** Paces a FAILED revalidation's retry; checked only once nothing is
   * currently revalidating. */
  retryAt: number | undefined
  /** Present on a mount held to one record (`LoadChoice.only`), which is what `held` looks for. */
  readonly held?: { readonly host: string, readonly partition: string }
  /** Present on a mount that was not for a page the person opened: a page that asks for the same name aborts it, and the mount then waits for any place if it was still waiting for the others'. */
  readonly toPage?: AbortController
  /** The steps of the mount `settled` first waited on, for a page load that joins it before it ends. Gone once a re-prove replaced the record. */
  progress?: LoadProgress | undefined
  /** Ends the mount `settled` first waited on, when the last caller waiting for it has stopped waiting. */
  readonly stop: AbortController
  /** The callers waiting on the mount now, those that can stop waiting and those that cannot. */
  waiters: number
  /** The mount `settled` first waited on has not ended yet. */
  pending: boolean
}

/**
 * Whether `entry` already holds what a read the shell makes for itself, with no page behind it, may be served at `now`: a fresh entry it may join (a failed one only when no retry is asked), or
 * a good record not too old to serve. With neither the read is mounted in no space, so it never starts a mount, a re-prove or a remembered failure under the site's own key.
 */
export function servesOwnRead (entry: Entry | undefined, now: number, retry: boolean): boolean {
  if (entry === undefined) return false
  return (entry.expires > now && !(retry && entry.failed)) || (entry.good !== undefined && now - entry.good.mountedAt <= STALE_SERVE_MS)
}

/** Drops every entry of `host` from `entries`, whatever its partition or choice, and says how many there were. */
export function forgetHost (entries: Map<string, Entry>, host: string): number {
  let forgotten = 0
  for (const [key, entry] of entries) {
    if (entry.host !== host) continue
    entries.delete(key)
    forgotten += 1
  }
  return forgotten
}

/** Drops every entry whose host `matches`, whatever its partition or choice, and says how many there were. */
export function forgetHostsWhere (entries: Map<string, Entry>, matches: (host: string) => boolean): number {
  let forgotten = 0
  for (const [key, entry] of entries) {
    if (!matches(entry.host)) continue
    entries.delete(key)
    forgotten += 1
  }
  return forgotten
}

/** Drops every entry whose mount, or the newer one kept apart from it, read its bytes through an integration whose row is one of `rows` (`ServedFrom.via`), and says how many there were. */
export function forgetServedVia (entries: Map<string, Entry>, rows: ReadonlySet<string>): number {
  const readThrough = (record: SiteRecord | undefined): boolean => {
    const via = record?.site.servedFrom?.via
    return via !== undefined && rows.has(via.id)
  }
  let forgotten = 0
  for (const [key, entry] of entries) {
    if (!readThrough(entry.good) && !readThrough(entry.moved)) continue
    entries.delete(key)
    forgotten += 1
  }
  return forgotten
}

/**
 * Waits for `waited`, which is `entry`'s mount or a load that follows it, on behalf of one caller. A caller with a signal stops waiting when it fires. When the last
 * caller of a mount still being made has stopped waiting, the mount stops with it and is forgotten (never remembered as a failure, which would be served to the next
 * ask), so the places it holds are free at once.
 */
export async function holdFor (entries: Map<string, Entry>, key: string, entry: Entry, waited: Promise<SiteRecord>, signal: AbortSignal | undefined): Promise<SiteRecord> {
  entry.waiters++
  try {
    if (signal === undefined) return await waited
    return await new Promise<SiteRecord>((resolve, reject) => {
      const stopped = (): void => { reject(signal.reason) }
      signal.addEventListener('abort', stopped, { once: true })
      waited.then(resolve, reject).finally(() => { signal.removeEventListener('abort', stopped) }).catch(() => {})
    })
  } finally {
    entry.waiters--
    if (entry.waiters === 0 && entry.pending && signal?.aborted === true) {
      entry.stop.abort(signal.reason)
      if (entries.get(key) === entry) entries.delete(key)
    }
  }
}
