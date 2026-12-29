// How fast a host's document may ask the browser for things: a bucket of `capacity` requests that refills `perSecond`, so a document that floods the channel is refused instead of answered. No Electron.

/** A bucket that starts full at `since` and answers whether one more request may be taken at the time `now` gives. */
export function createTokenBucket (now: () => number, bucket: { readonly capacity: number, readonly perSecond: number }, since: number): () => boolean {
  let tokens: number = bucket.capacity
  let refilledAt = since
  return () => {
    const time = now()
    tokens = Math.min(bucket.capacity, tokens + Math.max(0, time - refilledAt) * bucket.perSecond / 1000)
    refilledAt = time
    if (tokens < 1) return false
    tokens -= 1
    return true
  }
}
