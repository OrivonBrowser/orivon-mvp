// The browser's half of the one-time move of one word an earlier version kept in the profile (`ipfs-publishing.json`): whether the IPFS node held something it announces or names when it was last asked. The node's page
// keeps that word in its own storage now and starts the node at the browser's launch while it says "held", so a profile that comes from an earlier version would otherwise keep its published sites unreachable until a site
// announced again. The offer is one small file of the word; the page confirms it at its size once its storage holds it, and only then is the earlier file removed. A file that says nothing was held carries nothing and is removed;
// a file this build cannot read is left as it is and offers nothing. A move the browser cannot make never keeps the node down: the word waits, and the next start offers it again. What the page keeps is then checked against the
// node's own answer, so a word that is no longer true is corrected at the first look. Electron-free.
import { lstat, readFile, rm } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomic } from '../../../broker/adapters/atomic-write.js'
import type { Imported } from '../../../integrations/host-offer-wire.js'
import type { HostOffer, OfferMaker } from '../../../main/integration-host/host-offer.js'
import { PUBLISHING_CARRY_PATH, PUBLISHING_CARRY_STATE, PUBLISHING_CARRY_VERSION, PUBLISHING_FILE } from '../publishing-file.js'

/** The words a report gives when the move did not happen; the reason is in the note's code. */
export const PUBLISHING_NOT_MOVED_WORDS = 'Whether the IPFS node held something an earlier version published was left where it is, and the IPFS node\'s page does not know it yet'
/** The code the note gives when the page did not keep the word. */
export const PUBLISHING_NOT_KEPT = 'publishing-not-kept'
/** The code the note gives when the move itself failed (the earlier file could not be removed, or the state written): the next start offers it again. */
export const PUBLISHING_CARRY_FAILED = 'publishing-carry-failed'
/** A file past this is not one an earlier version wrote: a version and one boolean. */
const MAX_BYTES = 4096
const BOM = [0xef, 0xbb, 0xbf]

export interface PublishingCarryDeps {
  /** The profile's folder. */
  readonly folder: string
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

/** What the earlier file says, or undefined for no file or one this build cannot use (which is left as it is). */
async function readEarlier (path: string): Promise<{ readonly held: boolean } | undefined> {
  const stat = await lstat(path).catch(() => undefined)
  if (stat === undefined || !stat.isFile() || stat.size > MAX_BYTES) return undefined
  const bytes = await readFile(path).catch(() => undefined)
  if (bytes === undefined) return undefined
  try {
    const parsed: unknown = JSON.parse(bytes.subarray(BOM.every((byte, index) => bytes[index] === byte) ? 3 : 0).toString('utf8'))
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return undefined
    const { version, held } = parsed as { version?: unknown, held?: unknown }
    return version === 1 && typeof held === 'boolean' ? { held } : undefined
  } catch {
    return undefined
  }
}

export function publishingCarryOffer (deps: PublishingCarryDeps): OfferMaker {
  const earlierPath = join(deps.folder, PUBLISHING_FILE)
  const statePath = join(deps.folder, PUBLISHING_CARRY_STATE)
  const record = (state: State): void => { writeFileAtomic(statePath, JSON.stringify({ state }), 0o600) }

  const failed = (): undefined => {
    deps.say('[orivon][carry] whether the node held something published could not be moved; the earlier file stays and the next start tries again')
    deps.refuse(PUBLISHING_CARRY_FAILED)
    return undefined
  }

  const make: OfferMaker = async () => {
    const state = readState(statePath)
    if (state === 'done' || state === 'unreadable') return undefined
    // The page said it holds the word and the file was not yet removed when the browser quit: it goes now.
    if (state === 'imported') {
      await rm(earlierPath, { force: true })
      record('done')
      return undefined
    }
    const earlier = await readEarlier(earlierPath)
    if (earlier === undefined) return undefined
    // Nothing was held: there is nothing for the page to keep, and the file says nothing else.
    if (!earlier.held) {
      await rm(earlierPath, { force: true })
      record('done')
      return undefined
    }
    const bytes = new TextEncoder().encode(JSON.stringify({ v: PUBLISHING_CARRY_VERSION, held: true }))
    const offer: HostOffer = {
      offered: { files: [{ path: PUBLISHING_CARRY_PATH, size: bytes.length }], values: {} },
      read: async (path) => path === PUBLISHING_CARRY_PATH ? new Blob([bytes]).stream() : undefined,
      imported: async (said: Imported) => {
        // A page that kept none of it (it says so, or lists something else) leaves the file where it is; the next start offers it again.
        if (!said.ok || said.files.length !== 1 || said.files[0]?.path !== PUBLISHING_CARRY_PATH || said.files[0].size !== bytes.length) {
          deps.say('[orivon][carry] the page did not keep whether the node held something published; the earlier file stays and the next start offers it again')
          deps.refuse(PUBLISHING_NOT_KEPT)
          return
        }
        try {
          record('imported')
          await rm(earlierPath, { force: true })
          record('done')
          deps.say('[orivon][carry] whether the node held something published was moved into the page and the earlier file removed')
        } catch {
          // The page has the word: a start that finds the state `imported` removes the file.
          failed()
        }
      }
    }
    return offer
  }

  // A move that fails is the carry's own: it is noted and answered as no offer, so the node's page starts and the next start tries again, and no other carry lent with it fails with it.
  return async () => {
    try {
      return await make()
    } catch {
      return failed()
    }
  }
}
