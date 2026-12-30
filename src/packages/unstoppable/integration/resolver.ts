// `NAMES_0_1` for the names of Unstoppable Domains: the records of a name on its home chain, as two servers say them alike, and for a name Polygon does not hold what
// Ethereum holds of it, where the older names are. That is Unstoppable Domains' own order: a name that moved leaves its old records behind. No answer is proven, a name
// found on Ethereum included, since what says it did not move is the word of the home chain's servers.
import type { IntegrationCallContext } from '../../../contracts/index.js'
import { ResolutionError } from '../../../protocols/resolution/records.js'
import { readEthereum } from './ethereum.js'
import { readEvm } from './evm.js'
import { unstoppableNameFromHost } from './name.js'
import type { UnstoppableName } from './name.js'
import { answerOf, namesOnlyAServer } from './records.js'
import type { Held, TextAnswer } from './records.js'
import { CHAIN_NAMES, agreed } from './servers.js'
import type { RpcFetch } from './servers.js'
import { readSolana } from './solana.js'

/** The name an answer's `provenance.by` carries; the browser writes its own word for the row in its place. */
const SOURCE = 'Unstoppable Domains'

/** A host as the standard takes one: lower-case letters, digits, dots and hyphens. Anything else is no name at all. */
const HOST_NAME = /^[a-z0-9.-]{1,253}$/

export interface UnstoppableNamesOptions {
  /** An error the browser reads as a refusal of what was asked (`orivonIntegration.refusal`). */
  readonly refusal: (reason: string) => Error
  /** An error that ends the call `unavailable` and shows these words (`orivonIntegration.unavailable`). */
  readonly unavailable: (words: string) => Error
  /** How a request leaves: the page's own `fetch` when none is given. */
  readonly fetch?: RpcFetch
}

export interface NamesAnswer extends TextAnswer { readonly provenance: { readonly by: typeof SOURCE, readonly proven: false } }

/** A type, so it is one of the implementations `provide` takes. */
export type UnstoppableNames = { readonly resolve: (context: IntegrationCallContext, name: unknown) => Promise<NamesAnswer> }

export function createUnstoppableNames (options: UnstoppableNamesOptions): UnstoppableNames {
  const fetch: RpcFetch = options.fetch ?? (async (url, init) => await globalThis.fetch(url, init))

  function nameOf (name: unknown): UnstoppableName {
    if (typeof name !== 'string' || !HOST_NAME.test(name)) throw options.refusal('not a name')
    try {
      return unstoppableNameFromHost(name)
    } catch (error) {
      throw options.refusal(error instanceof Error ? error.message : 'not a name')
    }
  }

  async function read (context: IntegrationCallContext, { name, labels, home }: UnstoppableName): Promise<Held | null> {
    context.progress(`Asking two ${CHAIN_NAMES[home]} servers about ${name}`)
    const atHome = await agreed(home, fetch, context.signal, home === 'solana' ? readSolana(labels) : readEvm(home, name))
    if (atHome !== null || home !== 'polygon') return atHome
    context.progress(`Looking for ${name} on Ethereum`)
    return await readEthereum(context, name)
  }

  return {
    async resolve (context, name) {
      const asked = nameOf(name)
      let held: Held | null
      try {
        held = await read(context, asked)
      } catch (error) {
        if (context.signal.aborted) throw options.unavailable(`${asked.name} could not be checked in time.`)
        throw options.unavailable(error instanceof ResolutionError ? error.message : `${asked.name} could not be read.`)
      }
      const answer = answerOf(held ?? {})
      if (answer.ownerDefault === null && answer.records.length === 0 && held !== null && namesOnlyAServer(held)) {
        throw options.unavailable(`${asked.name} names only the address of a web server. No certificate can say that server is ${asked.name}, so Orivon does not open it.`)
      }
      return { ...answer, provenance: { by: SOURCE, proven: false } }
    }
  }
}
