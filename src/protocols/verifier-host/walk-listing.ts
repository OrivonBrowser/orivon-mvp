// The name step of a walk made for a front, listed the way a mount lists it, so the loading screen shows a name that is slow to resolve and a report tells how
// long the walk took. The walk runs before any mount of the name does, and without this the page would sit unlisted for as long as the rows take.

import { LoadProgress } from '../resolution/progress.js'
import type { StepReport } from '../resolution/progress.js'
import type { ChainEnd } from './name-chain.js'
import type { FetchRoute, FromHost } from './protocol.js'
import { postProgress } from './serve/load-progress-post.js'

/** Starts telling the shell how `progress`, the load of `host`, stands. */
export type ListWalk = (progress: LoadProgress, host: string) => void

export interface WalkListing {
  /** Each line the rows say goes to the name step, as a mount's does. */
  readonly report: StepReport
  /** The walk ended in `end`. A walk that found content leaves its load open for the mount that follows, and closes it when none takes the walk in time. */
  readonly ended: (end: ChainEnd) => void
  /** The load is over: the mount took the walk, or no mount came. The first call decides. */
  readonly close: () => void
}

/**
 * The origin of the page a request for `host` belongs to, the partition a load of it is told under (`main/verifier/partition.ts` names a navigation's the same
 * way), or undefined for a host a URL cannot hold.
 */
export function partitionOfHost (host: string): string | undefined {
  try {
    return new URL(`https://${host}`).origin
  } catch {
    return undefined
  }
}

/** Tells the shell through `post` of each walk handed to it, as the load of its host in the page of that host over `travels`. */
export function postingWalks (travels: FetchRoute, post: (message: FromHost) => void): ListWalk {
  return (progress, host) => {
    const partition = partitionOfHost(host)
    if (partition !== undefined) postProgress(progress, host, partition, travels, post)
  }
}

/**
 * Lists the walk of `name`, asked for `host`, on a load handed to `tell`, with its name step by `by` as a mount's reads. Nothing when no one follows walks.
 * `waitMs`: how long a walk that found content waits for its mount.
 */
export function listWalk (tell: ListWalk | undefined, host: string, name: string, by: string, waitMs: number): WalkListing | undefined {
  if (tell === undefined) return undefined
  const progress = new LoadProgress()
  const step = progress.open({ stage: 'name', by, label: `Finding where ${name} points` })
  let timer: ReturnType<typeof setTimeout> | undefined
  const close = (): void => {
    clearTimeout(timer)
    progress.end('loaded')
  }
  tell(progress, host)
  return {
    report: step.report,
    ended: (end) => {
      switch (end.kind) {
        case 'records':
          // A mount follows and lists the rest on a load of its own, which replaces this one on the screen.
          step.done()
          timer = setTimeout(close, waitMs)
          timer.unref()
          return
        case 'stop':
          step.failed(end.error.message)
          progress.end('failed')
          return
        case 'addresses':
        case 'engine':
          // Nothing of the host's follows: the page is dialled or left to the browser.
          step.done()
          close()
      }
    },
    close
  }
}
