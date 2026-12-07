// `get` of `SWARM_0_1` and of the read group of `SWARM_0_2`, answered by the node's page: the bytes of one file of Swarm content, read through the verifying reader over the node's own API in the space of
// the site the call serves (`IntegrationCallContext.partition`), so a chunk a site's reads leave in this page's cache is never served to another site from it. The node's own store is one for every site and may
// answer a chunk it already retrieved faster to any of them: nothing here keeps that out. Every chunk is hashed against its address and a path that does not
// name a file inside the content is refused before anything is asked of the node. The one reference that names no content, `SWARM_WAKE_REFERENCE`, only starts the node: the reader's page asks for it.
import type { IntegrationCallContext } from '../../../contracts/index.js'
import { ResolutionError } from '../../../protocols/resolution/records.js'
import type { NameRecord } from '../../../protocols/resolution/records.js'
import { addressPointer, canonicalCid } from '../reader/address.js'
import { collect } from '../reader/row.js'
import type { SwarmReader } from '../reader/row.js'
import { SWARM_WAKE_REFERENCE } from './declaration.js'

/** What `get` may answer: the bound of the standard's result. */
export const MAX_READ_BYTES = 4 * 1024 * 1024
const MAX_PATH = 1024
const WORDS = 140

const clip = (words: string): string => words.length <= WORDS ? words : `${words.slice(0, WORDS - 1)}…`
const withoutLeadingSlash = (path: string): string => path.startsWith('/') ? path.slice(1) : path

/** The path as the site is asked for it: from the root, each segment percent-encoded. */
function targetOf (path: string | undefined): string {
  const relative = withoutLeadingSlash(path ?? '')
  return relative === '' ? '/' : `/${relative.split('/').map(encodeURIComponent).join('/')}`
}

/** Why `path` can name no file inside the content: a dot or an empty segment, a control character, a query or a fragment. One leading slash is how a caller spells a path from the root. */
export function pathRefusal (path: string | undefined): string | undefined {
  if (path === undefined) return undefined
  if (path.length > MAX_PATH) return `the path is longer than ${String(MAX_PATH)} characters`
  if (/[\x00-\x1f\x7f\\?#]/.test(path)) return 'the path holds a character it may not'
  const segments = withoutLeadingSlash(path).split('/')
  if (segments.some((segment) => segment === '.' || segment === '..')) return 'the path holds a dot segment'
  if (segments.slice(0, -1).some((segment) => segment === '')) return 'the path holds an empty segment'
  return undefined
}

export interface GetDeps {
  /** Starts the node unless it runs; rejects with why it will not. */
  readonly ensure: () => Promise<unknown>
  /** The idle time of the node starts again. */
  readonly touch: () => void
  readonly reader: Pick<SwarmReader, 'gatherer'>
  /** `orivonIntegration.refusal`, `orivonIntegration.limit` and `orivonIntegration.unavailable`: the errors a function throws to decline a call, to say a bound was reached, or to say why it cannot answer. */
  readonly refusal: (reason: string) => Error
  readonly limit: (reason: string) => Error
  readonly unavailable: (words: string) => Error
}

export type Get = (context: IntegrationCallContext, reference: unknown, path?: unknown) => Promise<Uint8Array>

export function createGet (deps: GetDeps): Get {
  return async (context, reference, path) => {
    const written = String(reference)
    if (written === SWARM_WAKE_REFERENCE) {
      await deps.ensure()
      deps.touch()
      return new Uint8Array()
    }
    const given = path === undefined ? undefined : String(path)
    const refused = pathRefusal(given)
    if (refused !== undefined) throw deps.refusal(refused)
    let cid: string
    try {
      cid = canonicalCid(written)
    } catch (error) {
      throw deps.refusal(error instanceof ResolutionError ? clip(error.message) : 'the reference is not a Swarm reference')
    }
    await deps.ensure()
    deps.touch()
    const record: NameRecord = { type: 'contenthash', pointer: addressPointer(cid), provenance: { via: 'address' } }
    try {
      const site = await deps.reader.gatherer.mount(cid, [record], context.signal, context.partition)
      const file = await site.open(targetOf(given), undefined, context.signal)
      if (file.listing === true) throw deps.refusal('that names a folder, not a file')
      if (file.size > MAX_READ_BYTES) throw deps.limit(`the file is ${String(file.size)} bytes, over the limit of ${String(MAX_READ_BYTES)}`)
      const bytes = await collect(file.body, MAX_READ_BYTES + 1)
      if (bytes.length > MAX_READ_BYTES) throw deps.limit(`the file is longer than the limit of ${String(MAX_READ_BYTES)} bytes`)
      return bytes
    } catch (error) {
      if (error instanceof ResolutionError) {
        // A lie, a missing path and a node that could not serve all end the same way for the asker: nothing is handed over, and the next provider is asked.
        throw error.failure === 'invalid-name' || error.failure === 'unsupported' ? deps.refusal(clip(error.message)) : deps.unavailable(clip(error.message))
      }
      throw error
    }
  }
}
