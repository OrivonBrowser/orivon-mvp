// `NAMES_0_1` for `.wei`: a name's records, read from the Wei Name Service contract through the nodes the person ordered. An answer says it is proven only when every
// read it was made of came back proven, at the block the records were read at. A name nobody holds answers no record; a read that could not be made or proven is
// `unavailable`, told in the browser's words under this row's name.

import type { IntegrationCallContext } from '../../../contracts/index.js'
import { ResolutionError } from '../../../protocols/resolution/records.js'
import { ETHEREUM_CODE } from './declaration.js'
import { weiNameFromHost } from './name.js'
import { textAnswerOf } from './records-answer.js'
import type { TextAnswer } from './records-answer.js'
import { recordsCall, recordsIn } from './records.js'
import { useChain } from './use-chain.js'
import type { Handle } from './use-chain.js'

/** The name an answer's `provenance.by` carries; the browser writes its own word for the row in its place. */
const SOURCE = 'Wei Name Service'

/** A host as the standard takes one: lower-case letters, digits, dots and hyphens. Anything else is no name at all. */
const HOST_NAME = /^[a-z0-9.-]{1,253}$/

export interface WeiNamesOptions {
  /** An error the browser reads as a refusal of what was asked (`orivonIntegration.refusal`). */
  readonly refusal: (reason: string) => Error
  /** An error that ends the call `unavailable` and shows these words (`orivonIntegration.unavailable`). */
  readonly unavailable: (words: string) => Error
}

export interface NamesAnswer extends TextAnswer { readonly provenance: { readonly by: string, readonly proven: boolean, readonly block?: number } }

/** A type, so it is one of the implementations `provide` takes. */
export type WeiNames = { readonly resolve: (context: IntegrationCallContext, name: unknown) => Promise<NamesAnswer> }

export function createWeiNames (options: WeiNamesOptions): WeiNames {
  function nameOf (name: unknown): string {
    if (typeof name !== 'string' || !HOST_NAME.test(name)) throw options.refusal('not a name')
    try {
      return weiNameFromHost(name)
    } catch (error) {
      throw options.refusal(error instanceof Error ? error.message : 'not a name')
    }
  }

  return {
    async resolve (context, name) {
      const host = nameOf(name)
      try {
        context.progress(`Reading ${host}`)
        const handle = await context.use(ETHEREUM_CODE, { proof: 'with' })
        if (handle === null) throw new ResolutionError('unavailable', 'no Ethereum node is set to answer')
        const chain = useChain(handle as Handle, context.signal)
        const block = await chain.latest()
        context.progress(`Reading the records at block ${block.toLocaleString('en-US')}`)
        const { to, data } = recordsCall(host)
        const reply = await chain.call(to, data, block)
        const proven = chain.proven()
        const records = recordsIn(reply, block, { id: 'use', provider: 'your Ethereum nodes', proven })
        if (proven) context.prove(block)
        return { ...textAnswerOf(records), provenance: { by: SOURCE, proven, block } }
      } catch (error) {
        if (context.signal.aborted) throw options.unavailable('the lookup ended before it was answered')
        throw options.unavailable(error instanceof Error ? error.message : String(error))
      }
    }
  }
}
