// The browser's half of the one-time move of the model connections an earlier build kept in the profile into the package's page (`../carry-wire.ts`): the connections' file, their
// order and On or Off from the load order's file, and each key, plan record and the plan's host key from the credential vault, each opened and sealed for the page's principal.
// The earlier copies and rows go only after the page says it holds them. One try a start: what cannot be read, opened or sealed leaves everything as it is and is told to the report.
// A state file records how far the move went. Electron-free: the vault, the sealing and the rows are given.
import { existsSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomic } from '../../../broker/adapters/atomic-write.js'
import { OFFER_NOT_READY } from '../../../integrations/host-offer-wire.js'
import type { Imported } from '../../../integrations/host-offer-wire.js'
import { NotReady } from '../../../main/integration-host/carry-offer.js'
import type { HostOffer, OfferMaker } from '../../../main/integration-host/host-offer.js'
import { parseBuiltInChoices } from '../../../main/integrations/entry-codec.js'
import { BUILTINS_FILE, INTEGRATIONS_DIR } from '../../../main/integrations/stored-file.js'
import type { CredentialVault } from '../../../main/keyring/credential-vault.js'
import { CARRY_VALUE } from '../carry-wire.js'
import type { ModelCarry } from '../carry-wire.js'
import { MODELS_CODE } from '../integration/declaration.js'
import { HOST_KEY_ID } from '../plan/plan-host-id.js'

export const CONNECTIONS_FILE = 'model-connections.json'
export const CREDENTIALS_FILE = 'model-credentials.json'
export const CARRY_STATE = 'carried-models.json'
/** The words a report gives when the move did not happen; the reason is in the note's code. */
export const MODELS_NOT_MOVED_WORDS = "The AI model connections an earlier version kept were left where they are, and the AI models package keeps none of them yet"
const CONNECTION_ID = /^model-[a-f0-9]{12}$/
const PLAN_KIND = 'chatgpt-plan'
/** The row an earlier build listed for the person's Claude Code, which their Claude plan pays for and which answers again only once they add its package. */
export const EARLIER_CLAUDE_ROW = 'builtin:model-c1a0de0c0de0'

export interface ModelCarryDeps {
  readonly folder: string
  /** The vault of `model-credentials.json`, shared with whatever else of the browser writes it: two copies would write back each other's removals. */
  readonly vault: () => Pick<CredentialVault, 'read' | 'has' | 'remove'>
  /** Seals bytes for the page's principal; rejects with `NotReady` while the browser cannot. */
  readonly seal: (plain: Uint8Array) => Promise<Uint8Array>
  readonly open: (sealed: Uint8Array) => Promise<Uint8Array>
  /** The integrations that let one of the rows `rowIds` alone answer them, by the name the person reads. */
  readonly chosen: (rowIds: readonly string[]) => ReadonlyArray<{ readonly asker: string, readonly row: string }>
  /** Drops the load order's rows of the connections that moved. */
  readonly retire: (rowIds: readonly string[]) => void
  readonly note: (secret: string) => void
  readonly say: (line: string) => void
  /** A move that did not happen, for the report: a closed code. */
  readonly refuse: (why: string) => void
}

/** A kept secret that cannot be opened now. */
class Locked extends Error {}

/** `read`: nothing has moved, and `ids` are the connections that stood below the Claude Code row, which its own package drops at the same start. */
type State = { readonly state: 'read' | 'imported', readonly ids: readonly string[] } | { readonly state: 'done' }

function stateAt (path: string): State | 'unreadable' | undefined {
  try {
    const { state, ids } = JSON.parse(readFileSync(path, 'utf8')) as { state?: unknown, ids?: unknown }
    if (state === 'done') return { state }
    return (state === 'imported' || state === 'read') && Array.isArray(ids) && ids.every((id) => typeof id === 'string') ? { state, ids: ids as string[] } : 'unreadable'
  } catch (error) {
    return (error as { code?: unknown } | null)?.code === 'ENOENT' ? undefined : 'unreadable'
  }
}

/** The connections of the earlier file, none when there is no file. Throws when it is there and is not a list of connections: nothing is taken from a file that cannot be read. */
function connectionsIn (path: string): Array<Record<string, unknown> & { readonly id: string }> {
  if (!existsSync(path)) return []
  const { version, connections } = JSON.parse(readFileSync(path, 'utf8')) as { version?: unknown, connections?: unknown }
  if (version !== 1 || !Array.isArray(connections)) throw new Error('not a list of connections')
  return (connections as Array<Record<string, unknown> | null>).filter((each): each is Record<string, unknown> & { id: string } => typeof each?.['id'] === 'string' && CONNECTION_ID.test(each['id']))
}

type Rows = ReadonlyMap<string, { readonly order: number, readonly state: string }>

/** The rows of the load order that answered the model code. */
function rowsIn (folder: string): Rows {
  let entries: unknown
  try {
    entries = (JSON.parse(readFileSync(join(folder, INTEGRATIONS_DIR, BUILTINS_FILE), 'utf8')) as { entries?: unknown }).entries
  } catch {
    entries = []
  }
  return new Map(parseBuiltInChoices(entries).filter((choice) => choice.key === MODELS_CODE).map((choice) => [choice.id, choice]))
}

/** The place of a connection in the order; one the order does not name follows the rest. */
const placeIn = (rows: Rows, id: string): number => rows.get(`builtin:${id}`)?.order ?? Number.MAX_SAFE_INTEGER

/** The connections that were asked only after the person's Claude Code, none when it was off or not there. */
function behindClaude (rows: Rows, connections: ReadonlyArray<{ readonly id: string }>): string[] {
  const claude = rows.get(EARLIER_CLAUDE_ROW)
  return claude === undefined || claude.state === 'off' ? [] : connections.filter(({ id }) => placeIn(rows, id) > claude.order).map(({ id }) => id)
}

/** The connections in the order the load order gave their rows, with On or Off as it held them; one it does not name follows the rest, on. */
function ordered (rows: Rows, connections: ReadonlyArray<Record<string, unknown> & { readonly id: string }>): Array<Record<string, unknown>> {
  const placeOf = (id: string): number => placeIn(rows, id)
  return [...connections].sort((a, b) => placeOf(a.id) - placeOf(b.id)).map((each) => ({ ...each, on: rows.get(`builtin:${each.id}`)?.state !== 'off' }))
}

export function modelCarryOffer (deps: ModelCarryDeps): OfferMaker {
  const statePath = join(deps.folder, CARRY_STATE)
  const connectionsPath = join(deps.folder, CONNECTIONS_FILE)
  const record = (state: State): void => { writeFileAtomic(statePath, JSON.stringify(state), 0o600) }

  /** Read now, at the start and before any row is dropped, and kept for a move that only a later start makes. */
  let behind: readonly string[] = []
  try {
    const held = stateAt(statePath)
    if (held === undefined) {
      const connections = connectionsIn(connectionsPath)
      behind = behindClaude(rowsIn(deps.folder), connections)
      if (behind.length > 0) record({ state: 'read', ids: behind })
    } else if (held !== 'unreadable' && held.state === 'read') behind = held.ids
  } catch {
    // The offer reads the same files again and says what is wrong with them.
  }

  /** Removes the earlier copies of what the page holds. A removal that does not finish leaves the state `imported`, and the next start finishes it. */
  async function finish (ids: readonly string[]): Promise<void> {
    try {
      const vault = deps.vault()
      for (const id of [...ids, HOST_KEY_ID]) if (vault.has(id)) await vault.remove(id)
      rmSync(connectionsPath, { force: true })
      deps.retire(ids.map((id) => `builtin:${id}`))
      record({ state: 'done' })
      deps.say(`[orivon][carry] ${String(ids.length)} model connections were moved into the AI models package and removed here`)
    } catch {
      deps.say('[orivon][carry] the earlier model connections could not all be removed; the next start tries again')
    }
  }

  async function seal (secret: string, encoding: 'base64' | 'base64url'): Promise<string> {
    deps.note(secret)
    const plain = new TextEncoder().encode(secret)
    try {
      const sealed = await deps.seal(plain)
      const back = await deps.open(sealed)
      if (back.length !== plain.length || !back.every((byte, index) => byte === plain[index])) throw new Error('mismatch')
      return Buffer.from(sealed).toString(encoding)
    } finally {
      plain.fill(0)
    }
  }

  const refused = (why: string): undefined => {
    deps.say(`[orivon][carry] the model connections were not moved: ${why}; they stay and the next start tries again`)
    deps.refuse(why)
    return undefined
  }

  return async () => {
    const state = stateAt(statePath)
    if (state === 'unreadable') return refused('models-state-unreadable')
    if (state?.state === 'done') return undefined
    if (state?.state === 'imported') {
      await finish(state.ids)
      return undefined
    }
    let connections: Array<Record<string, unknown> & { readonly id: string }>
    try {
      connections = connectionsIn(connectionsPath)
    } catch {
      return refused('connections-unreadable')
    }
    // The vault also holds what the browser keeps for itself, so its file alone owes nothing.
    if (connections.length === 0 && !(existsSync(join(deps.folder, CREDENTIALS_FILE)) && deps.vault().has(HOST_KEY_ID))) return undefined
    const vault = deps.vault()
    const keys: Record<string, string> = {}
    const plans: Record<string, string> = {}
    let hostKey: string | undefined
    try {
      // `read` tells a file this build cannot read, or a keyring that does not answer, from a secret that is not there.
      const kept = async (id: string): Promise<string | undefined> => {
        const found = await vault.read(id)
        if (found.state === 'ok') return found.secret
        if (found.state === 'none') return undefined
        throw new Locked()
      }
      for (const { id, kind } of connections) {
        const secret = await kept(id)
        if (secret === undefined) continue
        if (kind === PLAN_KIND) plans[id] = await seal(secret, 'base64url')
        else keys[id] = await seal(secret, 'base64')
      }
      const secret = await kept(HOST_KEY_ID)
      if (secret !== undefined) hostKey = await seal(secret, 'base64url')
    } catch (error) {
      if (error instanceof NotReady) return OFFER_NOT_READY
      return refused(error instanceof Locked ? 'models-key-locked' : 'models-not-sealed')
    }
    // An integration's choice of one connection becomes a choice of the package, which asks each of its connections in order: with more than one, that is something to tell.
    const tied = connections.length > 1 ? deps.chosen(connections.map(({ id }) => `builtin:${id}`)).map(({ asker, row }) => ({ asker, connection: String(connections.find(({ id }) => `builtin:${id}` === row)?.['name']) })) : []
    const carry: ModelCarry = { v: 1, connections: ordered(rowsIn(deps.folder), connections), keys, plans, ...(hostKey === undefined ? {} : { hostKey }), ...(behind.length === 0 ? {} : { behindPlan: behind }), ...(tied.length === 0 ? {} : { tied }) }
    const ids = connections.map((each) => each.id)
    const offer: HostOffer = {
      offered: { files: [], values: { [CARRY_VALUE]: JSON.stringify(carry) } },
      read: async () => undefined,
      imported: async (said: Imported) => {
        if (!said.ok) {
          refused('models-not-kept')
          return
        }
        record({ state: 'imported', ids })
        await finish(ids)
      }
    }
    return offer
  }
}
