// The isolated world's half of `DirectoryHandle.watch`: two calls that wait, asked again while they answer empty.

import type { FolderChange } from '../../contracts/index.js'
import type { OrivonErrorCode } from '../../contracts/errors.js'
import { toOrivonError } from '../orivon-error.js'
import { call } from './control-call.js'
import type { MainWorldWatchBridge, WatchBatch } from './main-world-bridges.js'

/** Above the broker's own 25 s answer to a wait with nothing to say. */
const WATCH_WAIT_MS = 60_000

export async function watchFolder (id: string, opts?: { path?: string, recursive?: boolean }): Promise<MainWorldWatchBridge> {
  const made = await call<{ id: string }>('fs.dirWatch', {
    id,
    ...(opts?.path === undefined ? {} : { path: opts.path }),
    ...(opts?.recursive === undefined ? {} : { recursive: opts.recursive })
  }, WATCH_WAIT_MS)
  let settle!: (code: OrivonErrorCode | undefined) => void
  const closed = new Promise<void>((resolve, reject) => {
    settle = (code) => { if (code === undefined) resolve(); else reject(toOrivonError(code)) }
  })
  let over = false
  const ended = (code?: OrivonErrorCode): void => { over = true; settle(code) }
  // 'timeout' is this side's own limit passing, as after a sleep: the watch is still there. The late answer's changes are lost, so a read says 'missed'.
  const ask = async (end: boolean): Promise<{ changes: readonly FolderChange[], done: boolean, code?: OrivonErrorCode }> => {
    try {
      return await call('fs.watchNext', end ? { id: made.id, end } : { id: made.id }, WATCH_WAIT_MS)
    } catch (error) {
      if ((error as { code?: unknown } | null)?.code !== 'timeout') throw error
      return { changes: end ? [] : [{ kind: 'missed', path: '.' }], done: false }
    }
  }
  const awaitEnd = async (): Promise<void> => {
    while (!over) {
      const news = await ask(true)
      if (news.done) ended(news.code)
    }
  }
  awaitEnd().catch(() => { ended('internal') }) // orivon:floating-ok -- caught: the page's `closed` carries it
  return {
    id: made.id,
    closed,
    next: async (): Promise<WatchBatch> => {
      const news = await ask(false)
      if (news.done) ended(news.code)
      return news
    },
    close: async () => {
      await call('fs.close', { id: made.id }, WATCH_WAIT_MS)
      ended()
    }
  }
}
