// Coin selection: branch and bound for a selection that needs no change, then largest-first accumulation. Whole
// satoshis throughout; a fee is rounded up, so a selection never pays less than the rate it was asked for.

export interface Candidate {
  readonly sats: number
  /** Virtual bytes the input adds to the transaction when it is spent. */
  readonly inputVBytes: number
}

export interface SelectParams {
  readonly candidates: readonly Candidate[]
  /** What the recipients receive, in total. */
  readonly targetSats: number
  /** Satoshis per virtual byte. */
  readonly feeRate: number
  /** Virtual bytes of the transaction without inputs or change: its overhead and the recipient outputs. */
  readonly baseVBytes: number
  readonly changeVBytes: number
  /** Change below this is not made; it goes to the fee. */
  readonly dustSats: number
  /** Most inputs a selection may use. */
  readonly maxInputs: number
}

export type Selection =
  | { readonly ok: true, readonly picked: readonly number[], readonly feeSats: number, readonly changeSats: number }
  | { readonly ok: false, readonly reason: 'insufficient' | 'too-many-inputs' }

/** Most branches the exact search visits before it gives up and accumulates. */
export const MAX_SEARCH_TRIES = 100_000

/** The fee for `vbytes` at `rate`, rounded up. */
export function feeFor (vbytes: number, rate: number): number {
  return Math.ceil(vbytes * rate - 1e-9)
}

interface Usable {
  readonly index: number
  readonly sats: number
  /** What the input is worth once the fee to spend it is paid. */
  readonly effective: number
}

function usable (params: Pick<SelectParams, 'candidates' | 'feeRate'>): Usable[] {
  return params.candidates
    .map((candidate, index) => ({ index, sats: candidate.sats, effective: candidate.sats - feeFor(candidate.inputVBytes, params.feeRate) }))
    .filter((entry) => entry.effective > 0)
    .sort((a, b) => b.effective - a.effective || a.index - b.index)
}

/** The subset whose effective value lands in [target, target + window] with the least excess, or null. */
function exactSearch (pool: readonly Usable[], target: number, window: number, maxInputs: number): readonly Usable[] | null {
  const remaining = new Array<number>(pool.length + 1).fill(0)
  for (let at = pool.length - 1; at >= 0; at -= 1) remaining[at] = (remaining[at + 1] ?? 0) + (pool[at]?.effective ?? 0)
  const found: { picked: Usable[] | null, excess: number } = { picked: null, excess: Number.POSITIVE_INFINITY }
  const chosen: Usable[] = []
  let tries = 0

  const visit = (at: number, sum: number, previousOmitted: boolean): void => {
    if (tries >= MAX_SEARCH_TRIES) return
    tries += 1
    if (sum >= target) {
      const excess = sum - target
      const fewer = found.picked !== null && chosen.length < found.picked.length
      if (excess <= window && (excess < found.excess || (excess === found.excess && fewer))) {
        found.picked = [...chosen]
        found.excess = excess
      }
      return
    }
    if (at >= pool.length || chosen.length >= maxInputs || sum + (remaining[at] ?? 0) < target) return
    const entry = pool[at] as Usable
    // Taking this coin after leaving out an equal one reaches the same sums as taking the earlier one.
    if (!(previousOmitted && at > 0 && pool[at - 1]?.effective === entry.effective)) {
      chosen.push(entry)
      visit(at + 1, sum + entry.effective, false)
      chosen.pop()
    }
    visit(at + 1, sum, true)
  }
  visit(0, 0, false)
  return found.picked
}

/**
 * The most satoshis the recipients can receive from `params.candidates`, or 0: what the inputs `selectCoins` may take are worth once each has paid for its own spend, less the fee of the rest. A
 * target of this selects, and one a satoshi over does not, since the search never looks past the largest `maxInputs` and accumulation takes them all. The change plays no part: with none left there is none.
 */
export function mostSelectable (params: Pick<SelectParams, 'candidates' | 'feeRate' | 'baseVBytes' | 'maxInputs'>): number {
  const worth = usable(params).slice(0, params.maxInputs).reduce((sum, entry) => sum + entry.effective, 0)
  return Math.max(0, worth - feeFor(params.baseVBytes, params.feeRate))
}

export function selectCoins (params: SelectParams): Selection {
  const pool = usable(params)
  const needed = params.targetSats + feeFor(params.baseVBytes, params.feeRate)
  const changeCost = feeFor(params.changeVBytes, params.feeRate)
  const total = pool.reduce((sum, entry) => sum + entry.effective, 0)
  if (total < needed) return { ok: false, reason: 'insufficient' }

  const exact = exactSearch(pool, needed, changeCost + params.dustSats, params.maxInputs)
  if (exact !== null) return finish(exact, params, 0)

  const picked: Usable[] = []
  let sum = 0
  for (const entry of pool) {
    if (picked.length >= params.maxInputs) return { ok: false, reason: 'too-many-inputs' }
    picked.push(entry)
    sum += entry.effective
    if (sum >= needed + changeCost + params.dustSats) return finish(picked, params, sum - needed - changeCost)
    if (sum >= needed) return finish(picked, params, 0)
  }
  return { ok: false, reason: 'insufficient' }
}

function finish (picked: readonly Usable[], params: SelectParams, changeSats: number): Selection {
  const gross = picked.reduce((sum, entry) => sum + entry.sats, 0)
  const feeSats = gross - params.targetSats - changeSats
  return { ok: true, picked: picked.map((entry) => entry.index).sort((a, b) => a - b), feeSats, changeSats }
}
