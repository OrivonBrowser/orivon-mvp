// The browser's half of the one-time move of the feeds an earlier version made into the Swarm node's page: each site's feeds were sealed in one credential file under a hash of the principal that made them, and
// the page keeps them under the id of the site the call serves. This reads that file, finds the principals the browser knows among the hashes, re-names each record by the id a call for its principal is handed, seals the records
// for the page's principal and offers them as one file the page reads, which the page confirms at its size once it holds them all. Only then are those records forgotten here, and the file removed when nothing is left in
// it. Records no known principal owns are left where they are, and so are the records of a principal a Delete or a removal ended and could not drop them for (listed by hash in a small file, until a later drop succeeds). A move the browser cannot make never keeps the node down (the feeds wait, and the next start offers them again): that is the one thing that
// differs from the earlier node's carry. Electron-free: the vault, the sealing and the report are given.
import { lstat, rm } from 'node:fs/promises'
import { readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomic } from '../../../broker/adapters/atomic-write.js'
import { OFFER_NOT_READY } from '../../../integrations/host-offer-wire.js'
import type { Imported } from '../../../integrations/host-offer-wire.js'
import type { HostOffer, OfferMaker } from '../../../main/integration-host/host-offer.js'
import type { CredentialVault } from '../../../main/keyring/credential-vault.js'
import { FEED_CARRY_PATH, FEED_CARRY_STATE, FEED_OWED_FILE, FEED_RECORDS_FILE } from '../integration/declaration.js'
import { callerHash } from '../publisher/feed-limits.js'

/** The words a report gives when the move did not happen; the reason is in the note's code. */
export const FEEDS_NOT_MOVED_WORDS = "The feeds an earlier version made were left where they are, and the Swarm node's page keeps none of them yet"
/** The words a report gives when a Delete or a removal could not drop the records an earlier version kept for what it ended (a Delete of a site, or an integration removed on its own); the reason is in the note's code. */
export const FEEDS_NOT_FORGOTTEN_WORDS = 'A Delete or a removal could not remove the feed keys an earlier version kept, and they stay where they are'
/** The records that name their site by a hash: a feed (`fk-<site>-<label>`) and the count of a site's writes (`fb-<site>`). */
const RECORD = /^(fk|fb)-([0-9a-f]{24})(-[0-9a-f]{24})?$/

/** What the browser lends the move: the principals that may hold a feed, and the id a call for each is handed. */
export interface FeedOwners {
  readonly principals: () => Promise<readonly string[]>
  /** The id a call for `principal` is handed by the host `host`, recorded for it so a Delete of the site tells it: none when the browser cannot name it now. */
  readonly siteIdOf: (principal: string, host: string) => string | undefined
}

export interface FeedCarryDeps extends Pick<FeedOwners, 'principals'> {
  /** The id a call for `principal` is handed by the page the move is for. */
  readonly siteIdOf: (principal: string) => string | undefined
  readonly folder: string
  readonly vault: (file: string) => Pick<CredentialVault, 'get' | 'has' | 'read' | 'remove' | 'ids'>
  /** Seals bytes for the page's principal; rejects with `notReady` while the browser cannot. */
  readonly seal: (plain: Uint8Array) => Promise<Uint8Array>
  readonly open: (sealed: Uint8Array) => Promise<Uint8Array>
  /** Whether a rejection of `seal` means the browser cannot seal yet. */
  readonly notReady: (error: unknown) => boolean
  readonly note: (secret: string) => void
  readonly say: (line: string) => void
  /** A move that did not happen, for the report: a closed code. */
  readonly refuse: (why: string) => void
}

type State = 'imported' | 'done'
/** How far the move went; once `imported`, the ids of the earlier file's records it moved (a state file written without them lists none). */
interface Carried { readonly state: State, readonly moved?: readonly string[] }

function readState (path: string): Carried | 'unreadable' | undefined {
  try {
    const { state, moved } = JSON.parse(readFileSync(path, 'utf8')) as { state?: unknown, moved?: unknown }
    if (state !== 'imported' && state !== 'done') return 'unreadable'
    if (moved === undefined) return { state }
    // A list that is not a list of strings was not written by this move: the file is left as it is.
    return Array.isArray(moved) && moved.every((id) => typeof id === 'string') ? { state, moved: moved as string[] } : 'unreadable'
  } catch (error) {
    return (error as { code?: unknown } | null)?.code === 'ENOENT' ? undefined : 'unreadable'
  }
}

/** What `callerHash` makes: the part of a record's id that names its principal. */
const HASH = /^[0-9a-f]{24}$/

/** The hashes of the principals a Delete or a removal ended and could not drop every record for, from the small file beside the move's state: hashes only, never a principal, an origin or a key. `unreadable` when the file is there and is not a list of hashes. */
export function readOwedFeeds (folder: string): ReadonlySet<string> | 'unreadable' {
  try {
    const { owed } = JSON.parse(readFileSync(join(folder, FEED_OWED_FILE), 'utf8')) as { owed?: unknown }
    return Array.isArray(owed) && owed.every((hash) => typeof hash === 'string' && HASH.test(hash)) ? new Set(owed as string[]) : 'unreadable'
  } catch (error) {
    return (error as { code?: unknown } | null)?.code === 'ENOENT' ? new Set() : 'unreadable'
  }
}

/** Writes the owed hashes, and removes the file once none is left. Throws when the file is there and cannot be read, so a list that cannot be read is never replaced by a shorter one. */
export function writeOwedFeeds (folder: string, change: (owed: Set<string>) => void): void {
  const owed = readOwedFeeds(folder)
  if (owed === 'unreadable') throw new Error('the owed list is not readable')
  const next = new Set(owed)
  change(next)
  const path = join(folder, FEED_OWED_FILE)
  if (next.size === 0) rmSync(path, { force: true })
  else writeFileAtomic(path, JSON.stringify({ owed: [...next].sort() }), 0o600)
}

const encoder = new TextEncoder()
type Records = Pick<CredentialVault, 'has' | 'read' | 'remove' | 'ids'>

/** An id the earlier file never holds (a record's id is a hash): asked of the vault only to learn whether it read the file, which answers `unreadable` to every id when it could not. */
const NO_RECORD = '?'

/** Whether the vault read the earlier file. A file it could not read (a transient read error, a later version's file, text that is no file) lists no id, which is not an empty file: nothing may be taken from it or concluded about it. */
async function fileRead (vault: Pick<CredentialVault, 'read'>): Promise<boolean> {
  return (await vault.read(NO_RECORD)).state !== 'unreadable'
}

/** Throws when the vault did not read the earlier file, so no drop against it counts as one that removed everything it was asked to. */
async function mustHaveRead (vault: Pick<CredentialVault, 'read'>): Promise<void> {
  if (!(await fileRead(vault))) throw new Error('the earlier file was not read')
}

/** Removes `ids` from the earlier file, each tried even when one fails (the vault puts back a record it could not remove), and the file itself once no feed record is left in it: what is left is the earlier list of uploads, which names no site that could still use it. The first failure is thrown after the last. Throws at once, and removes nothing, when the file was not read. */
async function forgetRecords (vault: Records, vaultPath: string, ids: Iterable<string>): Promise<void> {
  await mustHaveRead(vault)
  let failed: unknown
  for (const id of ids) {
    try {
      if (vault.has(id)) await vault.remove(id)
    } catch (error) {
      failed ??= error
    }
  }
  if (vault.ids().every((id) => !RECORD.test(id))) await rm(vaultPath, { force: true })
  if (failed !== undefined) throw failed
}

/**
 * Drops from the earlier file every record of `principals`, the principals a Delete or a removal ended: a feed's key (`fk-<hash of the principal>-<label>`) and the count of its writes (`fb-<hash of the principal>`), readable or not, and no other principal's. A
 * Delete made before the move ran (the node's page was off, or the move failed) is the only thing that reaches them: the page is told only the ids it handed, and the move offers nothing of a principal the browser no longer knows. Returns how many records went.
 */
export async function forgetEarlierFeeds (vault: Records, folder: string, principals: readonly string[]): Promise<number> {
  return await forgetFeedsOfHashes(vault, folder, principals.map(callerHash))
}

/** The same drop for principals named by their hashes alone, which is all a drop that is tried again holds: the principal itself is not kept. */
export async function forgetFeedsOfHashes (vault: Records, folder: string, hashes: readonly string[]): Promise<number> {
  // A file the vault could not read lists nothing, but it is not empty: the drop fails, and the file stays exactly as it is.
  await mustHaveRead(vault)
  const ids = vault.ids().filter((id) => hashes.some((hash) => id === `fb-${hash}` || id.startsWith(`fk-${hash}-`)))
  if (ids.length > 0) await forgetRecords(vault, join(folder, FEED_RECORDS_FILE), ids)
  return ids.length
}

const exists = async (path: string): Promise<boolean> => await lstat(path).then(() => true, () => false)
const sameBytes = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((byte, index) => byte === b[index])

export function feedCarryOffer (deps: FeedCarryDeps): OfferMaker {
  const vaultPath = join(deps.folder, FEED_RECORDS_FILE)
  const statePath = join(deps.folder, FEED_CARRY_STATE)

  /** The records of the vault a known principal owns, by the id they are offered under; never one of a principal a drop owes (`owed`). */
  async function owned (vault: ReturnType<FeedCarryDeps['vault']>, owed: ReadonlySet<string>): Promise<Map<string, string>> {
    const byHash = new Map<string, string>()
    for (const principal of await deps.principals()) byHash.set(callerHash(principal), principal)
    const found = new Map<string, string>()
    for (const id of vault.ids()) {
      const match = RECORD.exec(id)
      const principal = match?.[2] === undefined ? undefined : byHash.get(match[2])
      const siteId = principal === undefined ? undefined : deps.siteIdOf(principal)
      if (match === null || siteId === undefined || owed.has(match[2] as string)) continue
      found.set(id, `${match[1] as string}-${callerHash(siteId)}${match[3] ?? ''}`)
    }
    return found
  }

  const forget = async (vault: Records, ids: Iterable<string>): Promise<void> => { await forgetRecords(vault, vaultPath, ids) }

  /** Whether a Delete or a removal owes the drop of a principal any of `ids` belongs to, the list read afresh: one may have been written since the offer was made. A list that cannot be read owes them all. */
  const owesAny = (ids: Iterable<string>): boolean => {
    const owed = readOwedFeeds(deps.folder)
    if (owed === 'unreadable') return true
    for (const id of ids) {
      const hash = RECORD.exec(id)?.[2]
      if (hash !== undefined && owed.has(hash)) return true
    }
    return false
  }

  const record = (state: State, moved?: readonly string[]): void => { writeFileAtomic(statePath, JSON.stringify(moved === undefined ? { state } : { state, moved }), 0o600) }

  return async () => {
    const carried = readState(statePath)
    if (carried === 'unreadable' || carried?.state === 'done') return undefined
    if (!(await exists(vaultPath))) return undefined
    // A list of owed principals that cannot be read stops the move, as a state that cannot be read does: a record of one it names must never reach a site added again.
    const owed = readOwedFeeds(deps.folder)
    if (owed === 'unreadable') return undefined
    const vault = deps.vault(FEED_RECORDS_FILE)
    let moving: Map<string, string>
    const entries: Record<string, string> = {}
    try {
      // A file the vault could not read is not an empty one: nothing is moved or forgotten, the state stays as it is, and the next start reads the file again.
      if (!(await fileRead(vault))) throw new Error('locked')
      // The page held the records of an earlier run's offer when this browser stopped: exactly those go, however the principals and ids read now (a record whose id cannot be named now was moved all the same, and one the first offer never carried is not the move's). A state file that lists none keeps its earlier meaning: what the browser can name now.
      if (carried?.state === 'imported') {
        await forget(vault, carried.moved?.filter((id) => RECORD.test(id)) ?? (await owned(vault, owed)).keys())
        record('done')
        return undefined
      }
      moving = await owned(vault, owed)
      for (const [from, to] of moving) {
        // A Delete dropped this record since it was listed: it is no longer the move's, and its absence is not a locked store.
        if (!vault.has(from)) {
          moving.delete(from)
          continue
        }
        const value = await vault.get(from)
        // A record that cannot be opened now (the secret store is locked) is no reason to move the others without it: nothing is moved, and the next start asks again.
        if (value === undefined) throw new Error('locked')
        deps.note(value)
        const plain = encoder.encode(value)
        try {
          const sealed = await deps.seal(plain)
          if (!sameBytes(await deps.open(sealed), plain)) throw new Error('mismatch')
          entries[to] = Buffer.from(sealed).toString('base64')
        } finally {
          plain.fill(0)
        }
      }
    } catch (error) {
      if (deps.notReady(error)) return OFFER_NOT_READY
      deps.refuse(error instanceof Error && error.message === 'locked' ? 'feeds-locked' : 'feeds-not-sealed')
      return undefined
    }
    if (moving.size === 0) return undefined
    const bytes = encoder.encode(JSON.stringify({ v: 1, entries }))
    const offer: HostOffer = {
      offered: { files: [{ path: FEED_CARRY_PATH, size: bytes.length }], values: {} },
      // The bytes were sealed when the offer was made. A Delete that dropped a record since leaves the page nothing: it keeps none, and the next start offers again without the deleted site's. So does one whose drop is owed: its record is still here, and the principal is no site's to be handed it.
      read: async (path) => path === FEED_CARRY_PATH && [...moving.keys()].every((from) => vault.has(from)) && !owesAny(moving.keys()) ? new Blob([bytes]).stream() : undefined,
      imported: async (said: Imported) => {
        // A page that kept none of it (it says so, or lists nothing) leaves everything where it is; the next start offers it again.
        if (!said.ok || said.files.length !== 1 || said.files[0]?.path !== FEED_CARRY_PATH || said.files[0].size !== bytes.length) {
          deps.say('[orivon][carry] the page did not keep the feeds it was offered; they stay and the next start offers them again')
          deps.refuse('feeds-not-kept')
          return
        }
        // A Delete owes the drop of a principal this offer carried: nothing is forgotten here, and the next start offers the others again.
        if (owesAny(moving.keys())) {
          deps.say('[orivon][carry] a Delete of a site this offer carried is owed its drop; the feeds stay and the next start offers the others again')
          deps.refuse('feeds-not-kept')
          return
        }
        record('imported', [...moving.keys()])
        // From here the page holds them: a removal that does not finish is the next start's, and the word is answered all the same.
        try {
          await forget(vault, moving.keys())
          record('done')
          deps.say(`[orivon][carry] ${String(moving.size)} feed records were moved into the page and removed here`)
        } catch {
          deps.say('[orivon][carry] the feed records the page holds could not all be removed here; the next start tries again')
        }
      }
    }
    return offer
  }
}
