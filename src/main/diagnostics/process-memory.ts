// The memory each of Orivon's processes holds, as Tasks, Available networks and a report show it. Electron's working set counts the pages Chromium's processes share once in every
// process, which reads several times too high for a small one. Linux: the proportional set size (`Pss`: its own pages and its share of the shared ones) of
// `/proc/<pid>/smaps_rollup`; Windows: the private bytes; macOS: the working set, since Electron reports no better figure there. A reading that fails is the working set.
import { readFile } from 'node:fs/promises'

/** One process as `app.getAppMetrics()` reports its memory, in kilobytes. */
export interface ProcessMemoryInput {
  readonly pid: number
  readonly workingSetKb: number
  /** Windows alone reports it. */
  readonly privateKb?: number | undefined
}

export function memoryInputOf (metric: { readonly pid: number, readonly memory: { readonly workingSetSize: number, readonly privateBytes?: number | undefined } }): ProcessMemoryInput {
  return { pid: metric.pid, workingSetKb: metric.memory.workingSetSize, privateKb: metric.memory.privateBytes }
}

export interface ProcessMemoryDeps {
  readonly platform: NodeJS.Platform
  readonly readRollup: (pid: number) => Promise<string>
  readonly now: () => number
}

/** Each process's memory in kilobytes, by its process id. */
export type ReadMemory = (processes: readonly ProcessMemoryInput[]) => Promise<ReadonlyMap<number, number>>

/** A popup redraws every two seconds, and two places may ask at once: a process read within this is answered from that reading. */
const FRESH_MS = 1_000

export function createProcessMemory (deps: ProcessMemoryDeps): ReadMemory {
  const read = new Map<number, { readonly at: number, readonly kb: number }>()
  let earlier: Promise<unknown> = Promise.resolve()

  async function pssOf (process: ProcessMemoryInput): Promise<number> {
    const kept = read.get(process.pid)
    if (kept !== undefined && deps.now() - kept.at < FRESH_MS) return kept.kb
    const rollup = await deps.readRollup(process.pid).catch(() => '')
    const found = /^Pss:\s+(\d+) kB$/m.exec(rollup)
    const kb = found === null ? process.workingSetKb : Number(found[1])
    read.set(process.pid, { at: deps.now(), kb })
    return kb
  }

  async function readAll (processes: readonly ProcessMemoryInput[]): Promise<ReadonlyMap<number, number>> {
    const memory = new Map<number, number>()
    for (const process of processes) {
      memory.set(process.pid, deps.platform === 'linux' ? await pssOf(process) : deps.platform === 'win32' ? process.privateKb ?? process.workingSetKb : process.workingSetKb)
    }
    for (const [pid, kept] of read) if (deps.now() - kept.at >= FRESH_MS) read.delete(pid)
    return memory
  }

  // One reading at a time: the kernel walks a process's pages for each, so two readings never run side by side.
  return async (processes) => {
    const reading = earlier.then(async () => await readAll(processes))
    earlier = reading.catch(() => {})
    return await reading
  }
}

export const memoryOf: ReadMemory = createProcessMemory({
  platform: process.platform,
  readRollup: async (pid) => await readFile(`/proc/${String(pid)}/smaps_rollup`, 'utf8'),
  now: Date.now
})

/** What the figure is on this system, for the page that shows it. */
export function memoryNote (platform: NodeJS.Platform): string {
  if (platform === 'linux') return 'Memory is what each process holds, with its share of what processes have in common.'
  if (platform === 'win32') return 'Memory is what each process holds on its own, without what processes have in common.'
  return 'Memory includes what processes have in common, counted again in each, so the total reads high.'
}
