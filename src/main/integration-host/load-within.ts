// A hidden document loads with nobody watching. One whose script keeps its renderer busy never finishes loading, so the wait for it is bounded and can be called off.

/** A document comes from the integration's pinned files on disk: one that has not loaded by now is busy in its own script. */
export const DOCUMENT_LOAD_TIMEOUT_MS = 60_000

/** `load`, or a rejection when it has not settled in time or `signal` says nobody waits for it any more. The caller closes the view. */
export async function loadWithin (load: () => Promise<void>, signal?: AbortSignal, ms: number = DOCUMENT_LOAD_TIMEOUT_MS): Promise<void> {
  signal?.throwIfAborted()
  let timer: ReturnType<typeof setTimeout> | undefined
  let called: (() => void) | undefined
  const given = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => { reject(new Error(`the document did not load within ${String(ms / 1000)} seconds`)) }, ms)
    called = () => { reject(new Error('the host was stopped while its document loaded')) }
    signal?.addEventListener('abort', called, { once: true })
  })
  try {
    await Promise.race([load(), given])
  } finally {
    clearTimeout(timer)
    if (called !== undefined) signal?.removeEventListener('abort', called)
  }
}
