// The earlier node's files, lent to the node's page once (`../../../../main/integration-host/host-offer.ts` is the door). A profile of an earlier version holds the
// node's repository in a folder of the profile and the secret that seals the node's keys in a credential file beside it; the node now runs in a page that keeps its
// repository in its own storage and its secret sealed for its own principal. What is offered here: the repository's files, and the secret re-sealed for the page's
// principal, so the secret is never plain on this door and only the page can open it. The earlier files are removed only after the page says it holds every file at
// its size; a move the browser cannot make leaves them where they are and the node down: the door answers "failed" with the reason's code, never "none", and the next start looks again. While the browser cannot seal yet the move is neither tried nor recorded: the
// door answers "not ready" and is asked again, so the page waits for the earlier node and never starts on empty storage beside it. A page that could not finish its copy
// (it says so, and it took nothing) is no recorded failure: the page's node stays down, the report says why, and the next start offers the same files again. The
// earlier files themselves say whether there is a move to make (no flag): it runs while they are there and the move is not done. The state is a small file beside them,
// never a secret and never a path. No Electron: the secret store, the sealing and the report are given.

import { createReadStream, readFileSync } from 'node:fs'
import { lstat, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { writeFileAtomic } from '../../../../broker/adapters/atomic-write.js'
import { MAX_OFFERED_FILES, OFFER_NOT_READY, importedAll } from '../../../../integrations/host-offer-wire.js'
import type { Imported, OfferedFile } from '../../../../integrations/host-offer-wire.js'
import { offerFailed } from '../../../../main/integration-host/host-offer.js'
import type { HostOffer, OfferFailed, OfferMaker } from '../../../../main/integration-host/host-offer.js'
import type { CredentialVault } from '../../../../main/standards/model-providers/credential-vault.js'
import { KEY_SECRET } from '../../node/config.js'
import { KEY_SECRET_NAME } from '../../node/import-offered.js'

/** Where an earlier version kept the node's repository, the credential file that sealed its key's secret, and the name of the secret in it. */
export const PREVIOUS_FOLDER = 'ipfs-node'
export const PREVIOUS_KEY_FILE = 'ipfs-node-key.json'
export const PREVIOUS_KEY_ID = 'ipfs-node-keys'
/** Where the move's state is kept, beside the earlier files. */
export const MOVE_STATE_FILE = 'ipfs-node-move.json'

/** The words a report gives when the move did not happen; the reason is in the note's code. */
export const NOT_MOVED_WORDS = "The earlier IPFS node's data was left where it is, and the node stays down rather than start empty"
/** The words a report gives when the page could not finish its copy: the node stays down and the next start offers the earlier node again. */
export const HELD_WORDS = "The earlier IPFS node's data could not be carried into the node's page, so the node stays down; the next start offers it again"
/** The words a report gives while the move waits for the browser to be able to seal: the node page does not start until the earlier node is carried. */
export const WAITING_WORDS = "Waiting to carry the earlier IPFS node into the node's page; the node starts once it is carried"

type MoveState = { readonly state: 'imported' | 'done' } | { readonly state: 'failed', readonly why: string }

export interface PreviousNodeDeps {
  /** The profile's folder. */
  readonly folder: string
  /** The earlier node's secret store, opened only when its file is there. */
  readonly vault: () => Pick<CredentialVault, 'get' | 'has'>
  /** Seals bytes for the node page's principal; rejects when it cannot. */
  readonly seal: (plain: Uint8Array) => Promise<Uint8Array>
  /** Opens what `seal` made, to check it before it is lent. */
  readonly open: (sealed: Uint8Array) => Promise<Uint8Array>
  /** Told the secret, so a log line or a report that came to hold it is scrubbed of it. */
  readonly note: (secret: string) => void
  /** One line for the log: counts and states, never a path and never a secret. */
  readonly say: (line: string) => void
  /** A move that did not happen, for the report: a short reason in `why` (lowercase letters, digits and hyphens). */
  readonly refuse: (why: string) => void
  /** A move the page could not finish, for the report: nothing is recorded, the node stays down and the next start offers the files again. `why` is a closed code. */
  readonly held: (why: string) => void
  /** A move that waits for the browser to be able to seal, for the report: told once for each maker, however often the door asks again. */
  readonly waiting: () => void
}

/** What `seal` throws while the browser cannot seal yet (its broker is not published): the offer is "not ready", asked again, and nothing is recorded. */
export class NotReady extends Error {
  constructor () {
    super('the browser is not ready to seal')
    this.name = 'NotReady'
  }
}

/** A reason the move cannot go on, in words a report may keep. */
class Refused extends Error {
  constructor (readonly why: string) {
    super(why)
    this.name = 'Refused'
  }
}

const exists = async (path: string): Promise<boolean> => await lstat(path).then(() => true, () => false)

/** The state, or undefined before any move was tried. A file that cannot be read is a failure: when unsure, nothing is moved and nothing is deleted. */
function readState (path: string): MoveState | undefined {
  let text: string
  try {
    text = readFileSync(path, 'utf8')
  } catch (error) {
    return (error as { code?: unknown } | null)?.code === 'ENOENT' ? undefined : { state: 'failed', why: 'state-unreadable' }
  }
  try {
    const { state, why } = JSON.parse(text) as { state?: unknown, why?: unknown }
    if (state === 'imported' || state === 'done') return { state }
    if (state === 'failed') return { state, why: typeof why === 'string' ? why : 'unknown' }
  } catch {
    // falls through
  }
  return { state: 'failed', why: 'state-unreadable' }
}

const sameBytes = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((byte, index) => byte === b[index])

/** The files under `root`, relative and with `/` between segments. A link or anything but a file or a folder refuses the move; a lock folder a killed node left is no data. */
async function listFiles (root: string, prefix: string, found: OfferedFile[]): Promise<void> {
  for (const entry of await readdir(prefix === '' ? root : join(root, ...prefix.split('/')), { withFileTypes: true })) {
    const path = prefix === '' ? entry.name : `${prefix}/${entry.name}`
    if (entry.isDirectory()) {
      if (!entry.name.endsWith('.lock')) await listFiles(root, path, found)
    } else if (entry.isFile()) {
      found.push({ path, size: (await lstat(join(root, ...path.split('/')))).size })
      if (found.length > MAX_OFFERED_FILES) throw new Refused('too-many-files')
    } else {
      throw new Refused('unusual-file')
    }
  }
}

const reasonOf = (error: unknown): string => {
  if (error instanceof Refused) return error.why
  const code = (error as { code?: unknown } | null)?.code
  return typeof code === 'string' && /^[a-z]{1,24}$/.test(code) ? `seal-${code}` : 'prepare-failed'
}

/**
 * The offer for the node page's host, made at each of its starts and asked again while it answers "not ready": nothing once a move has been tried (the state says so)
 * or when there is nothing to move, the earlier files' removal when an import was confirmed but the removal did not finish, "not ready" while the browser cannot seal
 * the secret yet, and otherwise the files and the re-sealed secret.
 */
export function previousNodeOffer (deps: PreviousNodeDeps): OfferMaker {
  const repository = join(deps.folder, PREVIOUS_FOLDER)
  const keyFile = join(deps.folder, PREVIOUS_KEY_FILE)
  const stateFile = join(deps.folder, MOVE_STATE_FILE)

  const record = (state: MoveState): void => { writeFileAtomic(stateFile, JSON.stringify(state), 0o600) }

  let waited = false
  /** The door's "not ready", with the log line and the report's note once. */
  const wait = (): typeof OFFER_NOT_READY => {
    if (!waited) {
      waited = true
      deps.say("[orivon][ipfs-node] the earlier node's move waits until the browser can seal; the node page does not start before it is carried")
      deps.waiting()
    }
    return OFFER_NOT_READY
  }

  /**
   * The browser could not carry the earlier node: the reason is recorded and reported, the earlier files stay, and the door answers "failed" (never "none"), so the node page
   * stays down instead of starting empty beside them. The next start looks again.
   */
  const fail = (why: string): OfferFailed => {
    try {
      record({ state: 'failed', why })
    } catch {
      deps.say(`[orivon][ipfs-node] the move's state could not be written (${why})`)
    }
    deps.say(`[orivon][ipfs-node] the earlier node's data was not moved: ${why}; it stays where it is, and the node stays down`)
    deps.refuse(why)
    return offerFailed(why)
  }

  /** A state file nobody can read: nothing is recorded over it, and the node stays down. */
  const unreadable = (why: string): OfferFailed => {
    deps.refuse(why)
    return offerFailed(why)
  }

  /** The page could not carry the earlier node in: nothing is recorded, so the next start offers it again, and the report says why and that the node stays down. */
  const held = (why: string): void => {
    deps.say(`[orivon][ipfs-node] the page could not carry the earlier node in: ${why}; the earlier files stay and the next start offers them again`)
    deps.held(why)
  }

  /** Removes the earlier files, then says so. A removal that does not finish leaves the state as it is, and the next start finishes it. */
  async function finish (moved: string): Promise<void> {
    try {
      await rm(repository, { recursive: true, force: true })
      await rm(keyFile, { force: true })
      record({ state: 'done' })
      deps.say(`[orivon][ipfs-node] the earlier node's data was moved into the node's page (${moved}) and the earlier copies were removed`)
    } catch {
      deps.say("[orivon][ipfs-node] the earlier node's files could not all be removed; the next start tries again")
    }
  }

  async function prepare (): Promise<{ files: OfferedFile[], values: Record<string, string> }> {
    const files: OfferedFile[] = []
    if (await exists(repository)) await listFiles(repository, '', files)
    const values: Record<string, string> = {}
    if (await exists(keyFile)) {
      const vault = deps.vault()
      // A file that holds no secret it can name is not read as "no key": the repository's keys could not then be opened by anything.
      if (!vault.has(PREVIOUS_KEY_ID)) throw new Refused('key-file-unreadable')
      const secret = await vault.get(PREVIOUS_KEY_ID)
      if (secret === undefined) throw new Refused('key-locked')
      if (!KEY_SECRET.test(secret)) throw new Refused('key-unusable')
      deps.note(secret)
      const plain = Uint8Array.from(Buffer.from(secret, 'hex'))
      try {
        const sealed = await deps.seal(plain)
        if (!sameBytes(await deps.open(sealed), plain)) throw new Refused('seal-mismatch')
        values[KEY_SECRET_NAME] = Buffer.from(sealed).toString('base64')
      } finally {
        plain.fill(0)
      }
    }
    return { files, values }
  }

  return async () => {
    const state = readState(stateFile)
    if (state?.state === 'imported') {
      await finish('confirmed earlier')
      return undefined
    }
    if (state?.state === 'done') return undefined
    if (!(await exists(repository)) && !(await exists(keyFile))) return undefined
    // A move that failed before is looked at again: the earlier files are still owed, and whatever kept them (a locked secret store) may be gone. A state file that cannot be read
    // is no state to retry from: when unsure nothing is moved, and the node stays down.
    if (state?.state === 'failed' && state.why === 'state-unreadable') return unreadable(state.why)
    let prepared: Awaited<ReturnType<typeof prepare>>
    try {
      prepared = await prepare()
    } catch (error) {
      if (error instanceof NotReady) return wait()
      return fail(reasonOf(error))
    }
    const { files, values } = prepared
    if (files.length === 0 && Object.keys(values).length === 0) {
      await finish('nothing in them')
      return undefined
    }
    const listed = new Set(files.map((file) => file.path))
    const moved = `${String(files.length)} files, ${String(files.reduce((sum, file) => sum + file.size, 0))} bytes${Object.keys(values).length > 0 ? ', the key' : ''}`
    const offer: HostOffer = {
      offered: { files, values },
      read: async (path) => {
        if (!listed.has(path)) return undefined
        const real = join(repository, ...path.split('/'))
        if (!(await lstat(real)).isFile()) return undefined
        return Readable.toWeb(createReadStream(real)) as ReadableStream<Uint8Array>
      },
      imported: async (said: Imported) => {
        if (!said.ok) {
          held('page-did-not-import')
          return
        }
        if (!importedAll(files, said.files)) {
          held('page-files-differ')
          throw new Error('the page holds other files than were offered')
        }
        try {
          record({ state: 'imported' })
        } catch (error) {
          deps.say("[orivon][ipfs-node] the move's confirmation could not be written; the earlier files stay")
          throw error
        }
        await finish(moved)
      }
    }
    return offer
  }
}
