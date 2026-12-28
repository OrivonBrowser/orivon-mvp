// The conditions a site puts on a step of a series, judged before the step is sent. Each is an `eth_call` and the bytes it must answer, read through the wallet's own
// node (never a node the site names) from the signer, at one block that includes the step before, with CCIP-Read off: a gateway is a server the called contract picks, and
// a check must not leave the person's node. A check holds only for `data` that equals the bytes named; a revert, an offchain lookup and an answer that says nothing do not.
// A node that cannot be read is asked again at each poll for a window, and then the step is unreadable, never taken as held.
// Durable: it imports no Electron.

/** One condition of a step: the call and the exact bytes it must answer. */
export interface SeriesCheck {
  readonly to: string
  readonly data: Uint8Array
  readonly result: Uint8Array
}

/** One read of the wallet's own node: a function of `ETH_NET_0_1_READONLY` and its arguments. */
export type SeriesRead = (fn: string, args: readonly unknown[], signal: AbortSignal) => Promise<unknown>

export interface CheckPorts {
  readonly now: () => number
  /** Resolves after `ms`, or early when `signal` fires; it never rejects. */
  readonly sleep: (ms: number, signal: AbortSignal) => Promise<void>
}

/** How long a node that cannot be read is asked again before a step stops as unreadable. */
export const CHECK_READ_MS = 60_000

export type CheckVerdict =
  | { readonly held: true, readonly block?: number }
  | { readonly held: false, readonly why: 'check-failed' | 'check-unreadable', readonly check: number }

export interface ChecksRequest {
  /** The address the transactions are sent from, as the node spells it: the calls are made from it. */
  readonly signer: string
  readonly checks: readonly SeriesCheck[]
  /** The block the step before was mined in; the checks are read at one at or after it. */
  readonly previousBlock: number | undefined
  /** How long each read, the head and every check, is asked again when the node cannot be read. */
  readonly readMs: number
  readonly pollMs: number
}

/**
 * Asks `attempt` until it answers a value or `until` passes: an attempt that throws, or answers `undefined`, is tried again at the next poll, and the last one is made at `until`.
 * Rejects when `signal` aborts.
 */
export async function readUntil<T> (ports: CheckPorts, signal: AbortSignal, until: number, pollMs: number, attempt: () => Promise<T | undefined>): Promise<T | undefined> {
  for (;;) {
    signal.throwIfAborted()
    try {
      const value = await attempt()
      if (value !== undefined) return value
    } catch (error) {
      if (signal.aborted) throw error
    }
    if (ports.now() >= until) return undefined
    await ports.sleep(pollMs, signal)
  }
}

const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0

const bytesOf = (value: unknown): Uint8Array | undefined => value instanceof Uint8Array ? value : undefined

const sameBytes = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((byte, at) => byte === b[at])

/** What `call` answered: the bytes it returned, or that it reverted or wants an offchain lookup; undefined when it says none of them. */
function answerOf (answer: unknown): { readonly kind: 'data', readonly data: Uint8Array } | { readonly kind: 'other' } | undefined {
  if (typeof answer !== 'object' || answer === null) return undefined
  const { data, revert, offchainLookup } = answer as { data?: unknown, revert?: unknown, offchainLookup?: unknown }
  const returned = bytesOf(data)
  if (returned !== undefined) return { kind: 'data', data: returned }
  return bytesOf(revert) !== undefined || bytesOf(offchainLookup) !== undefined ? { kind: 'other' } : undefined
}

/** Whether every condition of a step holds, all read at one block that includes the step before. A step with no condition reads nothing. */
export async function checksHold (read: SeriesRead, ports: CheckPorts, request: ChecksRequest, signal: AbortSignal): Promise<CheckVerdict> {
  const { signer, checks, previousBlock, readMs, pollMs } = request
  if (checks.length === 0) return { held: true }
  // A node or a light client that is behind the step before would read a state without it, and stop a series that is fine: the block is waited for.
  const block = await readUntil(ports, signal, ports.now() + readMs, pollMs, async () => {
    const head = await read('blockNumber', [], signal)
    return isCount(head) && (previousBlock === undefined || head >= previousBlock) ? head : undefined
  })
  if (block === undefined) return { held: false, why: 'check-unreadable', check: 0 }
  for (const [check, condition] of checks.entries()) {
    const answer = await readUntil(ports, signal, ports.now() + readMs, pollMs, async () =>
      answerOf(await read('call', [{ from: signer, to: condition.to, data: condition.data }, `0x${block.toString(16)}`, { ccipRead: false }], signal)))
    if (answer === undefined) return { held: false, why: 'check-unreadable', check }
    if (answer.kind !== 'data' || !sameBytes(answer.data, condition.result)) return { held: false, why: 'check-failed', check }
  }
  return { held: true, block }
}
