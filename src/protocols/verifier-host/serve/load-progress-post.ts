// Makes the `LoadProgress` of one load and tells main how it stands, at the rate the loading screen is drawn at: the first change at once, the
// changes of the next interval as one message when it ends, and the end of the load always. Posting never delays or fails a load.

import { LoadProgress } from '../../resolution/progress.js'
import { LOAD_PROGRESS_INTERVAL_MS } from '../protocol.js'
import type { FromHost } from '../protocol.js'

/** The steps of a load of `host` in `partition`, posted to main through `post` as they change. */
export function postedProgress (host: string, partition: string, post: (message: FromHost) => void): LoadProgress {
  const progress = new LoadProgress()
  let postedAt = Number.NEGATIVE_INFINITY
  let timer: ReturnType<typeof setTimeout> | undefined
  let failed = false

  const send = (): void => {
    clearTimeout(timer)
    timer = undefined
    postedAt = Date.now()
    try {
      post({ type: 'load-progress', host, partition, steps: progress.snapshot() })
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
  return progress
}
