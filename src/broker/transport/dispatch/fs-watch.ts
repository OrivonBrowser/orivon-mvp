// `fs.dirWatch` and `fs.watchNext`, and what ends a page's watches with the page.

import { fail } from '../../errors.js'
import type { BrokerFolderWatch, WatchNews } from '../../capabilities/folder-watch.js'
import type { FailableDirectoryHandle } from '../../handles/handle-contracts.js'
import { createPortRegistry } from '../relay/port-registry.js'
import type { PortRegistry } from '../relay/port-registry.js'
import type { ControlEvent, ControlSender } from '../relay/port-transport.js'
import type { FsDirWatchParams, FsWatchNextParams } from '../fs-dir-validation.js'

export interface WatchTransport {
  readonly registry: PortRegistry<BrokerFolderWatch>
  /** What to close when a sender's page is replaced or goes. */
  readonly pages: WeakMap<ControlSender, Set<() => void>>
}

export function createWatchTransport (): WatchTransport {
  return { registry: createPortRegistry(), pages: new WeakMap() }
}

/** `did-navigate` is a new document in the top frame, the only one these calls are answered for (a reload too). */
const PAGE_ENDS = ['did-navigate', 'render-process-gone', 'destroyed'] as const

function watchesOfPage (transport: WatchTransport, sender: ControlSender): Set<() => void> {
  let closers = transport.pages.get(sender)
  if (closers !== undefined) return closers
  closers = new Set()
  transport.pages.set(sender, closers)
  const set = closers
  const emitter = sender as unknown as { on?: (event: string, listener: () => void) => void }
  for (const event of PAGE_ENDS) emitter.on?.(event, () => { for (const close of [...set]) close() })
  return set
}

export async function openWatch (
  transport: WatchTransport | undefined, origin: string, dir: FailableDirectoryHandle,
  params: FsDirWatchParams, event: ControlEvent | undefined, abandoned: AbortSignal | undefined
): Promise<{ readonly id: string } | undefined> {
  if (transport === undefined || event === undefined) throw fail('internal', 'no folder-watch transport configured for this broker')
  const closers = watchesOfPage(transport, event.sender)
  let pageGone = false
  const meanwhile = (): void => { pageGone = true }
  closers.add(meanwhile)
  let watch: BrokerFolderWatch
  try {
    watch = await dir.watch({
      ...(params.path === undefined ? {} : { path: params.path }),
      ...(params.recursive === undefined ? {} : { recursive: params.recursive })
    })
  } finally {
    closers.delete(meanwhile)
  }
  if (pageGone || abandoned?.aborted === true || event.sender.isDestroyed()) {
    watch.close()
    return undefined
  }
  const close = (): void => { watch.close() }
  closers.add(close)
  transport.registry.register(origin, watch.id, watch)
  watch.onForgotten(() => {
    closers.delete(close)
    transport.registry.remove(origin, watch.id)
  })
  return { id: watch.id }
}

/** An id this origin does not hold reads as a watch that is over: it says nothing about anybody else's. */
export async function readWatch (transport: WatchTransport | undefined, origin: string, { id, end }: FsWatchNextParams): Promise<WatchNews> {
  const watch = transport?.registry.get(origin, id)
  if (watch === undefined) return { changes: [], done: true }
  return end === true ? await watch.ended() : await watch.next()
}

export function closeWatch (transport: WatchTransport | undefined, origin: string, id: string): void {
  transport?.registry.get(origin, id)?.close()
}
