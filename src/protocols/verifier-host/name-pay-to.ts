// The account a name is paid to, for a page's code (`NAMES_PAY_0_1.payTo`) and the shell (`name-pay-to`): what ENS's address record for a coin holds, read through
// the light client at a block it has verified, or through the nodes the person ordered. The answer is the account and where it came from, never an Ethereum
// call a caller chooses: the host reads the one record of the one name and coin it was asked.

import { MAX_ADDRESS_NAME } from '../address.js'
import { isPayableCoinType } from '../resolution/coin-types.js'
import type { EthNetSelection } from '../resolution/eth-net-selection.js'
import { OFFCHAIN_NOT_FOLLOWED } from '../resolution/offchain-words.js'
import { RECORD_NOT_AN_ACCOUNT, readNamePayTo } from '../ens/pay-to.js'
import type { ProtocolRegistry } from '../registry.js'
import { ResolutionError } from '../resolution/records.js'
import { MAX_ANSWERED_BY, clipMessage } from './protocol.js'
import type { CodeReply, HostRequest, NamePayToAnswer } from './protocol.js'

type NamePayToRequest = Extract<HostRequest, { kind: 'name-pay-to' }>

export interface NamePayToSources {
  /** The Ethereum nodes that may answer, in the person's order. */
  readonly ethNet: EthNetSelection
  readonly registry: Pick<ProtocolRegistry, 'addresses'>
  /** How long one read may take in all; the default is the resolver's. */
  readonly budgetMs?: () => number
  /** Test builds only: the account a fixture name is paid to on a coin, answered as the fixture's and never proven. Undefined for a name that is no fixture. */
  readonly fixture?: (name: string, coinType: number) => string | null | undefined
}

const refuse = (reason: string): CodeReply<never> => ({ ok: false, failure: 'refused', reason })

/** The words a page may be told of a failure, which are fixed: any other is the resolution's own and is only clipped. */
const FIXED_WORDS: readonly string[] = [OFFCHAIN_NOT_FOLLOWED, RECORD_NOT_AN_ACCOUNT]

function failed (error: unknown): CodeReply<never> {
  const message = error instanceof Error ? error.message : String(error)
  const reason = clipMessage(message)
  if (error instanceof ResolutionError) {
    if (error.failure === 'invalid-name' || error.failure === 'unsupported') return { ok: false, failure: 'refused', reason }
    if (error.failure === 'unverifiable') return { ok: false, failure: 'unverifiable', reason }
  }
  return { ok: false, failure: 'unavailable', reason: FIXED_WORDS.find((words) => message.includes(words)) ?? reason }
}

/**
 * Reads the account `request.name` is paid to on `request.coinType`. Only a `.eth` name and a coin this build can check an account of are accepted, and `ccipRead`
 * is only ever `false` or not said. A name that holds no account for the coin answers `null`, which is an answer; a record that is no account of the coin is
 * `unavailable`, never `null`.
 */
export async function namePayTo (request: NamePayToRequest, sources: NamePayToSources, cancelled?: AbortSignal): Promise<CodeReply<NamePayToAnswer>> {
  const ccipRead: unknown = request.ccipRead
  if (ccipRead !== undefined && ccipRead !== false) return refuse('a lookup of a name may only be told to follow no offchain lookup')
  const served = request.name.length > MAX_ADDRESS_NAME ? undefined : sources.registry.addresses.servedName(request.name)
  if (served === undefined || served.namespace !== '.eth') return refuse('that is not a name this build reads an account for')
  if (!isPayableCoinType(request.coinType)) return refuse('that is not a coin this build can check an account of')
  const fixture = sources.fixture?.(request.name, request.coinType)
  if (fixture !== undefined) return { ok: true, recipient: fixture, provenance: { by: 'fixture', proven: false } }
  try {
    const paid = await readNamePayTo(request.name, request.coinType, sources.ethNet, {
      ...(ccipRead === false && { ccipRead }),
      ...(cancelled !== undefined && { signal: cancelled }),
      ...(sources.budgetMs !== undefined && { budgetMs: sources.budgetMs }),
      log: (line) => { console.error(`[verifier] ${line}`) }
    })
    return { ok: true, recipient: paid.recipient, provenance: { by: paid.answeredBy.provider.slice(0, MAX_ANSWERED_BY), proven: paid.answeredBy.proven, block: paid.block } }
  } catch (error) {
    return failed(error)
  }
}
