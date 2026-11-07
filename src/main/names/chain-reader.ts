// The reads of a name change as the names caller makes them: each one the light client's, so the answer says whether it was checked and at which block.
import { NAMES_PRINCIPAL } from '../../broker/policy/principal.js'
import type { ChainRead } from '../../protocols/ens/manager.js'
import type { ProvenRead, ProvenReadOptions } from '../standards/builtin-providers/eth-net.js'
import { bytes, hexOf } from '../standards/builtin-providers/eth-values.js'

/** How long one read may take, within what the call has left. */
const READ_MS = 15_000

export interface ChainReaderDeps {
  readonly provenRead: (fn: string, args: readonly unknown[], options: ProvenReadOptions) => Promise<ProvenRead>
  readonly now: () => number
  /** The site the reads are made for, whose route they follow. */
  readonly root: string
  readonly deadlineAt: number
  readonly signal: AbortSignal
}

interface CallAnswer {
  readonly data: Uint8Array | null
  readonly revert: Uint8Array | null
  readonly offchainLookup: Uint8Array | null
}

/** One `eth_call` at the newest block the light client has verified, with an offchain lookup left unfollowed so it is told of rather than made. */
export function chainReader (deps: ChainReaderDeps): ChainRead {
  return async ({ to, data, from }) => {
    const deadlineMs = Math.max(1, Math.min(READ_MS, deps.deadlineAt - deps.now()))
    const answer = await deps.provenRead('call', [{ to, data: bytes(data), ...(from === undefined ? {} : { from }) }, 'latest', { ccipRead: false }], { caller: NAMES_PRINCIPAL, onBehalfOf: deps.root, signal: deps.signal, deadlineMs })
    const reply = answer.value as CallAnswer
    const seen = { proven: answer.proven, ...(answer.block === undefined ? {} : { block: answer.block }) }
    if (reply.offchainLookup !== null) return { kind: 'lookup', ...seen }
    if (reply.data === null) return { kind: 'revert', ...seen }
    return { kind: 'data', data: hexOf(reply.data) as `0x${string}`, ...seen }
  }
}
