// Tells main how a load's steps stand, at the rate the loading screen is drawn at: the first change at once, the changes of the next interval as
// one message when it ends, and the end of the load always. Posting never delays or fails a load.

import type { LoadProgress } from '../../resolution/progress.js'
import { LOAD_PROGRESS_INTERVAL_MS } from '../protocol.js'
import type { FetchRoute, FromHost } from '../protocol.js'

/**
 * Posts the steps of `progress`, a load of `host` in `partition` over `route`, to main through `post` from now on: the steps it has already, when it has any
 * (or has ended), at once, and each change after. A load nobody posts is recorded all the same and costs main nothing.
 */
export function postProgress (progress: LoadProgress, host: string, partition: string, route: FetchRoute, post: (message: FromHost) => void): void {
  let postedAt = Number.NEGATIVE_INFINITY
  let timer: ReturnType<typeof setTimeout> | undefined
  let failed = false

  const send = (): void => {
    clearTimeout(timer)
    timer = undefined
    postedAt = Date.now()
    try {
      post({ type: 'load-progress', host, partition, route, steps: progress.snapshot() })
    } catch (error) {
      // A closed port is the host's to see once: the load goes on, and so does what is posted after.
      if (!failed) console.error('[verifier] could not post the steps of a load:', error)
      failed = true
    }
  }

  progress.onChange(() => {
    if (timer !== undefined) {
      if (progress.snapshot().ended !== undefined) send()
      return
    }
    const wait = postedAt + LOAD_PROGRESS_INTERVAL_MS - Date.now()
    if (wait <= 0 || progress.snapshot().ended !== undefined) {
      send()
      return
    }
    timer = setTimeout(send, wait)
    timer.unref()
  })
  const now = progress.snapshot()
  if (now.steps.length > 0 || now.ended !== undefined) send()
}
