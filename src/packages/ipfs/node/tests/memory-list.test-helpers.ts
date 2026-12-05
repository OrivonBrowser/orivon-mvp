import type { DurableList } from '../durable-list.js'

/** A durable list over an array: what `write` resolved for is in `stored`, and `hold` keeps a write from committing until it is let go. */
export interface MemoryList extends DurableList {
  stored: string[]
  writes: number
  breakReads: boolean
  breakWrites: boolean
  /** While true, a write waits in `held` and changes nothing; calling it commits, or with false fails it. */
  hold: boolean
  readonly held: Array<(commit: boolean) => void>
}

export function memoryList (initial: readonly string[] = []): MemoryList {
  const list: MemoryList = {
    stored: [...initial],
    writes: 0,
    breakReads: false,
    breakWrites: false,
    hold: false,
    held: [],
    read: async () => {
      if (list.breakReads) throw new Error('gone')
      return [...list.stored]
    },
    write: async (spaces) => {
      list.writes++
      if (list.breakWrites) throw new Error('full')
      if (!list.hold) { list.stored = [...spaces]; return }
      await new Promise<void>((resolve, reject) => {
        list.held.push((commit) => {
          if (!commit) { reject(new Error('aborted')); return }
          list.stored = [...spaces]
          resolve()
        })
      })
    }
  }
  return list
}
