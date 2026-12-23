// The one-time move of what the agent keeps (conversations, workspace and counts, all IndexedDB) from the storage of the address it had to
// the storage of the address it has: read at the old one, written at the new one, read back there, and only then cleared at the old one.
// A move that does not happen leaves the old data as it was and says why as a closed code; no word said here holds anything stored.
// Electron-free: the two storages, the report and the log are given (`carry-lend.ts`).
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomic } from '../../../broker/adapters/atomic-write.js'
import { DATABASE } from '../integration/store.js'
import type { DatabaseDump, ReadAnswer, WriteAnswer } from './carry-pages.js'

/** How far the move went, beside the profile's other state files. */
export const AGENT_CARRY_STATE = 'agent-carry.json'
/** The stores the new address may already have written to, whose records are kept beside the moved ones: a conversation has an id of its own. */
export const MERGED_STORES: readonly string[] = [`${DATABASE}/conversations`]

export type CarryRefusal = 'old-unreadable' | 'new-not-empty' | 'new-unwritten' | 'new-incomplete' | 'old-not-cleared' | 'state-unreadable'

export interface AgentCarryDeps {
  readonly folder: string
  /** Whether the old address has storage in this profile at all; asked first, so a profile without it makes none. */
  readonly hasOld: () => Promise<boolean>
  readonly readOld: () => Promise<ReadAnswer>
  readonly writeNew: (text: string, merged: readonly string[]) => Promise<WriteAnswer>
  readonly readNew: () => Promise<ReadAnswer>
  readonly clearOld: () => Promise<void>
  readonly refuse: (why: CarryRefusal) => void
  readonly say: (line: string) => void
}

type State = 'held' | 'done'

function readState (path: string): State | 'unreadable' | undefined {
  try {
    const { state } = JSON.parse(readFileSync(path, 'utf8')) as { state?: unknown }
    return state === 'held' || state === 'done' ? state : 'unreadable'
  } catch (error) {
    return (error as { code?: unknown } | null)?.code === 'ENOENT' ? undefined : 'unreadable'
  }
}

/** Whether every record of `from` is in `into` with the same value. */
function holds (into: readonly DatabaseDump[], from: readonly DatabaseDump[]): boolean {
  return from.every((database) => database.stores.every((store) => {
    const held = into.find((each) => each.name === database.name)?.stores.find((each) => each.name === store.name)
    const values = new Map((held?.records ?? []).map((record) => [JSON.stringify(record.key), JSON.stringify(record.value)]))
    return held !== undefined && store.records.every((record) => values.get(JSON.stringify(record.key)) === JSON.stringify(record.value))
  }))
}

async function move (deps: AgentCarryDeps): Promise<CarryRefusal | undefined> {
  const statePath = join(deps.folder, AGENT_CARRY_STATE)
  const record = (state: State): void => { writeFileAtomic(statePath, JSON.stringify({ state }), 0o600) }
  const state = readState(statePath)
  if (state === 'done') return undefined
  if (state === 'unreadable') return 'state-unreadable'
  if (state === undefined) {
    if (!(await deps.hasOld())) return undefined
    const old = await deps.readOld().catch((): ReadAnswer => ({ ok: false }))
    if (!old.ok) return 'old-unreadable'
    const written = await deps.writeNew(old.text, MERGED_STORES).catch((): WriteAnswer => 'failed')
    if (written === 'conflict') return 'new-not-empty'
    if (written !== 'written') return 'new-unwritten'
    const back = await deps.readNew().catch((): ReadAnswer => ({ ok: false }))
    if (!back.ok || !holds(JSON.parse(back.text) as DatabaseDump[], JSON.parse(old.text) as DatabaseDump[])) return 'new-incomplete'
    record('held')
  }
  try {
    await deps.clearOld()
  } catch {
    return 'old-not-cleared'
  }
  record('done')
  deps.say('[orivon][carry] the conversations and files of the AI agent were moved to its new address')
  return undefined
}

/** Deletes what the old address still holds and records that nothing is left to move, whatever became of a move before: a refused one too, and one whose state file nobody can read. */
async function remove (deps: AgentCarryDeps): Promise<void> {
  if (!(await deps.hasOld())) return
  await deps.clearOld()
  writeFileAtomic(join(deps.folder, AGENT_CARRY_STATE), JSON.stringify({ state: 'done' satisfies State }), 0o600)
}

export interface AgentCarry {
  /** The move, made at most once while the browser runs: every call after the first waits for that attempt. It never rejects. */
  readonly move: () => Promise<void>
  /** Deletes the old data instead of moving it, for the person who deletes what the agent kept. Never beside a move: one on its way ends first, and one asked for meanwhile waits. Rejects when the old data may be left. */
  readonly remove: () => Promise<void>
}

export function agentCarry (deps: AgentCarryDeps): AgentCarry {
  let attempt: Promise<void> | undefined
  let removing: Promise<void> = Promise.resolve()
  return {
    move: async () => {
      attempt ??= removing.then(async () => await move(deps))
        // A state file that could not be written: the next start reads the old data again, which is still there unless it was held already.
        .catch((): CarryRefusal => 'new-unwritten')
        .then((why) => { if (why !== undefined) deps.refuse(why) })
      await attempt
    },
    remove: async () => {
      const work = Promise.all([attempt, removing]).then(async () => { await remove(deps) })
      removing = work.catch(() => undefined)
      await work
    }
  }
}
