// How many requests may be under way at once, to one key and in all. A further one waits its turn, in order.

/** Gives back the turn; a second call does nothing. */
export type Release = () => void

export type TakeSlot = (key: string, signal?: AbortSignal) => Promise<Release>

export function createSlots (perKey: number, total: number): TakeSlot {
  const held = new Map<string, number>()
  let all = 0
  const waiting: Array<{ readonly key: string, readonly start: () => void }> = []
  const free = (key: string): boolean => all < total && (held.get(key) ?? 0) < perKey
  const take = (key: string): Release => {
    all++
    held.set(key, (held.get(key) ?? 0) + 1)
    let done = false
    return () => {
      if (done) return
      done = true
      all--
      const left = (held.get(key) ?? 1) - 1
      if (left === 0) held.delete(key)
      else held.set(key, left)
      for (let at = 0; at < waiting.length && all < total;) {
        const next = waiting[at]!
        if (!free(next.key)) { at++; continue }
        waiting.splice(at, 1)
        next.start()
      }
    }
  }
  return async (key, signal) => {
    signal?.throwIfAborted()
    if (free(key)) return take(key)
    return await new Promise<Release>((resolve, reject) => {
      const entry = { key, start: () => { signal?.removeEventListener('abort', leave); resolve(take(key)) } }
      const leave = (): void => {
        waiting.splice(waiting.indexOf(entry), 1)
        reject(signal?.reason as Error)
      }
      signal?.addEventListener('abort', leave, { once: true })
      waiting.push(entry)
    })
  }
}
