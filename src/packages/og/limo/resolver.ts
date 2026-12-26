import { decodeFunctionResult, encodeFunctionData, parseAbi } from 'viem'
import type { Address } from 'viem'
import type { IntegrationCallContext } from '../../../contracts/index.js'
import { ResolutionError } from '../../../protocols/resolution/records.js'
import { ChainError } from '../integration/chain.js'
import type { Chain } from '../integration/chain.js'
import { ETHEREUM_CODE } from '../integration/declaration.js'
import { sameAddress } from '../integration/hex.js'
import { keyOf, ogLabelFromHost } from '../integration/name.js'
import { REGISTRY, WRAPPER } from '../integration/pins.js'
import { useChain } from '../integration/use-chain.js'
import type { Handle } from '../integration/use-chain.js'
import { LimoFailure, askManaged } from './managed.js'
import type { LimoFetch } from './managed.js'

// `NAMES_0_1` for `.og` from og.limo's own address for a name. og.limo is told a name only when the registry says, proven, that one of the two wrappers holds it, which
// are the names it can serve. What comes back is og.limo's word alone, so it is never proven.

/** The OG.LIMO wrapper, which holds in the registry the names wrapped through og.limo. */
export const OG_LIMO_WRAPPER: Address = '0xba2bDaC52EFe7706cC7979e2728E957A0E392bde'

const WRAPPERS: readonly Address[] = [WRAPPER, OG_LIMO_WRAPPER]

/** A name og.limo may be asked about: one label under `.og`, letters and digits with hyphens inside, 32 at most. */
const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?$/
/** A host as the standard takes one. Anything else is no name at all. */
const HOST_NAME = /^[a-z0-9.-]{1,253}$/

const SOURCE = 'og.limo'
const registryAbi = parseAbi(['function owner(bytes32) view returns (address)'])

export interface OgLimoOptions {
  /** An error the browser reads as a refusal of what was asked (`orivonIntegration.refusal`). */
  readonly refusal: (reason: string) => Error
  /** An error that ends the call `unavailable` and shows these words (`orivonIntegration.unavailable`). */
  readonly unavailable: (words: string) => Error
  /** How the request leaves: the page's own `fetch` when none is given. */
  readonly fetch?: LimoFetch
}

export interface OgLimoAnswer {
  readonly ownerDefault: null
  readonly records: readonly { readonly type: 'ipfs', readonly value: string }[]
  readonly provenance: { readonly by: typeof SOURCE, readonly proven: false }
}

const answerOf = (records: OgLimoAnswer['records']): OgLimoAnswer => ({ ownerDefault: null, records, provenance: { by: SOURCE, proven: false } })
const nothing = (): OgLimoAnswer => answerOf([])

/** The label of a host og.limo may be asked about, or null. */
function labelOf (host: string): string | null {
  try {
    const label = ogLabelFromHost(host)
    return LABEL.test(label) ? label : null
  } catch (error) {
    if (error instanceof ResolutionError) return null
    throw error
  }
}

/** Whether the registry says, at its newest block, that a wrapper holds `label`. An owner that cannot be read is a name that is not there. */
async function heldByWrapper (chain: Chain, label: string): Promise<boolean> {
  const { number } = await chain.latest()
  const { data } = await chain.call(REGISTRY, encodeFunctionData({ abi: registryAbi, functionName: 'owner', args: [keyOf(label)] }), number)
  if (data === null) return false
  let owner: string
  try {
    owner = decodeFunctionResult({ abi: registryAbi, functionName: 'owner', data })
  } catch {
    return false
  }
  return WRAPPERS.some((wrapper) => sameAddress(owner, wrapper))
}

export function createOgLimoNames (options: OgLimoOptions): { readonly resolve: (context: IntegrationCallContext, name: unknown) => Promise<OgLimoAnswer> } {
  const fetch: LimoFetch = options.fetch ?? (async (url, init) => await globalThis.fetch(url, init))
  return {
    async resolve (context, name) {
      if (typeof name !== 'string' || !HOST_NAME.test(name)) throw options.refusal('not a name')
      const label = labelOf(name)
      if (label === null) return nothing()
      const host = `${label}.og`
      const { signal } = context
      const unfound = `${host} has no site on Ethereum that Orivon could open`
      try {
        signal.throwIfAborted()
        const proven = await context.use(ETHEREUM_CODE, { proof: 'only' })
        if (proven === null) throw new ChainError('unavailable', 'no Ethereum node is set to answer')
        const handle = proven as Handle
        // Only proven reads are made, so the handle that reports its proof is the same one.
        if (!await heldByWrapper(useChain({ proven: handle, reported: handle }, { signal }), label)) return nothing()
        signal.throwIfAborted()
        context.progress(`Asking og.limo about ${host}`)
        const value = await askManaged(fetch, host, signal)
        return value === null ? nothing() : answerOf([{ type: 'ipfs', value }])
      } catch (error) {
        if (error instanceof LimoFailure) {
          throw options.unavailable(error.failure === 'unanswered' ? `${unfound}, and og.limo could not be asked.` : `${unfound}, and og.limo answered something that Orivon cannot use.`)
        }
        if (signal.aborted) throw options.unavailable(`${host} could not be checked in time.`)
        throw options.unavailable(error instanceof Error ? error.message : String(error))
      }
    }
  }
}
