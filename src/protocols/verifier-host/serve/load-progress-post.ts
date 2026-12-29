// Tells main how a load's steps stand, at the rate the loading screen is drawn at: the first change at once, the changes of the next interval as
// one message when it ends, and the end of the load always. The files its page asks for after the end are told at that rate as well. Posting never delays or fails a load.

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
  let endSent = false

  const send = (): void => {
    clearTimeout(timer)
    timer = undefined
    postedAt = Date.now()
    try {
      const steps = progress.snapshot()
      endSent ||= steps.ended !== undefined
      post({ type: 'load-progress', host, partition, route, steps })
    } catch (error) {
      // A closed port is the host's to see once: the load goes on, and so does what is posted after.
      if (!failed) console.error('[verifier] could not post the steps of a load:', error)
      failed = true
    }
  }

  progress.onChange(() => {
    if (!endSent && progress.snapshot().ended !== undefined) {
      send()
      return
    }
    if (timer !== undefined) return
    const wait = postedAt + LOAD_PROGRESS_INTERVAL_MS - Date.now()
    if (wait <= 0) {
      send()
      return
    }
    timer = setTimeout(send, wait)
    timer.unref()
  })
  const now = progress.snapshot()
  if (now.steps.length > 0 || now.ended !== undefined) send()
}
