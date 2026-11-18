// Whether the person connected their Claude Code, and what they chose for it, kept per profile in one small file beside the other model files, and in memory
// alone in a private session. The file holds the time of the connection and the model and effort chosen, and nothing else: no path, no account, no login.
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { dirname } from 'node:path'
import { writeFileAtomic } from '../../../broker/adapters/atomic-write.js'
import { storedChoiceOf } from '../model-providers/model-choice.js'
import type { StoredChoice } from '../model-providers/model-choice.js'
import { MAX_MODEL_ID_CHARS } from './limits.js'

const FILE_VERSION = 1

export interface ConnectionFlag {
  /** When the connection was made (milliseconds since the epoch), or undefined when there is none. */
  read (): number | undefined
  /** Keeps a new connection, with no choice made for it. */
  write (at: number): void
  clear (): void
  /** The model and the effort the person chose for the connection; none of either when there is no connection or nothing was chosen. */
  choice (): StoredChoice
  /** Keeps the choice, replacing the one held. Nothing is kept when there is no connection. */
  setChoice (choice: StoredChoice): void
}

interface Held {
  readonly at: number
  readonly choice: StoredChoice
}

export function createConnectionFlag (path: string, privateSession: boolean): ConnectionFlag {
  let memory: Held | undefined

  function readFile (): Held | undefined {
    try {
      if (!existsSync(path)) return undefined
      const parsed = JSON.parse(readFileSync(path, 'utf8')) as { version?: unknown, connectedAt?: unknown }
      return parsed.version === FILE_VERSION && typeof parsed.connectedAt === 'number' && Number.isFinite(parsed.connectedAt) ? { at: parsed.connectedAt, choice: storedChoiceOf(parsed, MAX_MODEL_ID_CHARS) } : undefined
    } catch {
      return undefined
    }
  }

  const held = (): Held | undefined => privateSession ? memory : readFile()

  function keep (next: Held): void {
    memory = next
    if (privateSession) return
    mkdirSync(dirname(path), { recursive: true })
    writeFileAtomic(path, JSON.stringify({ version: FILE_VERSION, connectedAt: next.at, ...next.choice }), 0o600)
  }

  return {
    read: () => held()?.at,
    write: (at) => { keep({ at, choice: {} }) },
    choice: () => held()?.choice ?? {},
    setChoice: (choice) => {
      const current = held()
      if (current !== undefined) keep({ at: current.at, choice })
    },
    clear: () => {
      memory = undefined
      if (!privateSession) rmSync(path, { force: true })
    }
  }
}
