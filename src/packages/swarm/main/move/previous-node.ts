// The earlier Swarm node's wallet and storage, lent to the node's page once (`../../../../main/integration-host/host-offer.ts` is the door). A profile of the released
// version holds the node's folder (its keystore, the stamp counters of the batches the person bought, its chequebook) and the keystore's password sealed in a credential file
// beside it; the node now runs in a page that keeps its files in its own storage and its password sealed for its own principal. What is offered: the carried files
// (`previous-files.ts`), and the password re-sealed for the page's principal, so the password is never plain on this door and only the page can open it (`previous-key.ts`).
// The earlier files are removed only after the page says it holds every file at its size, and it said so after opening the keystore with the sealed password; a move that
// cannot finish leaves them where they are, and the node stays down: the door answers "failed" with the reason's code, never "none", so the page never makes a wallet of its own
// beside them, and the next start looks again. The trigger is the files: an offer is made at each start of the page's host while they are there and the move is not done,
// and the page takes it only into an empty store or one an interrupted copy left. While the browser cannot seal yet the move is neither tried nor recorded: the door answers "not
// ready" and is asked again, so the page waits for the earlier wallet and never starts on an empty store beside it. A page that could not finish its copy (it says so, and it took
// nothing) is no recorded failure: the page's node stays down, the report says why, and the next start offers the same files again; the browser's own refusals are recorded, and answered "failed" until a start no longer meets them.
// The state is a small file beside them, never a secret and never a path. No Electron: the secret store, the sealing and the report are given.

import { createReadStream, readFileSync } from 'node:fs'
import { lstat, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { writeFileAtomic } from '../../../../broker/adapters/atomic-write.js'
import { OFFER_NOT_READY, importedAll } from '../../../../integrations/host-offer-wire.js'
import type { Imported, OfferedFile } from '../../../../integrations/host-offer-wire.js'
import { offerFailed } from '../../../../main/integration-host/host-offer.js'
import type { HostOffer, OfferFailed, OfferMaker } from '../../../../main/integration-host/host-offer.js'
import type { CredentialVault } from '../../../../main/keyring/credential-vault.js'
import { KEYSTORE_PATH } from '../../node/keystore.js'
import { KEY_SECRET_NAME, NO_SECRET_STORE } from '../../node/import-offered.js'
import { toBase64 } from '../../node/secret.js'
import { Refused, carriedFiles, exists, removeCarried } from './previous-files.js'
import { NotReady, earlierKey } from './previous-key.js'

export { NotReady } from './previous-key.js'

/** Where an earlier version kept the node's folder and the credential file that sealed the key's password. */
export const PREVIOUS_FOLDER = 'swarm-node'
export const PREVIOUS_KEY_FILE = 'swarm-node-key.json'
/** Where the move's state is kept, beside the earlier files. */
export const MOVE_STATE_FILE = 'swarm-node-move.json'

/** The words a report gives when the move did not happen; the reason is in the note's code. */
export const NOT_MOVED_WORDS = "The earlier Swarm node's wallet and storage were left where they are, and the node stays down rather than make a wallet of its own"
/** The words a report gives when the page could not finish its copy: the node stays down and the next start offers the earlier node again. */
export const HELD_WORDS = "The earlier Swarm node could not be carried into the node's page, so the node stays down; the next start offers it again"
/** The words a report gives when this computer has no secret store to seal the earlier password with: the node runs with a key for this run, and a start that has a store moves the wallet in. */
export const NO_STORE_WORDS = "The earlier Swarm node's wallet stays where it is until this computer has a keyring to seal its password with; the node runs with a key for this run only"
/** The words a report gives when the page's node has a wallet of its own: it runs on it, and the earlier one stays in the profile. */
export const APART_WORDS = "An earlier Swarm node's wallet stays where it is in the profile: the node has a wallet of its own and runs on it"
/** The words a report gives while the move waits for the browser to be able to seal: the node page does not start until the earlier wallet is carried. */
export const WAITING_WORDS = "Waiting to carry the earlier Swarm node into the node's page; the node starts once it is carried"

type MoveState = { readonly state: 'imported', readonly plainKeys: boolean } | { readonly state: 'done' } | { readonly state: 'failed', readonly why: string }

export interface PreviousNodeDeps {
  /** The profile's folder. */
  readonly folder: string
  /** The earlier password's store, opened only when its file is there. */
  readonly vault: () => Pick<CredentialVault, 'get' | 'has'>
  /** Seals bytes for the node page's principal; rejects with `NotReady` while the browser cannot. */
  readonly seal: (plain: Uint8Array) => Promise<Uint8Array>
  /** Opens what `seal` made, to check it before it is lent. */
  readonly open: (sealed: Uint8Array) => Promise<Uint8Array>
  /** Told the password, so a log line or a report that came to hold it is scrubbed of it. */
  readonly note: (secret: string) => void
  /** One line for the log: counts and states, never a path and never a secret. */
  readonly say: (line: string) => void
  /** A move that did not happen, for the report: a short reason in `why` (lowercase letters, digits and hyphens). */
  readonly refuse: (why: string) => void
  /** A move the page could not finish, for the report: nothing is recorded, the node stays down and the next start offers the files again. `why` is a closed code. */
  readonly held: (why: string) => void
  /** A move this computer has no secret store for, for the report: nothing is recorded, and the node runs without the earlier wallet. */
  readonly unsealed: () => void
  /** The page's node has a wallet of its own, so the move will not happen, for the report: nothing is recorded and nothing is removed. */
  readonly apart: () => void
  /** A move that waits for the browser to be able to seal, for the report: told once for each maker, however often the door asks again. */
  readonly waiting: () => void
  /** A new password, for a key that was plain; a random one by default. */
  readonly generate?: () => string
}

/** A reason that is a short code, or `prepare-failed`: a report never keeps more of an error than this. */
const reasonOf = (error: unknown): string => {
  if (error instanceof Refused) return error.why
  const code = (error as { code?: unknown } | null)?.code
  return typeof code === 'string' && /^[a-z]{1,24}$/.test(code) ? `seal-${code}` : 'prepare-failed'
}

/** The state, or undefined before any move was tried. A file that cannot be read is a failure: when unsure, nothing is moved and nothing is deleted. */
export function readState (path: string): MoveState | undefined {
  let text: string
  try {
    text = readFileSync(path, 'utf8')
  } catch (error) {
    return (error as { code?: unknown } | null)?.code === 'ENOENT' ? undefined : { state: 'failed', why: 'state-unreadable' }
  }
  try {
    const { state, why, plainKeys } = JSON.parse(text) as { state?: unknown, why?: unknown, plainKeys?: unknown }
    if (state === 'imported') return { state, plainKeys: plainKeys === true }
    if (state === 'done') return { state }
    if (state === 'failed') return { state, why: typeof why === 'string' ? why : 'unknown' }
  } catch {
    // falls through
  }
  return { state: 'failed', why: 'state-unreadable' }
}

/**
 * The offer for the node page's host, made at each of its starts and asked again while it answers "not ready": nothing once a move has been tried (the state says so) or when
 * there is nothing to move, the earlier files' removal when an import was confirmed but the removal did not finish, "not ready" while the browser cannot seal the password yet
 * (its broker is not published, or its secret store is locked), and otherwise the files and the re-sealed password.
 */
export function previousNodeOffer (deps: PreviousNodeDeps): OfferMaker {
  const repository = join(deps.folder, PREVIOUS_FOLDER)
  const keyFile = join(deps.folder, PREVIOUS_KEY_FILE)
  const stateFile = join(deps.folder, MOVE_STATE_FILE)

  const record = (state: MoveState): void => { writeFileAtomic(stateFile, JSON.stringify(state), 0o600) }

  let waited = false
  /** The door's "not ready", with the log line and the report's note once. Nothing is recorded, so the next look asks again; this is the one place that answer is named. */
  const notReadyYet = (): typeof OFFER_NOT_READY => {
    if (!waited) {
      waited = true
      deps.say("[orivon][swarm-node] the earlier node's move waits until the browser can seal; the node page does not start before it is carried")
      deps.waiting()
    }
    return OFFER_NOT_READY
  }

  /**
   * The browser could not carry the earlier node: the reason is recorded and reported, the earlier files stay, and the door answers "failed" (never "none"), so the node page
   * stays down instead of making a wallet of its own beside them. The next start looks again.
   */
  const fail = (why: string): OfferFailed => {
    try {
      record({ state: 'failed', why })
    } catch {
      deps.say(`[orivon][swarm-node] the move's state could not be written (${why})`)
    }
    deps.say(`[orivon][swarm-node] the earlier node's wallet and storage were not moved: ${why}; they stay where they are, and the node stays down`)
    deps.refuse(why)
    return offerFailed(why)
  }

  /** This computer has no secret store to seal with: nothing is recorded, the earlier files stay, and the page, told why, runs its node with a key for this run. */
  const unsealed = (): OfferFailed => {
    deps.say("[orivon][swarm-node] the earlier node's wallet and storage were not moved: this computer has no secret store; they stay where they are, and the node runs with a key for this run")
    deps.unsealed()
    return offerFailed(NO_SECRET_STORE)
  }

  /** A state file nobody can read: nothing is recorded over it, and the node stays down. */
  const unreadable = (why: string): OfferFailed => {
    deps.refuse(why)
    return offerFailed(why)
  }

  /** The page could not carry the earlier node in: nothing is recorded, so the next start offers it again, and the report says why and that the node stays down. */
  const held = (why: string): void => {
    deps.say(`[orivon][swarm-node] the page could not carry the earlier node in: ${why}; the earlier files stay and the next start offers them again`)
    deps.held(why)
  }

  /** Removes the earlier files, then says so. A removal that does not finish leaves the state as it is, and the next start finishes it. */
  async function finish (moved: string, plainKeys: boolean): Promise<void> {
    try {
      await removeCarried(repository, plainKeys)
      await rm(keyFile, { force: true })
      record({ state: 'done' })
      deps.say(`[orivon][swarm-node] the earlier node's wallet and storage were moved into the node's page (${moved}) and the earlier copies were removed`)
    } catch {
      deps.say("[orivon][swarm-node] the earlier node's files could not all be removed; the next start tries again")
    }
  }

  async function prepare (): Promise<{ files: OfferedFile[], values: Record<string, string>, made: Uint8Array | undefined, plainKeys: boolean }> {
    if (!(await exists(repository))) return { files: [], values: {}, made: undefined, plainKeys: false }
    const files = await carriedFiles(repository)
    const key = await earlierKey({ root: repository, vault: deps.vault, ...(deps.generate === undefined ? {} : { generate: deps.generate }) }, await exists(keyFile))
    if (key === undefined) {
      // State files with no key to open them are not "nothing": the key may be somewhere this does not read.
      if (files.length > 0) throw new Refused('no-key-found')
      return { files, values: {}, made: undefined, plainKeys: false }
    }
    deps.note(key.password)
    const plain = Uint8Array.from(Buffer.from(key.password, 'hex'))
    const values: Record<string, string> = {}
    try {
      const sealed = await deps.seal(plain)
      const opened = await deps.open(sealed)
      if (opened.length !== plain.length || !opened.every((byte, index) => byte === plain[index])) throw new Refused('seal-mismatch')
      values[KEY_SECRET_NAME] = toBase64(sealed)
    } finally {
      plain.fill(0)
    }
    if (key.made) files.push({ path: KEYSTORE_PATH, size: key.keystore.length })
    return { files, values, made: key.made ? key.keystore : undefined, plainKeys: key.plainIsThis }
  }

  return async () => {
    const state = readState(stateFile)
    if (state?.state === 'imported') {
      await finish('confirmed earlier', state.plainKeys)
      return undefined
    }
    if (state?.state === 'done') return undefined
    if (!(await exists(repository)) && !(await exists(keyFile))) return undefined
    // A move that failed before is looked at again: the earlier files are still owed, and whatever kept them (a locked secret store, a key that did not open) may be gone. A state file
    // that cannot be read is no state to retry from: when unsure nothing is moved, and the node stays down.
    if (state?.state === 'failed' && state.why === 'state-unreadable') return unreadable(state.why)
    let prepared: Awaited<ReturnType<typeof prepare>>
    try {
      prepared = await prepare()
    } catch (error) {
      if (error instanceof NotReady) return notReadyYet()
      const why = reasonOf(error)
      return why === NO_SECRET_STORE ? unsealed() : fail(why)
    }
    const { files, values, made, plainKeys } = prepared
    if (files.length === 0 && Object.keys(values).length === 0) {
      await finish('nothing in them', plainKeys)
      return undefined
    }
    const listed = new Set(files.map((file) => file.path))
    const moved = `${String(files.length)} files, ${String(files.reduce((sum, file) => sum + file.size, 0))} bytes, the key`
    const offer: HostOffer = {
      offered: { files, values },
      read: async (path) => {
        if (!listed.has(path)) return undefined
        if (made !== undefined && path === KEYSTORE_PATH) return new Blob([made.slice()]).stream()
        const real = join(repository, ...path.split('/'))
        if (!(await lstat(real)).isFile()) return undefined
        return Readable.toWeb(createReadStream(real)) as ReadableStream<Uint8Array>
      },
      imported: async (said: Imported) => {
        if (!said.ok && said.apart === true) {
          deps.say("[orivon][swarm-node] the node has a wallet of its own and runs on it; the earlier node's files stay where they are")
          deps.apart()
          return
        }
        if (!said.ok) {
          held('page-did-not-import')
          return
        }
        if (!importedAll(files, said.files)) {
          held('page-files-differ')
          throw new Error('the page holds other files than were offered')
        }
        try {
          record({ state: 'imported', plainKeys })
        } catch (error) {
          deps.say("[orivon][swarm-node] the move's confirmation could not be written; the earlier files stay")
          throw error
        }
        await finish(moved, plainKeys)
      }
    }
    return offer
  }
}
