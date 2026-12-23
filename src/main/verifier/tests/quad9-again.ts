// A resolver that does not answer is another thing than a name it does not resolve. Quad9 answers some of what GitHub's
// runners ask with a 5xx, so live-default-servers.test.ts asks again before it says anything of a server.

/** A question Quad9 did not answer: a 5xx or no answer in time. */
export class NotAnswered extends Error {}

export const QUAD9_TRIES = 3
export const QUAD9_PAUSE_MS = 5_000

/** `asked`, again while it throws `NotAnswered`; any answer, and any other failure, at once. */
export async function askingAgain<T> (asked: () => Promise<T>, host: string, pauseMs: number = QUAD9_PAUSE_MS): Promise<T> {
  const said: string[] = []
  for (;;) {
    try {
      return await asked()
    } catch (error) {
      if (!(error instanceof NotAnswered)) throw error
      said.push(error.message)
      if (said.length === QUAD9_TRIES) throw new Error(`Quad9 did not answer about ${host} in ${String(QUAD9_TRIES)} tries: ${said.join('; ')}`)
      await new Promise((done) => setTimeout(done, pauseMs))
    }
  }
}
