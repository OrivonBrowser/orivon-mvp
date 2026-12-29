// Whether the machine is short of memory, and how its free memory is read. The host pool reads it every `MEMORY_CHECK_MS` and, while it is
// below the line, puts one on-demand host to sleep (host-pool.ts). No Electron: the system's figures come in as `MemorySource`, so each
// system's reading runs under plain vitest.
import { freemem, totalmem } from 'node:os'

/** How often the machine's free memory is read. */
export const MEMORY_CHECK_MS = 10_000
/** The share of the machine's memory below which it counts as short of it. Provisional: nothing has measured where real Windows, macOS and Linux machines start to swap. */
export const LOW_MEMORY_SHARE = 0.1

const MB = 1024 * 1024

/** The machine's free memory as of one read, and the line under which it is short, both in MB. */
export interface MemoryReading {
  readonly freeMb: number
  readonly lineMb: number
}

/** What a system answers, in bytes: `0` is what libuv returns when it cannot read the figure. */
export interface MemorySource {
  readonly platform: NodeJS.Platform
  readonly freemem: () => number
  readonly availableMemory: () => number
  readonly totalmem: () => number
}

/** This process's own system: Node's `os` and `process`, the same libuv under Electron. */
export const systemMemory: MemorySource = { platform: process.platform, freemem, availableMemory: () => process.availableMemory(), totalmem }

/**
 * The memory the system can give a program without making another one wait, by system (each from libuv's source, which Node and Electron
 * share; Electron's `process.getSystemMemoryInfo().free` is a free-pages count on Linux and macOS, which a healthy machine keeps small
 * on purpose by caching files in the rest):
 * - Linux: `os.freemem()`, which libuv reads from `MemAvailable` of /proc/meminfo, the free pages and the page cache the kernel gives back.
 * - Windows: `os.freemem()`, which libuv reads as `ullAvailPhys` of `GlobalMemoryStatusEx`, the free pages and the standby list.
 * - macOS: `process.availableMemory()`, which libuv sums from the free, inactive and purgeable pages; `os.freemem()` there is the free
 *   pages alone, which macOS keeps near nothing, so it reads low on a machine with room to spare.
 * Provisional on Windows and macOS until a run on each shows the figure beside Task Manager and Activity Monitor.
 * Undefined when the system could not answer: an unreadable figure is never taken for a shortage.
 */
export function readMemory (source: MemorySource = systemMemory): MemoryReading | undefined {
  const total = source.totalmem()
  const free = source.platform === 'darwin' ? source.availableMemory() : source.freemem()
  if (!Number.isFinite(total) || !Number.isFinite(free) || total <= 0 || free <= 0) return undefined
  return { freeMb: Math.round(free / MB), lineMb: Math.round(total * LOW_MEMORY_SHARE / MB) }
}

/** Whether a reading is under the line. */
export const isLow = (reading: MemoryReading): boolean => reading.freeMb < reading.lineMb
