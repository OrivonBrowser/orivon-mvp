// The states a leg of a payment in progress passes through, and the only moves between them. The runner calls `step` for every change
// and keeps nothing it returns an error for, so a state that must not be reachable is unreachable here, not by a check somewhere else.

export const RUN_STATES = ['quoted', 'awaiting-signature', 'broadcast', 'confirming', 'done', 'failed', 'refund-pending', 'refunded'] as const
export type RunState = (typeof RUN_STATES)[number]

/**
 * What happens to a leg.
 * `ask`: its turn came and its checks passed. `signed`: the signed bytes are on disk. `seen`: the network shows the transaction.
 * `finished`: the executor says the leg did what it was for. `broke`: a check, the network or a failed send ended it.
 * `rejected`: the person said no to a signature. `cancelled`: the sheet closed with no answer (its tab left, no window was there).
 * `refund-due`: a step of the person's is due (coins locked by the leg move on only by a signature of theirs). `refunded`: the coins came back, by the person's step or sent back by the facilitator.
 */
export const RUN_EVENTS = ['ask', 'signed', 'seen', 'finished', 'broke', 'rejected', 'cancelled', 'refund-due', 'refunded'] as const
export type RunEvent = (typeof RUN_EVENTS)[number]

/**
 * There is no state between `awaiting-signature` and `broadcast`: the signed bytes are on disk before the first send, so a leg that holds
 * them is `broadcast` and is only ever sent again, and a leg without them is asked again. `refund-pending` leads to `refunded`, and to `done`
 * when the payee was paid after all or the person's step paid them, and to nowhere else, so a resumed step can never lock funds a second time. A
 * step's signature answered `rejected` or `cancelled` leaves the leg `refund-pending`, and so does a forward signature answered `cancelled`;
 * only `rejected` on a forward leg ends it.
 */
const NEXT: Readonly<Record<RunState, Readonly<Partial<Record<RunEvent, RunState>>>>> = {
  quoted: { ask: 'awaiting-signature', broke: 'failed' },
  'awaiting-signature': { signed: 'broadcast', rejected: 'failed', broke: 'failed', cancelled: 'awaiting-signature' },
  broadcast: { seen: 'confirming', finished: 'done', broke: 'failed', 'refund-due': 'refund-pending', refunded: 'refunded' },
  confirming: { finished: 'done', broke: 'failed', 'refund-due': 'refund-pending', refunded: 'refunded' },
  done: {},
  failed: {},
  'refund-pending': { refunded: 'refunded', finished: 'done', rejected: 'refund-pending', cancelled: 'refund-pending' },
  refunded: {}
}

export const isAbsorbingState = (state: RunState): boolean => Object.keys(NEXT[state]).length === 0

/** A leg in one of these ended; the others still have something to do. `refund-pending` is not one: funds are still locked. */
export const isFinishedState = (state: RunState): boolean => state === 'done' || state === 'failed' || state === 'refunded'

export class IllegalMove extends Error {
  override readonly name = 'IllegalMove'
  constructor (readonly from: RunState, readonly event: RunEvent) { super(`a leg in ${from} cannot take ${event}`) }
}

export function step (state: RunState, event: RunEvent): RunState {
  const next = NEXT[state][event]
  if (next === undefined) throw new IllegalMove(state, event)
  return next
}

export const canStep = (state: RunState, event: RunEvent): boolean => NEXT[state][event] !== undefined

/**
 * The only way out of `failed`: a leg that failed because its lockup was not on the chain, and whose swap is kept and watched, goes on to its refund when a block
 * shows the coins, or ends paid when the chain shows the service claimed them; a Bitcoin send given up as one that may still arrive goes on confirming when a node shows it.
 * No other `failed` leg takes these moves, and `step` still refuses every one from `failed`.
 */
const FROM_WATCHED: Readonly<Partial<Record<RunEvent, RunState>>> = { 'refund-due': 'refund-pending', finished: 'done', seen: 'confirming' }

export function stepWatched (event: RunEvent): RunState {
  const next = FROM_WATCHED[event]
  if (next === undefined) throw new IllegalMove('failed', event)
  return next
}

/** The event a watched leg takes for the phase its executor read the chain into; anything else leaves it as it is. */
export function eventForWatchedPhase (phase: string): RunEvent | undefined {
  return phase === 'refund-pending' ? 'refund-due' : phase === 'done' ? 'finished' : phase === 'confirming' ? 'seen' : undefined
}

/** The events an executor's phase stands for, from the state the leg is in. `signed` is not a state: it is `broadcast` with the bytes held. */
export function eventForPhase (state: RunState, phase: string): RunEvent | undefined {
  if (isFinishedState(state)) return undefined
  switch (phase) {
    case 'signed': return state === 'awaiting-signature' ? 'signed' : undefined
    case 'broadcast': return state === 'awaiting-signature' ? 'signed' : undefined
    case 'confirming': return state === 'broadcast' ? 'seen' : undefined
    case 'done': return state === 'broadcast' || state === 'confirming' || state === 'refund-pending' ? 'finished' : undefined
    case 'failed': return state === 'refund-pending' ? undefined : 'broke'
    case 'refund-pending': return state === 'broadcast' || state === 'confirming' ? 'refund-due' : undefined
    case 'refunded': return state === 'broadcast' || state === 'confirming' || state === 'refund-pending' ? 'refunded' : undefined
    default: return undefined
  }
}
