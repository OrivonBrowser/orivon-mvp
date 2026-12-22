// Which publisher keys may run a Bare worker with no question: reads the allow-list, keeps the last good copy in the
// profile, re-reads it hourly, and answers whether an origin's key is listed now (allow-list-format.ts says what a
// list is). Electron-free: the read and the store come in through `deps`, and allow-list-runner.ts makes the real ones.
// The key's apps lose their no-prompt grant at the next read that drops it, or when the copy is 24 hours old.
import { BUILTIN_ADDRESSES } from '../../protocols/builtin.js'
import { canonicalKey } from '../../protocols/ipfs/names.js'
import { parseBareAllowList } from './allow-list-format.js'
import type { StoredAllowList } from './allow-list-format.js'

export interface BareAllowListStatus {
  /**
   * `unset`: the build has no list. `never-read`: no copy of it has ever been read. `fresh`: the copy was read within
   * the last two refresh periods. `stale`: older than that, so a refresh has failed; it still counts. `expired`: 24
   * hours old, so no key is listed.
   */
  readonly state: 'unset' | 'never-read' | 'fresh' | 'stale' | 'expired'
  /** When the copy was read, in milliseconds; null before the first read. */
  readonly readAt: number | null
  /** How many keys the copy lists; none of them counts once it has `expired`. */
  readonly keys: number
  /** Why the last attempt to read the list did not give a new one; null when it did, or none was made. */
  readonly lastError: string | null
}

export interface BareAllowList {
  /** The normalised key when `origin` is `https://<label>.ipns.orivon` and its key is listed now; else null. */
  listedKeyOf (origin: string): string | null
  /** Called after every change to the set of listed keys, whether by a read or by the copy expiring. Returns the way to stop. */
  onChange (listener: () => void): () => void
  status (): BareAllowListStatus
  /** Reads the kept copy, then the list, and then reads it again every hour. */
  start (): void
  stop (): void
}

/** What reading the list's file gave: its JSON, or why not. The same shape as `FetchedJson` in `../browsing/score-provider-client.ts`. */
export type AllowListRead =
  | { readonly kind: 'ok', readonly body: unknown }
  | { readonly kind: 'missing' }
  | { readonly kind: 'failed', readonly reason: string }

export interface BareAllowListStore {
  /** The kept copy; undefined when there is none, or what is there cannot be trusted. */
  read (): StoredAllowList | undefined
  /** Throws when the copy cannot be kept. */
  write (copy: StoredAllowList): void
}

export interface BareAllowListDeps {
  /** Reads the list's file, never rejects; null when the build has no list. */
  readonly readList: (() => Promise<AllowListRead>) | null
  readonly store: BareAllowListStore
  readonly now?: () => number
  /** How long after a read the next one is made; `REFRESH_MS` unless a test build asks for less. A failed read is retried after `RETRY_MS`, or this when it is shorter. */
  readonly refreshMs?: number
}

export const REFRESH_MS = 60 * 60_000
/** After a read that failed the next comes sooner: an IPNS name often answers only at a second try. */
export const RETRY_MS = 10 * 60_000
export const EXPIRES_AFTER_MS = 24 * 60 * 60_000
const STALE_AFTER_MS = 2 * REFRESH_MS

/** How far ahead of the clock a copy's read may be dated and still count: a clock that was corrected, not one set back. */
const SKEW_MS = 5 * 60_000

interface Held {
  readonly readAt: number
  readonly issued: number
  readonly keys: ReadonlySet<string>
}

const NONE: ReadonlySet<string> = new Set()

/** The key an origin is named by, only for `https://<label>.ipns.orivon` in its one spelling. */
function ipnsKeyOfOrigin (origin: string): string | null {
  if (origin.length > 100) return null
  let host: string
  try {
    const url = new URL(origin)
    if (url.origin !== origin) return null
    host = url.hostname
  } catch {
    return null
  }
  const served = BUILTIN_ADDRESSES.servedName(host)
  if (served?.namespace !== 'ipns:') return null
  const key = canonicalKey(served.name)
  return key !== undefined && BUILTIN_ADDRESSES.originFor('ipns', key) === origin ? key : null
}

function sameKeys (a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  return a.size === b.size && [...a].every((key) => b.has(key))
}

function describe (error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function createBareAllowList (deps: BareAllowListDeps): BareAllowList {
  const now = deps.now ?? Date.now
  const refreshMs = deps.refreshMs ?? REFRESH_MS
  const retryMs = Math.min(RETRY_MS, refreshMs)
  const listeners = new Set<() => void>()
  let held: Held | undefined
  let lastError: string | null = null
  let listed: ReadonlySet<string> = NONE
  let running = false
  // Bumped by every start and stop, so a read that was begun before one never writes its answer.
  let generation = 0
  let reading: number | undefined
  let nextRead: ReturnType<typeof setTimeout> | undefined
  let expiry: ReturnType<typeof setTimeout> | undefined

  function write (copy: StoredAllowList): void {
    try {
      deps.store.write(copy)
    } catch (error) {
      lastError = `The list could not be kept on disk: ${describe(error)}`
    }
  }

  /**
   * A read dated ahead of the clock would count for longer than 24 hours. Within `SKEW_MS` it counts from now; further
   * ahead it is expired, so a clock set back never lengthens a copy. The changed date is written back.
   */
  function clampReadAt (): void {
    if (held === undefined) return
    const ahead = held.readAt - now()
    if (ahead <= 0) return
    held = { ...held, readAt: ahead > SKEW_MS ? now() - EXPIRES_AFTER_MS : now() }
    write({ readAt: held.readAt, issued: held.issued, keys: [...held.keys] })
  }

  function state (): BareAllowListStatus['state'] {
    if (deps.readList === null) return 'unset'
    if (held === undefined) return 'never-read'
    clampReadAt()
    const age = now() - held.readAt
    return age >= EXPIRES_AFTER_MS ? 'expired' : age >= STALE_AFTER_MS ? 'stale' : 'fresh'
  }

  function listedNow (): ReadonlySet<string> {
    const current = state()
    return held === undefined || current === 'unset' || current === 'expired' ? NONE : held.keys
  }

  /** Tells the listeners when the set of listed keys is not the one they were last told of. */
  function settle (): void {
    const next = listedNow()
    if (sameKeys(next, listed)) return
    listed = next
    for (const listener of [...listeners]) {
      try {
        listener()
      } catch (error) {
        console.error('[bare allow-list] a listener failed:', error)
      }
    }
  }

  function armExpiry (): void {
    clearTimeout(expiry)
    expiry = undefined
    if (!running || held === undefined) return
    const left = held.readAt + EXPIRES_AFTER_MS - now()
    if (left <= 0) return
    expiry = setTimeout(settle, left + 1)
    expiry.unref()
  }

  function keep (copy: StoredAllowList): void {
    held = { readAt: copy.readAt, issued: copy.issued, keys: new Set(copy.keys) }
    write(copy)
  }

  /** One read of the list. True when it gave a new copy. */
  async function refresh (): Promise<boolean> {
    if (deps.readList === null || reading === generation) return false
    const mine = generation
    reading = mine
    let answer: AllowListRead
    try {
      answer = await deps.readList()
    } catch (error) {
      answer = { kind: 'failed', reason: describe(error) }
    }
    if (mine !== generation) return false
    reading = undefined
    let gave = false
    if (answer.kind === 'ok') {
      const parsed = parseBareAllowList(answer.body, now())
      if (parsed.ok && held !== undefined && parsed.list.issued < held.issued) {
        lastError = 'The list was refused: it was issued before the one in hand.'
      } else if (parsed.ok) {
        lastError = null
        keep({ readAt: now(), issued: parsed.list.issued, keys: parsed.list.keys })
        gave = true
      } else {
        lastError = `The list was refused: ${parsed.reason}.`
      }
    } else {
      lastError = answer.kind === 'missing' ? 'The list is not published at its name.' : `The list could not be read: ${answer.reason}.`
    }
    armExpiry()
    settle()
    return gave
  }

  function schedule (ms: number): void {
    clearTimeout(nextRead)
    nextRead = setTimeout(() => { readAgain() }, ms)
    nextRead.unref()
  }

  function readAgain (): void {
    const mine = generation
    refresh().then((gave) => { if (running && mine === generation) schedule(gave ? refreshMs : retryMs) }).catch((error: unknown) => { console.error('[bare allow-list] a read failed:', error) })
  }

  return {
    listedKeyOf (origin) {
      const key = ipnsKeyOfOrigin(origin)
      return key !== null && listedNow().has(key) ? key : null
    },
    onChange (listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    status () {
      return { state: state(), readAt: held?.readAt ?? null, keys: held?.keys.size ?? 0, lastError }
    },
    start () {
      if (running) return
      running = true
      generation += 1
      if (deps.readList === null) return
      try {
        const stored = deps.store.read()
        if (stored !== undefined) {
          held = { readAt: stored.readAt, issued: stored.issued, keys: new Set(stored.keys) }
          clampReadAt()
        }
      } catch (error) {
        lastError = `The kept copy could not be read: ${describe(error)}`
      }
      armExpiry()
      settle()
      readAgain()
    },
    stop () {
      if (!running) return
      running = false
      generation += 1
      reading = undefined
      clearTimeout(nextRead)
      clearTimeout(expiry)
      nextRead = undefined
      expiry = undefined
    }
  }
}
