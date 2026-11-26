// The reads of a name change as the names caller makes them: each one the light client's, so the answer says whether it was checked and at which block.
import { NAMES_PRINCIPAL } from '../../broker/policy/principal.js'
import type { ChainRead } from '../../protocols/ens/manager.js'
import type { ProvenRead, ProvenReadOptions } from '../standards/builtin-providers/eth-net.js'
import { bytes, hexOf } from '../standards/builtin-providers/eth-values.js'

/** How long one read may take, within what the call has left. */
const READ_MS = 15_000

/** The time one read of the light client is given at `at`: what the call has left, never over `READ_MS`; a call that has no deadline gives it `READ_MS`. */
export function readMs (deadlineAt: number, at: number): number {
  return Math.max(1, Math.min(READ_MS, deadlineAt - at))
}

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

/**
 * The reads of one judgement, every one at the block the first of them was answered at (the newest the light client had verified), so the
 * owner, the resolver and the contenthash are all one state of the chain. A read of the same name made later is a new reader, which asks for the
 * newest block again. An offchain lookup is left unfollowed, so it is told of rather than made.
 */
export function chainReader (deps: ChainReaderDeps): ChainRead {
  let block = 'latest'
  let first: Promise<unknown> | undefined
  return async ({ to, data, from }) => {
    if (first !== undefined) await first.catch(() => undefined)
    const deadlineMs = readMs(deps.deadlineAt, deps.now())
    const asked = deps.provenRead('call', [{ to, data: bytes(data), ...(from === undefined ? {} : { from }) }, block, { ccipRead: false }], { caller: NAMES_PRINCIPAL, onBehalfOf: deps.root, signal: deps.signal, deadlineMs })
    if (block === 'latest') first ??= asked
    const answer = await asked
    if (block === 'latest' && answer.block !== undefined) block = `0x${answer.block.toString(16)}`
    const reply = answer.value as CallAnswer
    const seen = { proven: answer.proven, ...(answer.block === undefined ? {} : { block: answer.block }) }
    if (reply.offchainLookup !== null) return { kind: 'lookup', ...seen }
    if (reply.data === null) return { kind: 'revert', ...seen }
    return { kind: 'data', data: hexOf(reply.data) as `0x${string}`, ...seen }
  }
}
