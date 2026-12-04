// What a live host's process holds, for the pool to count the host by (`HostPoolDeps.memoryMb`). Electron is injected, so this runs under plain vitest: `processes`
// lists the browser's processes with their memory in kilobytes, as `app.getAppMetrics()` does. One listing serves every host asked within `maxAgeMs`, since a pool
// decision asks about each live host in turn and the listing walks every process.
import type { HostProcessAdapter } from './host-process.js'

/** How long one listing of the processes is reused, in ms. */
export const MEMORY_LISTING_MS = 2000

export interface ProcessMemory {
  readonly pid: number
  readonly kb: number
}

export interface HostMemoryDeps {
  readonly processes: () => readonly ProcessMemory[]
  readonly now?: () => number
  readonly maxAgeMs?: number
}

/** The memory of the process a host runs in, in MB, or undefined when the host has no process or the listing does not name it. */
export function createHostMemory (deps: HostMemoryDeps): (adapter: HostProcessAdapter) => number | undefined {
  const now = deps.now ?? Date.now
  const maxAgeMs = deps.maxAgeMs ?? MEMORY_LISTING_MS
  let listed: ReadonlyMap<number, number> | undefined
  let listedAt = 0
  return (adapter) => {
    const pid = adapter.pid
    if (pid === undefined) return undefined
    if (listed === undefined || now() - listedAt > maxAgeMs) {
      try {
        listed = new Map(deps.processes().map((entry) => [entry.pid, entry.kb]))
      } catch {
        listed = new Map()
      }
      listedAt = now()
    }
    const kb = listed.get(pid)
    return kb === undefined ? undefined : kb / 1024
  }
}
