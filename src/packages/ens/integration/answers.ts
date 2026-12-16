import type { IntegrationCallContext } from '../../../contracts/index.js'
import { isPayableCoinType } from '../../../protocols/resolution/coin-types.js'
import { writeContenthash } from '../../../standards/record-writing.js'
import { OFFCHAIN_NOT_FOLLOWED } from '../../../protocols/resolution/offchain-words.js'
import { RECORD_NOT_AN_ACCOUNT } from '../../../protocols/resolution/pay-to-words.js'
import { ResolutionError } from '../../../protocols/resolution/records.js'
import { CONTENTHASH_TYPES } from './contenthash-forms.js'
import { ENS_PACKAGE, ETHEREUM_CODE } from './declaration.js'
import { ensNameFromHost } from './name.js'
import { readNameOwner } from './owner.js'
import { readNamePayTo } from './pay-to.js'
import { createEnsResolver } from './resolver.js'
import { textAnswerOf } from './records-answer.js'
import type { TextAnswer } from './records-answer.js'
import { useNodes } from './use-nodes.js'
import type { Handle, UseNodes } from './use-nodes.js'

/** The name an answer's `provenance.by` carries; the browser writes its own word for the row in its place. */
const SOURCE = 'ENS'

/** A host as the standard takes one: lower-case letters, digits, dots and hyphens. Anything else is no name at all. */
const HOST_NAME = /^[a-z0-9.-]{1,253}$/

/** What a resolution may take when nothing says otherwise, in milliseconds. */
const DEFAULT_BUDGET_MS = 45_000

/** Where the person finds the package's page: the address every installed package's page has. */
const ENS_PACKAGE_ADDRESS = `orivon://integrations/GUI/${ENS_PACKAGE}`

/**
 * What a site asking this resolver to change a name is told: the change is the person's, made on the package's page, one confirmed change at a time. The router tells an integration's
 * words under its row's name and keeps at most `MAX_CONDITION_WORDS` of them, so the address of the page has to end inside that bound or it is cut.
 */
export const RECORD_CHANGE_ELSEWHERE = `it only reads names; change one at ${ENS_PACKAGE_ADDRESS}`

/** What a lookup of the names that hold nothing says: nothing, and nobody who vouches for it. */
const NOTHING: TextAnswer = { ownerDefault: null, records: [] }

export interface EnsNamesOptions {
  /** An error the browser reads as a refusal of what was asked (`orivonIntegration.refusal`). */
  readonly refusal: (reason: string) => Error
  /** An error that ends the call `unavailable` and shows these words (`orivonIntegration.unavailable`). */
  readonly unavailable: (words: string) => Error
  /** Where a line about a read that could not be made goes, for the log a report carries. It names no name. */
  readonly log?: (line: string) => void
}

/** The answer's own word on its proof: whether every read it was made of was proven, and the block they were read at. */
export interface Proof { readonly by: string, readonly proven: boolean, readonly block?: number }

export interface NamesAnswer extends TextAnswer { readonly provenance: Proof }
export interface OwnerAnswer { readonly owner: string | null, readonly provenance: Proof }
export interface PayToAnswer { readonly recipient: string | null, readonly provenance: Proof }

export interface EnsNames {
  readonly resolve: (context: IntegrationCallContext, name: unknown) => Promise<NamesAnswer>
  readonly payTo: (context: IntegrationCallContext, name: unknown, coinType: unknown) => Promise<PayToAnswer>
  readonly owner: (context: IntegrationCallContext, name: unknown) => Promise<OwnerAnswer>
  readonly setRecord: (context: IntegrationCallContext, name: unknown, recordType: unknown, value: unknown) => Promise<never>
}

/**
 * `NAMES_0_1`, `NAMES_0_2`, `NAMES_PAY_0_1` and `NAMES_OWNER_0_1` for `.eth`: a name's records, the account it is paid to on a coin and the account that controls it, each read from
 * Ethereum through the nodes the person ordered, with CCIP-Read followed at the node. An answer says it is proven only when every read it was made of came back proven, at the block
 * the reads share; any other is the word of the node that answered, and says so. A failure is told in the browser's words under this row's name.
 */
export function createEnsNames (options: EnsNamesOptions): EnsNames {
  const log = options.log ?? (() => {})

  /** The nodes of a call: its handle of the Ethereum read code, asked with proof, or the failure that no node is set to answer. */
  async function nodesOf (context: IntegrationCallContext): Promise<UseNodes> {
    const handle = await context.use(ETHEREUM_CODE, { proof: 'with' })
    if (handle === null) throw new ResolutionError('unavailable', 'no Ethereum node is set to answer')
    return useNodes(handle as Handle)
  }

  /** How a failed read ends the call: a name that cannot be one is refused, anything else is `unavailable` in the words of the failure. */
  function ended (error: unknown, context: IntegrationCallContext): Error {
    if (error instanceof ResolutionError && (error.failure === 'invalid-name' || error.failure === 'unsupported')) return options.refusal(error.message)
    if (context.signal.aborted) return options.unavailable('the lookup ended before it was answered')
    const words = error instanceof Error ? error.message : String(error)
    return options.unavailable(words.includes(OFFCHAIN_NOT_FOLLOWED) ? OFFCHAIN_NOT_FOLLOWED : words.includes(RECORD_NOT_AN_ACCOUNT) ? RECORD_NOT_AN_ACCOUNT : words)
  }

  /** The word on proof an answer carries, and the same said beside the answer: nothing is said for an answer that was not proven. */
  function proofOf (context: IntegrationCallContext, nodes: UseNodes, block: number | undefined): Proof {
    if (nodes.tally.proven) context.prove(block)
    return { by: SOURCE, proven: nodes.tally.proven, ...(block !== undefined && { block }) }
  }

  const budgetOf = (context: IntegrationCallContext): (() => number) => () => Math.max(1, Math.min(DEFAULT_BUDGET_MS, context.deadlineAt - Date.now()))

  /** A name of this resolver's namespace in the one spelling its origin has, or a refusal. */
  function nameOf (name: unknown): string {
    if (typeof name !== 'string' || !HOST_NAME.test(name)) throw options.refusal('not a name')
    try {
      return ensNameFromHost(name)
    } catch (error) {
      throw options.refusal(error instanceof Error ? error.message : 'not a name')
    }
  }

  return {
    async resolve (context, name) {
      const host = nameOf(name)
      try {
        context.progress(`Reading ${host}`)
        const nodes = await nodesOf(context)
        const resolver = createEnsResolver({ ethNet: nodes.selection, budgetMs: budgetOf(context), log })
        const records = await resolver.resolve(host, context.signal, (line) => { context.progress(line) })
        const blocks = records.flatMap((record) => record.provenance.via === 'chain' ? [record.provenance.block] : [])
        return { ...textAnswerOf(records), provenance: proofOf(context, nodes, blocks.length === 0 ? undefined : Math.min(...blocks)) }
      } catch (error) {
        // A name nobody has records for answers none: an answer, not a failure, and nobody vouches for the absence.
        if (error instanceof ResolutionError && error.failure === 'not-found') return { ...NOTHING, provenance: { by: SOURCE, proven: false } }
        throw ended(error, context)
      }
    },

    async payTo (context, name, coinType) {
      const host = nameOf(name)
      if (typeof coinType !== 'number' || !isPayableCoinType(coinType)) throw options.refusal('that is not a coin this build can check an account of')
      try {
        const nodes = await nodesOf(context)
        const paid = await readNamePayTo(host, coinType, nodes.selection, { signal: context.signal, budgetMs: budgetOf(context), log })
        return { recipient: paid.recipient, provenance: proofOf(context, nodes, paid.block) }
      } catch (error) {
        throw ended(error, context)
      }
    },

    async owner (context, name) {
      const host = nameOf(name)
      try {
        const nodes = await nodesOf(context)
        const found = await readNameOwner(host, nodes.selection, context.signal)
        return { owner: found.owner.toLowerCase(), provenance: proofOf(context, nodes, found.block) }
      } catch (error) {
        // A name that holds no owner is an answer, not a failure.
        if (error instanceof ResolutionError && error.failure === 'not-found') return { owner: null, provenance: { by: SOURCE, proven: false } }
        throw ended(error, context)
      }
    },

    async setRecord (_context, name, recordType, value) {
      nameOf(name)
      if (recordType !== 'contenthash' || typeof value !== 'string') throw options.refusal('only a contenthash can be set')
      const encoded = writeContenthash(value, CONTENTHASH_TYPES)
      if (!encoded.ok) throw options.refusal('a contenthash is an ipfs://, ipns:// or bzz:// address with no path')
      // The resolver reads only: it holds no key and sends nothing, so it can never put a person's address into an answer to a site. A name is changed on the record page of this package.
      throw options.unavailable(RECORD_CHANGE_ELSEWHERE)
    }
  }
}
