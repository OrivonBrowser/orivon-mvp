import type { IntegrationCallContext } from '../../../contracts/index.js'
import { ResolutionError } from '../../../protocols/resolution/records.js'
import { ChainError } from './chain.js'
import { readCensus } from './census.js'
import type { Census } from './census.js'
import bundled from './census.json'
import { ETHEREUM_CODE } from './declaration.js'
import { readOg } from './lookup.js'
import { ogLabelFromHost } from './name.js'
import { textAnswerOf } from './answer.js'
import type { TextAnswer } from './answer.js'
import { createSession, OgRefusal } from './tail.js'
import { useChain } from './use-chain.js'
import type { Handle } from './use-chain.js'

/** What a resolution may spend on the recent history of a name: a reload continues from the windows already read. */
export const DEFAULT_BUDGET_MS = 30_000

/** The name the answer's `provenance.by` carries; the browser writes its own word for the row in its place. */
const SOURCE = 'Linagee'

/** A host as the standard takes one: lower-case letters, digits, dots and hyphens. Anything else is no name at all. */
const HOST_NAME = /^[a-z0-9.-]{1,253}$/

export interface OgNamesOptions {
  /** An error the browser reads as a refusal of what was asked (`orivonIntegration.refusal`). */
  readonly refusal: (reason: string) => Error
  /** An error that ends the call `unavailable` and shows these words (`orivonIntegration.unavailable`). */
  readonly unavailable: (words: string) => Error
  /** What the history of the names up to its checkpoint was: the census bundled beside this file by default. */
  readonly census?: Census
  /** How long one resolution may take before it refuses and keeps what it read, in milliseconds. A site's mount waits 45 s for the name and its content together, so the default leaves most of it for the content. */
  readonly budgetMs?: number
  /** The clock, for a test. */
  readonly now?: () => number
}

/** What `resolve` answers: the standard's shape, and the proof it vouches for. */
export interface NamesAnswer extends TextAnswer {
  readonly provenance: { readonly by: string, readonly proven: boolean, readonly block?: number }
}

/** The words an `unavailable` call carries for a failure of the lookup: the browser shows the first line, cut to its limit. */
function wordsOf (error: unknown, host: string, signal: AbortSignal): string {
  if (error instanceof OgRefusal) return error.message
  if (signal.aborted) return `${host} could not be checked in time. What was checked is kept: reload to continue.`
  if (error instanceof ChainError || error instanceof ResolutionError) return error.message
  return error instanceof Error ? error.message : String(error)
}

const NOTHING: TextAnswer = { ownerDefault: null, records: [] }

/**
 * `NAMES_0_1` for `.og`: a name's records from the Linagee contracts, read through the Ethereum nodes the person ordered. Every read of state is asked of a node that proves
 * it (`proof: 'only'`), so the answer is proven at the block it names; the logs of the newest blocks are each held to a proven receipt, and the older history is a node's word
 * (README.md section What it answers says what each can do). A record counts only by the freshness rule of README.md; one that cannot be vouched for in the time the call has
 * fails the call with its reason, never answers in part. The session, the windows it kept and the turns at the node, lives as long as the page that holds it.
 */
export function createOgNames (options: OgNamesOptions): { readonly resolve: (context: IntegrationCallContext, name: unknown) => Promise<NamesAnswer> } {
  const session = createSession(options.now === undefined ? {} : { now: options.now })
  const now = options.now ?? Date.now
  const budgetMs = options.budgetMs ?? DEFAULT_BUDGET_MS
  let census: Census | undefined = options.census
  return {
    async resolve (context, name) {
      if (typeof name !== 'string' || !HOST_NAME.test(name)) throw options.refusal('not a name')
      let label: string
      try {
        label = ogLabelFromHost(name)
      } catch (error) {
        // A host that is not one label under `.og` is no name Linagee holds: nothing, as any name that does not exist.
        if (error instanceof ResolutionError) return { ...NOTHING, provenance: { by: SOURCE, proven: false } }
        throw error
      }
      const { signal } = context
      try {
        signal.throwIfAborted()
        context.progress(`Reading ${name}`)
        const [proven, reported] = await Promise.all([context.use(ETHEREUM_CODE, { proof: 'only' }), context.use(ETHEREUM_CODE, { proof: 'with' })])
        if (proven === null || reported === null) throw new ChainError('unavailable', 'no Ethereum node is set to answer')
        const chain = useChain({ proven: proven as Handle, reported: reported as Handle }, { signal })
        census ??= readCensus(bundled)
        const found = await readOg(chain, label, { session, census, signal, deadlineAt: Math.min(context.deadlineAt, now() + budgetMs) })
        return { ...textAnswerOf(found.counted), provenance: { by: SOURCE, proven: true, block: found.block } }
      } catch (error) {
        throw options.unavailable(wordsOf(error, name, signal))
      }
    }
  }
}
