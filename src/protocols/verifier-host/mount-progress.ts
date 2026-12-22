// What a mount under way hears of from the code it runs: that bytes of its content arrived, and that it is waiting for a
// node to start. Carried by the async context, so no gatherer passes it along and each mount hears only of its own
// reads. Outside a mount both calls do nothing.

import { AsyncLocalStorage } from 'node:async_hooks'
import { hearReceived } from '../gateways/gateways.js'

export interface MountProgress {
  /** A source gave bytes it answered with success. */
  received: () => void
  /** `work` is the wait for a node that is starting: none of it is the mount's own time. */
  waiting: <T>(work: Promise<T>) => Promise<T>
}

const current = new AsyncLocalStorage<MountProgress>()

export async function watchMount<T> (progress: MountProgress, mount: () => Promise<T>): Promise<T> {
  return await current.run(progress, mount)
}

/** The mount under way, for what hears of its content outside the mount's own async context (a message from a source that runs as a page). */
export function currentMount (): MountProgress | undefined {
  return current.getStore()
}

/** Bytes of the content arrived, for the mount under way. */
export function bytesArrived (): void {
  current.getStore()?.received()
}

hearReceived(bytesArrived)

export async function whileNodeStarts<T> (work: Promise<T>): Promise<T> {
  const progress = current.getStore()
  return await (progress === undefined ? work : progress.waiting(work))
}
