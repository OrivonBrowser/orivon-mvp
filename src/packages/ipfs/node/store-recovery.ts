// What the node does with a block store it cannot open: cut short by a power cut, held for a moment, or on a disk with no room. A node that ends before it listens, at every start, opens no page, so
// it is run again: over a store made again when the one there is damaged, and with none for this run when it cannot be used. The store also holds what sites asked to keep, so it is never deleted: a
// damaged one is set aside, whole, and one that is only held or has no room is left as it is. While there is none, the page refuses to keep anything (`keep.ts`).

import type { WasiFs } from '@orivon/shim/wasi/context.js'
import { DATABASE_FILE } from './config.js'

/** How long a store that is there but cannot be used is waited for before each further run: whoever holds it lets go in seconds. */
export const HELD_WAITS_MS: readonly number[] = [1_000, 3_000]
/** The name a damaged store is kept under. It begins as the store's own files do, so clearing cached data takes it with them (`clear-store.ts`). */
export const SET_ASIDE_FILE = `${DATABASE_FILE}.damaged`
/** What the person reads of a node that runs with no store, and of one that began a new store, each in the 80 characters a condition holds. */
export const NO_STORE_WORDS = 'It could not use its stored files, so it keeps nothing until it starts again.'
export const NEW_STORE_WORDS = 'Its stored files were damaged. They are set aside, and it began new ones.'
/** What SQLite keeps beside a database; the write-ahead log holds writes the database has not taken yet. */
const SIDE_FILES = ['', '-wal', '-shm', '-journal'] as const

/** SQLite's words for a file that no retry will open. */
const DAMAGED = /database disk image is malformed|file is not a database/

/** What the last lines of a run that failed say of the block store: `damaged` can never be opened again, `unusable` may be in a moment. The keys are a file of their own, which the node starts without. */
export function storeFailureOf (lines: readonly string[]): 'damaged' | 'unusable' | undefined {
  const said = lines.filter((line) => /sqlite|Error code \d+:/.test(line))
  if (said.length === 0 || lines.some((line) => line.includes('keys.db'))) return undefined
  return said.some((line) => DAMAGED.test(line)) ? 'damaged' : 'unusable'
}

const notFound = (error: unknown): boolean => (error as { code?: unknown } | null)?.code === 'notFound'

async function removed (fs: Pick<WasiFs, 'rm'>, name: string): Promise<boolean> {
  return await fs.rm(name, { recursive: true }).then(() => true, (error: unknown) => { if (notFound(error)) return false; throw error })
}

/** Keeps the damaged store under `SET_ASIDE_FILE`, in place of one set aside before. */
export async function setStoreAside (fs: Pick<WasiFs, 'rm' | 'rename'>): Promise<void> {
  for (const side of SIDE_FILES) {
    await removed(fs, `${SET_ASIDE_FILE}${side}`)
    await fs.rename(`${DATABASE_FILE}${side}`, `${SET_ASIDE_FILE}${side}`).catch((error: unknown) => { if (!notFound(error)) throw error })
  }
}

/** Deletes a store set aside before; false when there is none. */
export async function dropSetAside (fs: Pick<WasiFs, 'rm'>): Promise<boolean> {
  let dropped = false
  for (const side of SIDE_FILES) dropped = await removed(fs, `${SET_ASIDE_FILE}${side}`) || dropped
  return dropped
}

/** How one run of the node ended: its exit code and the last lines it wrote. */
export interface RunEnd {
  readonly code: number
  readonly lines: readonly string[]
}

/** What the node runs over: `kept`, the store there was; `new`, one made in place of a damaged one; `none`, nothing, for this run. */
export type StoreUse = 'kept' | 'new' | 'none'

export interface RunOverStore {
  readonly run: (use: StoreUse) => Promise<RunEnd>
  readonly setAside: () => Promise<void>
  /** Makes room on a disk that may be full by deleting a store set aside before; false when there was none. */
  readonly dropSetAside: () => Promise<boolean>
  /** Readies the node's files again before a further run. */
  readonly prepare: () => Promise<void>
  readonly stopped: () => boolean
  readonly wait: (ms: number) => Promise<void>
  /** Written to the browser's log, so a report says what became of the store. */
  readonly log: (line: string) => void
}

const wordsOf = (error: unknown): string => error instanceof Error ? error.message : String(error)

/** Runs the node until it ends for a reason its store does not explain, or there is nothing left to try. */
export async function runOverStore (deps: RunOverStore): Promise<RunEnd> {
  const waits = [...HELD_WAITS_MS]
  let use: StoreUse = 'kept'
  for (;;) {
    const end = await deps.run(use)
    const failure = end.code === 0 || use === 'none' || deps.stopped() ? undefined : storeFailureOf(end.lines)
    if (failure === undefined) return end
    if (failure === 'damaged' && use === 'kept') {
      deps.log('the node\'s store is damaged: it is set aside, and the node begins a new one')
      try {
        await deps.setAside()
        use = 'new'
      } catch (error) {
        deps.log(`the damaged store could not be set aside (${wordsOf(error)}): the node runs without one and keeps nothing`)
        use = 'none'
      }
    } else {
      const wait = failure === 'unusable' ? waits.shift() : undefined
      if (wait !== undefined) {
        deps.log(`the node could not use its store; trying again in ${String(wait)} ms`)
        await deps.wait(wait)
      } else if (failure === 'unusable' && use === 'kept' && await deps.dropSetAside().catch(() => false)) {
        deps.log('the node cannot use its store: a damaged one set aside before is deleted, to make room')
      } else {
        deps.log('the node cannot use a store on this disk (is it full?): it runs without one and keeps nothing until it starts again')
        use = 'none'
      }
    }
    if (deps.stopped()) return end
    await deps.prepare().catch((error: unknown) => { deps.log(`the node's files could not be readied again: ${wordsOf(error)}`) })
  }
}
