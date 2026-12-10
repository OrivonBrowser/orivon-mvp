// The browser's half of the one-time move of the feeds an earlier version made into the Swarm node's page: each site's feeds were sealed in one credential file under a hash of the principal that made them, and
// the page keeps them under the id of the site the call serves. This reads that file, finds the principals the browser knows among the hashes, re-names each record by the id a call for its principal is handed, seals the records
// for the page's principal and offers them as one file the page reads, which the page confirms at its size once it holds them all. Only then are those records forgotten here, and the file removed when nothing is left in
// it. Records no known principal owns are left where they are. A move the browser cannot make never keeps the node down (the feeds wait, and the next start offers them again): that is the one thing that
// differs from the earlier node's carry. Electron-free: the vault, the sealing and the report are given.
import { lstat, rm } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomic } from '../../../broker/adapters/atomic-write.js'
import { OFFER_NOT_READY } from '../../../integrations/host-offer-wire.js'
import type { Imported } from '../../../integrations/host-offer-wire.js'
import type { HostOffer, OfferMaker } from '../../../main/integration-host/host-offer.js'
import type { CredentialVault } from '../../../main/standards/model-providers/credential-vault.js'
import { FEED_CARRY_PATH, FEED_CARRY_STATE, FEED_RECORDS_FILE } from '../integration/declaration.js'
import { callerHash } from '../publisher/feed-limits.js'

/** The words a report gives when the move did not happen; the reason is in the note's code. */
export const FEEDS_NOT_MOVED_WORDS = "The feeds an earlier version made were left where they are, and the Swarm node's page keeps none of them yet"
/** The records that name their site by a hash: a feed (`fk-<site>-<label>`) and the count of a site's writes (`fb-<site>`). The list of references a site uploaded (`fu-`) is not carried. */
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
  readonly vault: (file: string) => Pick<CredentialVault, 'get' | 'has' | 'remove' | 'ids'>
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

function readState (path: string): State | 'unreadable' | undefined {
  try {
    const { state } = JSON.parse(readFileSync(path, 'utf8')) as { state?: unknown }
    return state === 'imported' || state === 'done' ? state : 'unreadable'
  } catch (error) {
    return (error as { code?: unknown } | null)?.code === 'ENOENT' ? undefined : 'unreadable'
  }
}

const encoder = new TextEncoder()
const exists = async (path: string): Promise<boolean> => await lstat(path).then(() => true, () => false)
const sameBytes = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((byte, index) => byte === b[index])

export function feedCarryOffer (deps: FeedCarryDeps): OfferMaker {
  const vaultPath = join(deps.folder, FEED_RECORDS_FILE)
  const statePath = join(deps.folder, FEED_CARRY_STATE)

  /** The records of the vault a known principal owns, by the id they are offered under. */
  async function owned (vault: ReturnType<FeedCarryDeps['vault']>): Promise<Map<string, string>> {
    const byHash = new Map<string, string>()
    for (const principal of await deps.principals()) byHash.set(callerHash(principal), principal)
    const found = new Map<string, string>()
    for (const id of vault.ids()) {
      const match = RECORD.exec(id)
      const principal = match?.[2] === undefined ? undefined : byHash.get(match[2])
      const siteId = principal === undefined ? undefined : deps.siteIdOf(principal)
      if (match === null || siteId === undefined) continue
      found.set(id, `${match[1] as string}-${callerHash(siteId)}${match[3] ?? ''}`)
    }
    return found
  }

  async function forget (vault: ReturnType<FeedCarryDeps['vault']>, ids: Iterable<string>): Promise<void> {
    for (const id of ids) if (vault.has(id)) await vault.remove(id)
    // Only the records of the earlier list of uploads are left when every feed went: it names no site that could still use it, and the file goes with it.
    const left = vault.ids().filter((id) => RECORD.test(id))
    if (left.length === 0) await rm(vaultPath, { force: true })
  }

  const record = (state: State): void => { writeFileAtomic(statePath, JSON.stringify({ state }), 0o600) }

  return async () => {
    const state = readState(statePath)
    if (state === 'done' || state === 'unreadable') return undefined
    if (!(await exists(vaultPath))) return undefined
    const vault = deps.vault(FEED_RECORDS_FILE)
    let moving: Map<string, string>
    const entries: Record<string, string> = {}
    try {
      moving = await owned(vault)
      if (state === 'imported') {
        await forget(vault, moving.keys())
        record('done')
        return undefined
      }
      for (const [from, to] of moving) {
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
      read: async (path) => path === FEED_CARRY_PATH ? new Blob([bytes]).stream() : undefined,
      imported: async (said: Imported) => {
        // A page that kept none of it (it says so, or lists nothing) leaves everything where it is; the next start offers it again.
        if (!said.ok || said.files.length !== 1 || said.files[0]?.path !== FEED_CARRY_PATH || said.files[0].size !== bytes.length) {
          deps.say('[orivon][carry] the page did not keep the feeds it was offered; they stay and the next start offers them again')
          deps.refuse('feeds-not-kept')
          return
        }
        record('imported')
        await forget(vault, moving.keys())
        record('done')
        deps.say(`[orivon][carry] ${String(moving.size)} feed records were moved into the page and removed here`)
      }
    }
    return offer
  }
}
