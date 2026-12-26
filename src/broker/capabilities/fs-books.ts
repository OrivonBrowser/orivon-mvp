// What keeps an origin's byte count honest between calls that overlap, shared by ./fs.ts and ./user-selected.ts.

import type { DestroyResource } from '../handles/handle-contracts.js'
import type { OpenedFile } from '../fs-contracts.js'
import type { FsQuota } from './quota-bytes.js'

export interface SizeTurns {
  /** Work that charges what it adds before adding it, so that two at once can only charge too much: they run together. */
  adding<T> (origin: string, work: () => Promise<T>): Promise<T>
  /** Work that reads a size and gives back a difference: alone, or two would give the same bytes back. */
  freeing<T> (origin: string, work: () => Promise<T>): Promise<T>
  /** Whether `freeing` work is under way, which a blocking call cannot wait for: it then gives nothing back. */
  freeingNow (origin: string): boolean
}

export interface OpenFiles {
  /** Keeps `opened` while it is open; the returned `destroy` replaces its own, and gives back what a removed file held. */
  track (origin: string, opened: Pick<OpenedFile, 'destroy' | 'unlinked'>): DestroyResource
  /** After a removal: the bytes of files just removed that are still open, which the disk keeps until they are closed. */
  keptBytes (origin: string, quota: FsQuota): number
}

export interface FsBooks { readonly turns: SizeTurns, readonly openFiles: OpenFiles }

interface Line { alone: boolean, together: number, readonly waiting: Array<{ readonly alone: boolean, readonly start: () => void }> }

function createSizeTurns (): SizeTurns {
  const lines = new Map<string, Line>()

  const startWaiting = (origin: string, line: Line): void => {
    for (let next = line.waiting[0]; next !== undefined; next = line.waiting[0]) {
      if (line.alone || (next.alone && line.together > 0)) return
      line.waiting.shift()
      if (next.alone) line.alone = true
      else line.together += 1
      next.start()
    }
    if (!line.alone && line.together === 0) lines.delete(origin)
  }

  const run = async <T>(origin: string, alone: boolean, work: () => Promise<T>): Promise<T> => {
    const line = lines.get(origin) ?? { alone: false, together: 0, waiting: [] }
    lines.set(origin, line)
    await new Promise<void>((start) => {
      line.waiting.push({ alone, start })
      startWaiting(origin, line)
    })
    try {
      return await work()
    } finally {
      if (alone) line.alone = false
      else line.together -= 1
      startWaiting(origin, line)
    }
  }

  return {
    adding: async (origin, work) => await run(origin, false, work),
    freeing: async (origin, work) => await run(origin, true, work),
    freeingNow: (origin) => lines.get(origin)?.alone === true
  }
}

interface Tracked {
  readonly unlinked: NonNullable<OpenedFile['unlinked']>
  /** The removed file it holds open, once found so. */
  kept?: { readonly id: string, readonly quota: FsQuota }
}

function createOpenFiles (): OpenFiles {
  const byOrigin = new Map<string, Set<Tracked>>()
  return {
    track (origin, opened) {
      if (opened.unlinked === undefined) return opened.destroy
      const tracked: Tracked = { unlinked: opened.unlinked }
      const files = byOrigin.get(origin) ?? new Set<Tracked>()
      byOrigin.set(origin, files.add(tracked))
      return async (reason) => {
        files.delete(tracked)
        if (files.size === 0 && byOrigin.get(origin) === files) byOrigin.delete(origin)
        const { kept } = tracked
        // Asked before the close, while the descriptor is still this file's.
        const last = kept !== undefined && ![...files].some((other) => other.kept?.id === kept.id) ? tracked.unlinked() : undefined
        await opened.destroy(reason)
        if (last !== undefined) kept?.quota.releaseFsBytes(origin, last.size)
      }
    },
    keptBytes (origin, quota) {
      const files = [...byOrigin.get(origin) ?? []]
      const counted = new Set(files.flatMap((file) => file.kept === undefined ? [] : [file.kept.id]))
      let bytes = 0
      for (const file of files) {
        if (file.kept !== undefined) continue
        const gone = file.unlinked()
        if (gone === undefined) continue
        file.kept = { id: gone.id, quota }
        if (!counted.has(gone.id)) bytes += gone.size
        counted.add(gone.id)
      }
      return bytes
    }
  }
}

/** One for each broker. */
export function createFsBooks (): FsBooks {
  return { turns: createSizeTurns(), openFiles: createOpenFiles() }
}
