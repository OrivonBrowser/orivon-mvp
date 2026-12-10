// The browser's half of the one-time move of who made a lasting address in the node, which an earlier version wrote in the profile (`keyed-principals.json`). The addresses sit in the node under the scope of each principal's id,
// the construction every call's id is made with, so the move does two things with the file. Every principal in it has every id it has had recorded for the node's page (`../../../main/verifier/site-ids.ts`), so the Delete of its site
// tells the page, which lets go of the addresses under it. The principals whose addresses a Delete asked to remove and could not are owed: their ids are offered to the page as ids a Delete ended, which it writes down and lets
// go of when the node can be asked. The earlier file is removed only once the ids are recorded and, when some are offered, the page confirms at its size that it wrote them down. A move the browser cannot make never keeps the node down
// (`../../../main/integration-host/host-offer.ts`): the file stays, and the next start offers it again. Electron-free: the ids are given.
import { lstat, readFile, rm } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomic } from '../../../broker/adapters/atomic-write.js'
import { parsePrincipal } from '../../../broker/policy/principal.js'
import type { Imported } from '../../../integrations/host-offer-wire.js'
import type { HostOffer, OfferMaker } from '../../../main/integration-host/host-offer.js'
import { KEYED_CARRY_PATH, KEYED_CARRY_STATE, KEYED_CARRY_VERSION, KEYED_PRINCIPALS_FILE } from '../keyed-principals-file.js'

/** The words a report gives when the move did not happen; the reason is in the note's code. */
export const KEYED_NOT_MOVED_WORDS = 'Who made a lasting address in the IPFS node was left where it is, and the IPFS node\'s page does not know the ids to let go of yet'
/** The codes the note gives: the page did not keep the ids, or the move failed. */
export const KEYED_NOT_KEPT = 'keyed-not-kept'
export const KEYED_CARRY_FAILED = 'keyed-carry-failed'
/** A file past this is not one an earlier version wrote: 4096 principals at the length a principal may have. */
const MAX_BYTES = 2 * 1024 * 1024
const BOM = [0xef, 0xbb, 0xbf]

export interface KeyedCarryDeps {
  /** Every id each principal has had, recorded for the node's page and written down, one list for each in order. Throws when it cannot be done: the move then waits. */
  readonly idsOf: (principals: readonly string[]) => readonly (readonly string[])[]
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

/** The principals the earlier file lists that a call can be made as, and which of them are owed; undefined for no file or one this build cannot use (which is left as it is). */
async function readEarlier (path: string): Promise<{ readonly principals: readonly string[], readonly owed: ReadonlySet<string> } | undefined> {
  const stat = await lstat(path).catch(() => undefined)
  if (stat === undefined || !stat.isFile() || stat.size > MAX_BYTES) return undefined
  const bytes = await readFile(path)
  try {
    const parsed: unknown = JSON.parse(bytes.subarray(BOM.every((byte, index) => bytes[index] === byte) ? 3 : 0).toString('utf8'))
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return undefined
    const { version, principals, owed } = parsed as { version?: unknown, principals?: unknown, owed?: unknown }
    if (version !== 1 || !Array.isArray(principals)) return undefined
    const named = [...new Set((principals as unknown[]).filter((entry): entry is string => typeof entry === 'string' && ['site', 'integration'].includes(parsePrincipal(entry)?.kind ?? '')))]
    const owing = new Set(Array.isArray(owed) ? (owed as unknown[]).filter((entry): entry is string => typeof entry === 'string' && named.includes(entry)) : [])
    return { principals: named, owed: owing }
  } catch {
    return undefined
  }
}

export function keyedCarryOffer (deps: KeyedCarryDeps): OfferMaker {
  const earlierPath = join(deps.folder, KEYED_PRINCIPALS_FILE)
  const statePath = join(deps.folder, KEYED_CARRY_STATE)
  const record = (state: State): void => { writeFileAtomic(statePath, JSON.stringify({ state }), 0o600) }
  const failed = (): undefined => {
    deps.say('[orivon][carry] who made a lasting address could not be moved; the earlier file stays and the next start tries again')
    deps.refuse(KEYED_CARRY_FAILED)
    return undefined
  }

  const make: OfferMaker = async () => {
    const state = readState(statePath)
    if (state === 'done' || state === 'unreadable') return undefined
    // The page said it wrote the ids down and the file was not yet removed when the browser quit: it goes now.
    if (state === 'imported') {
      await rm(earlierPath, { force: true })
      record('done')
      return undefined
    }
    const earlier = await readEarlier(earlierPath)
    if (earlier === undefined) return undefined
    const lists = deps.idsOf(earlier.principals)
    const ended = earlier.principals.flatMap((principal, at) => earlier.owed.has(principal) ? [...(lists[at] ?? [])] : [])
    // Nothing is owed to the node: the ids are recorded, and the file says nothing else.
    if (ended.length === 0) {
      await rm(earlierPath, { force: true })
      record('done')
      deps.say(`[orivon][carry] the ids of ${String(earlier.principals.length)} principals that made lasting addresses were recorded and the earlier file removed`)
      return undefined
    }
    const bytes = new TextEncoder().encode(JSON.stringify({ v: KEYED_CARRY_VERSION, ended }))
    const offer: HostOffer = {
      offered: { files: [{ path: KEYED_CARRY_PATH, size: bytes.length }], values: {} },
      read: async (path) => path === KEYED_CARRY_PATH ? new Blob([bytes]).stream() : undefined,
      imported: async (said: Imported) => {
        // A page that kept none of it (it says so, or lists something else) leaves the file where it is; the next start offers it again.
        if (!said.ok || said.files.length !== 1 || said.files[0]?.path !== KEYED_CARRY_PATH || said.files[0].size !== bytes.length) {
          deps.say('[orivon][carry] the page did not write down the ids a Delete owed; the earlier file stays and the next start offers them again')
          deps.refuse(KEYED_NOT_KEPT)
          return
        }
        try {
          record('imported')
          await rm(earlierPath, { force: true })
          record('done')
          deps.say(`[orivon][carry] ${String(ended.length)} ids a Delete owed were moved into the page and the earlier file removed`)
        } catch {
          // The page has them: a start that finds the state `imported` removes the file.
          failed()
        }
      }
    }
    return offer
  }

  return async () => {
    try {
      return await make()
    } catch {
      return failed()
    }
  }
}
