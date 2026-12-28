// The one request made to og.limo, and the reading of its answer. The answer is one server's unsigned word: nothing of it is trusted beyond being one IPFS address of
// the name that was asked about, read under a size cap and a time limit, with no cookie, no referrer and no redirect followed.
import { writtenOf } from '../../../standards/record-reading.js'
import { pointerOf } from '../integration/answer.js'
import { OG_LIMO_HOST } from './declaration.js'

export const TIMEOUT_MS = 8_000
export const MAX_BYTES = 4096

/** How the request failed: nothing came back that could be read (`unanswered`), or what came back is no answer to use (`unusable`). */
export class LimoFailure extends Error {
  override readonly name = 'LimoFailure'
  constructor (readonly failure: 'unanswered' | 'unusable') { super(`og.limo ${failure}`) }
}

export type LimoFetch = (url: string, init: RequestInit) => Promise<Response>

const unusable = (): LimoFailure => new LimoFailure('unusable')

/** The body as text, or `unusable` past the cap: the rest is not read. */
async function bounded (response: Response): Promise<string> {
  const reader = response.body?.getReader()
  if (reader === undefined) throw unusable()
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let text = ''
  let bytes = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) return text + decoder.decode()
    bytes += value.byteLength
    if (bytes > MAX_BYTES) {
      await reader.cancel().catch(() => {})
      throw unusable()
    }
    text += decoder.decode(value, { stream: true })
  }
}

/** The address an answer for `name` gives as text, or null when og.limo holds none for it. */
function addressOf (body: string, name: string): string | null {
  const answer: unknown = JSON.parse(body)
  if (typeof answer !== 'object' || answer === null || Array.isArray(answer)) throw unusable()
  const { name: named, managed } = answer as Record<string, unknown>
  if (named !== name) throw unusable()
  if (managed === null) return null
  if (typeof managed !== 'string') throw unusable()
  const pointer = pointerOf('ipfs', managed)
  const written = pointer === null ? undefined : writtenOf(pointer)
  if (written === undefined) throw unusable()
  return written.value
}

/**
 * The IPFS address og.limo keeps for `name`, a `<label>.og`, or null for none. Throws a `LimoFailure` for anything else.
 * @param signal fires when the call is no longer wanted
 */
export async function askManaged (fetch: LimoFetch, name: string, signal: AbortSignal): Promise<string | null> {
  let body: string
  try {
    const response = await fetch(`https://${OG_LIMO_HOST}/api/ipfs-site?name=${encodeURIComponent(name)}`, {
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
      signal: AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)])
    })
    if (!response.ok) throw new LimoFailure('unanswered')
    body = await bounded(response)
  } catch (error) {
    if (error instanceof LimoFailure) throw error
    // A body that is not UTF-8 is an answer, and no use; everything else is no answer.
    throw new LimoFailure(error instanceof TypeError && /encoded data/i.test(error.message) ? 'unusable' : 'unanswered')
  }
  try {
    return addressOf(body, name)
  } catch {
    throw unusable()
  }
}
