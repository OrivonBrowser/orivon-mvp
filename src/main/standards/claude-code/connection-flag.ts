// Whether the person connected their Claude Code, kept per profile in one small file beside the other model files, and in memory alone in a
// private session. The file holds the time of the connection and nothing else: no path, no account, no login.
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { dirname } from 'node:path'
import { writeFileAtomic } from '../../../broker/adapters/atomic-write.js'

const FILE_VERSION = 1

export interface ConnectionFlag {
  /** When the connection was made (milliseconds since the epoch), or undefined when there is none. */
  read (): number | undefined
  write (at: number): void
  clear (): void
}

export function createConnectionFlag (path: string, privateSession: boolean): ConnectionFlag {
  let memory: number | undefined
  return {
    read: () => {
      if (privateSession) return memory
      try {
        if (!existsSync(path)) return undefined
        const parsed = JSON.parse(readFileSync(path, 'utf8')) as { version?: unknown, connectedAt?: unknown }
        return parsed.version === FILE_VERSION && typeof parsed.connectedAt === 'number' && Number.isFinite(parsed.connectedAt) ? parsed.connectedAt : undefined
      } catch {
        return undefined
      }
    },
    write: (at) => {
      memory = at
      if (privateSession) return
      mkdirSync(dirname(path), { recursive: true })
      writeFileAtomic(path, JSON.stringify({ version: FILE_VERSION, connectedAt: at }), 0o600)
    },
    clear: () => {
      memory = undefined
      if (!privateSession) rmSync(path, { force: true })
    }
  }
}
