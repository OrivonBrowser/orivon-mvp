// The sign of life of file calls. A file call has no time limit (DESIGN.md), so a page whose call has waited long asks which of its calls the browser
// still has. A call is held from the turn its request arrives to the turn it is answered, and the channel keeps its order: one the browser does not
// have, whose answer the page has not got by the time this one comes, will never be answered.

/** The method the page asks with. The payload is `{ requestIds }`, the answer the ids that are not held. */
export const FILE_CALLS_ALIVE = 'fs.alive'
/** More than a page has unanswered at once. */
const MOST_IDS = 1024

const byFrame = new WeakMap<object, Map<string, number>>()

/** Holds the request; the answer lets it go. Counted, since a document that follows another in one frame numbers its requests anew. */
export function holdFileCall (frame: object, requestId: string): () => void {
  let held = byFrame.get(frame)
  if (held === undefined) byFrame.set(frame, held = new Map())
  const calls = held
  calls.set(requestId, (calls.get(requestId) ?? 0) + 1)
  return () => {
    const left = (calls.get(requestId) ?? 1) - 1
    if (left > 0) calls.set(requestId, left)
    else calls.delete(requestId)
  }
}

/** The ids of `payload` that `frame` has no file call under; undefined for a payload that is not one. */
export function notHeld (frame: object, payload: unknown): string[] | undefined {
  const ids = (payload as { requestIds?: unknown } | null | undefined)?.requestIds
  if (!Array.isArray(ids) || ids.length > MOST_IDS || !ids.every((id): id is string => typeof id === 'string')) return undefined
  const held = byFrame.get(frame)
  return ids.filter((id) => held?.has(id) !== true)
}
