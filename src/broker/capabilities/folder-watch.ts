// `DirectoryHandle.watch`: the limits, what is collected between two readings, and how a watch ends. The system's
// watches are ../adapters/folder-watcher.ts's.

import { randomUUID } from 'node:crypto'
import { LIMITS } from '../../contracts/index.js'
import type { FolderChange } from '../../contracts/index.js'
import { fail } from '../errors.js'
import { mapIoError } from '../io-errors.js'
import { WatchLimit } from '../adapters/folder-watcher.js'
import type { FolderWatcher, SystemWatch } from '../fs-contracts.js'

/** Changes are handed over at most this often. */
export const HAND_OVER_MS = 100
/** Paths kept between two readings; past it they become one 'missed'. */
export const MOST_CHANGES = 1_000
/** A wait with nothing to say is answered empty after this long and asked again, so no call waits for ever. */
export const WAIT_MS = 25_000

export type WatchEndCode = 'revoked' | 'limit'
export interface WatchNews {
  readonly changes: readonly FolderChange[]
  /** True once the watch is over; `code` then says why, when it did not end cleanly. */
  readonly done: boolean
  readonly code?: WatchEndCode
}

export interface BrokerFolderWatch {
  readonly id: string
  /** Waits for changes, or the end. One wait at a time; a second one answers the first with nothing. */
  next: () => Promise<WatchNews>
  /** Waits for the end alone, and takes none of the changes. */
  ended: () => Promise<WatchNews>
  close: () => void
  /** The end, from the folder's side: its handle closed, or the pick was taken back. */
  finish: (code?: WatchEndCode) => void
  /** Told once, when nothing is left to say and the watch can be forgotten. */
  onForgotten: (listener: () => void) => void
}

export interface FolderWatches {
  open: (origin: string, folder: string, recursive: boolean) => Promise<BrokerFolderWatch>
  /** System watches held now, by one origin or by all. */
  held: (origin?: string) => number
}

export function createFolderWatches (watcher: FolderWatcher | undefined, now: () => number): FolderWatches {
  const held = new Map<string, number>()
  const open = new Map<string, number>()
  let heldByAll = 0
  let supply: number | undefined

  const bump = (map: Map<string, number>, key: string, by: number): void => {
    const left = (map.get(key) ?? 0) + by
    if (left > 0) map.set(key, left)
    else map.delete(key)
  }

  return {
    held: (origin) => origin === undefined ? heldByAll : held.get(origin) ?? 0,
    open: async (origin, folder, recursive) => {
      if (watcher === undefined) throw fail('internal', 'this broker cannot watch folders')
      supply ??= watcher.supply()
      // A watch that ended and was never read is still remembered, so those count here too.
      if ((open.get(origin) ?? 0) >= LIMITS.watchedFolders) throw fail('limit', 'this app has too many folders watched')
      bump(open, origin, 1)

      const pending = new Map<string, FolderChange['kind']>()
      let end: { readonly code: WatchEndCode | undefined } | undefined
      let system: SystemWatch | undefined
      let handedAt = -Infinity
      let reader: ((news: WatchNews) => void) | undefined
      let timer: NodeJS.Timeout | undefined
      let idle: NodeJS.Timeout | undefined
      let forgotten = false
      let listener: (() => void) | undefined
      let ender: ((news: WatchNews) => void) | undefined
      let endIdle: NodeJS.Timeout | undefined

      const endNews = (changes: readonly FolderChange[]): WatchNews =>
        end?.code === undefined ? { changes, done: end !== undefined } : { changes, done: true, code: end.code }

      function forget (): void {
        if (forgotten) return
        forgotten = true
        bump(open, origin, -1)
        listener?.()
      }

      function answer (news: WatchNews): void {
        clearTimeout(timer)
        clearTimeout(idle)
        timer = undefined
        const to = reader
        reader = undefined
        to?.(news)
      }

      function answerEnd (news: WatchNews): void {
        clearTimeout(endIdle)
        const to = ender
        ender = undefined
        to?.(news)
      }

      function handOver (): void {
        const changes = Array.from(pending, ([path, kind]) => ({ kind, path }))
        pending.clear()
        handedAt = now()
        answer(endNews(changes))
        if (end !== undefined) forget()
      }

      function schedule (): void {
        if (reader === undefined || timer !== undefined) return
        if (end !== undefined) { handOver(); return }
        if (pending.size === 0) return
        timer = setTimeout(handOver, Math.max(0, handedAt + HAND_OVER_MS - now()))
        timer.unref()
      }

      function collect (kind: FolderChange['kind'], path: string): void {
        if (end !== undefined || pending.get('.') === 'missed') return
        const before = pending.get(path)
        if (path === '.' && kind === 'missed') pending.clear()
        if (before !== 'missed' && !(before === 'entry' && kind === 'content')) pending.set(path, kind)
        if (pending.size > MOST_CHANGES) {
          pending.clear()
          pending.set('.', 'missed')
        }
        schedule()
      }

      function finish (code: WatchEndCode | undefined, keep: boolean): void {
        if (end !== undefined) return
        end = { code }
        system?.close()
        if (!keep) pending.clear()
        answerEnd(endNews([]))
        schedule()
      }

      const budget = {
        take: (): boolean => {
          if ((held.get(origin) ?? 0) >= LIMITS.watchedFolders || heldByAll >= (supply as number)) return false
          bump(held, origin, 1)
          heldByAll += 1
          return true
        },
        give: (): void => { bump(held, origin, -1); heldByAll -= 1 }
      }

      try {
        system = await watcher.watch({
          folder,
          recursive,
          budget,
          onChange: collect,
          onEnd: (reason) => {
            if (reason === 'limit') { finish('limit', false); return }
            pending.delete('.')
            pending.set('.', 'entry')
            finish(undefined, true)
          }
        })
      } catch (error) {
        forget()
        if (error instanceof WatchLimit) throw fail('limit', 'too many folders are watched')
        const code = (error as NodeJS.ErrnoException).code
        if (code === 'ENOTDIR' || code === 'ELOOP') throw fail('notFound', 'there is no folder to watch there')
        throw mapIoError(error, 'fs')
      }
      // It may have ended while the folders below were still being read.
      if (end !== undefined) system.close()

      return {
        id: randomUUID(),
        next: async () => await new Promise<WatchNews>((resolve) => {
          if (forgotten) { resolve({ changes: [], done: true }); return }
          answer({ changes: [], done: false })
          reader = resolve
          idle = setTimeout(() => { answer({ changes: [], done: false }) }, WAIT_MS)
          idle.unref()
          schedule()
        }),
        ended: async () => await new Promise<WatchNews>((resolve) => {
          if (end !== undefined) { resolve(endNews([])); return }
          // One wait at a time, as for the changes: a page asking again and again piles up nothing.
          answerEnd({ changes: [], done: false })
          ender = resolve
          endIdle = setTimeout(() => { answerEnd({ changes: [], done: false }) }, WAIT_MS)
          endIdle.unref()
        }),
        close: () => {
          finish(undefined, false)
          pending.clear()
          answer(endNews([]))
          forget()
        },
        finish: (code) => { finish(code, false) },
        onForgotten: (told) => { listener = told }
      }
    }
  }
}
