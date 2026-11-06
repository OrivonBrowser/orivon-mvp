import type { DropReason, QuoteLimits } from './check-quote.js'
import { checkQuotedLeg, DROP_REASONS } from './check-quote.js'
import type { FacilitatorQuoter } from './facilitator.js'
import type { AssetRef, FeeShortfall, Holding, Leg, LegRequest, PaymentAsk, Route, SupportedAsset } from './types.js'
import { assetKey, paymentTypeOf, sameAsset } from './types.js'
import { fundingOf } from './network-fee.js'
import { parseUnits } from './units.js'
import { weakestLeg } from './weakest-leg.js'

export const MAX_LEGS = 3
export const MAX_ROUTES = 20
export const MAX_ACCEPTS = 8

export interface ComposeLimits extends QuoteLimits {
  /** Quote calls for one ask, across every depth, quoter and accept: the bound on the work before any network call. */
  readonly maxQuoteCalls: number
  /** Legs kept from one answer, cheapest input first. */
  readonly legsPerAnswer: number
  /** Legs read from one answer at all, so a quoter cannot make the checks the work. */
  readonly rawLegsPerAnswer: number
}

export const DEFAULT_LIMITS: ComposeLimits = { maxQuoteCalls: 48, legsPerAnswer: 2, rawLegsPerAnswer: 16, maxQuoteLifetimeMs: 5 * 60_000 }

export interface ComposeInput {
  readonly ask: PaymentAsk
  /** Read only after every quote has returned. */
  readonly holdings: readonly Holding[]
  readonly quoters: readonly FacilitatorQuoter[]
  /** The assets that may start a route; with the accepts, all there is to ask about. */
  readonly supported: readonly SupportedAsset[]
  readonly now: number
  readonly signal?: AbortSignal
  readonly limits?: Partial<ComposeLimits>
  /** Which routes survive the cap of twenty; the ranking comparator in practice. */
  readonly order?: (a: Route, b: Route) => number
  /**
   * Asked, once the holdings are read, about each route the holding covers on what its quotes state, in the order of the routes: the same legs with the network fee they cost
   * now that the payee is known, or null when that cannot be known and the route is not offered. Only the `network` of a leg it returns is taken, and the holding must cover that.
   */
  readonly priced?: (legs: readonly Leg[], signal?: AbortSignal) => Promise<readonly Leg[] | null>
}

export type AcceptRefusal = 'unsupported-asset' | 'malformed' | 'too-precise' | 'zero' | 'too-large' | 'too-many' | 'duplicate'

export interface ComposeResult {
  readonly routes: readonly Route[]
  /** Quote calls made. */
  readonly calls: number
  /** The call cap stopped some requests from being asked. */
  readonly capped: boolean
  readonly refused: readonly { readonly asset: AssetRef; readonly reason: AcceptRefusal }[]
  /** The assets a route would leave from that the person holds enough of for its input and not for the network fee of its legs, each with the asset that fee is paid in: routes held back for the fee, of assets no other route is offered from. */
  readonly feeShort: readonly FeeShortfall[]
  readonly dropped: Readonly<Record<DropReason, number>>
}

interface Node {
  /** The legs from this node to the payee. */
  readonly legs: readonly Leg[]
  /** What the first leg must be given, and the asset it is in. */
  readonly asset: AssetRef
  readonly amount: bigint
}

const defaultOrder = (a: Route, b: Route): number => a.legs.length - b.legs.length || a.duration.expected - b.duration.expected || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)

/** A quoter that never answers cannot hold the ask past the caller's abort. */
function untilAborted<T>(pending: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  if (signal === undefined) return pending
  return new Promise<T>((resolve, reject) => {
    const stop = (): void => reject(new Error('aborted'))
    const settled = pending.then(resolve, reject)
    if (signal.aborted) return stop()
    signal.addEventListener('abort', stop, { once: true })
    // orivon:floating-ok -- `settled` ends in `resolve, reject`, so it never rejects, and the finally callback cannot throw
    void settled.finally(() => signal.removeEventListener('abort', stop))
  })
}

/** The first `room` requests taking one from each node in turn, so the cap never starves the nodes late in the list. */
function interleave<T extends { readonly node: Node }>(pending: readonly T[], room: number): T[] {
  if (pending.length <= room) return [...pending]
  const lanes = new Map<Node, T[]>()
  for (const item of pending) lanes.set(item.node, [...(lanes.get(item.node) ?? []), item])
  const out: T[] = []
  for (let round = 0; out.length < room; round++) {
    let any = false
    for (const lane of lanes.values()) {
      const item = lane[round]
      if (item === undefined) continue
      any = true
      if (out.length < room) out.push(item)
    }
    if (!any) break
  }
  return out
}

function routeIdOf(legs: readonly Leg[]): string {
  return legs.map((leg) => [leg.facilitator, leg.mechanism, assetKey(leg.from), assetKey(leg.to), leg.input.toString()].join('|')).join('>')
}

/** The leg with the network fee of `from`, the leg of the same place in the answer of `priced`. */
function networkFrom(leg: Leg, from: Leg | undefined): Leg {
  const { network, ...rest } = leg
  const next = from === undefined ? network : from.network
  return next === undefined ? rest : { ...rest, network: next }
}

function buildRoute(legs: readonly Leg[], paymentType: Route['paymentType']): Route {
  return {
    id: routeIdOf(legs),
    paymentType,
    legs,
    score: weakestLeg(legs),
    expiresAt: Math.min(...legs.map((leg) => leg.expiresAt)),
    duration: {
      expected: legs.reduce((sum, leg) => sum + leg.duration.expected, 0),
      worst: legs.reduce((sum, leg) => sum + leg.duration.worst, 0),
    },
  }
}

function readAccepts(ask: PaymentAsk, supported: readonly SupportedAsset[]): { roots: Node[]; refused: ComposeResult['refused'] } {
  const roots: Node[] = []
  const refused: { asset: AssetRef; reason: AcceptRefusal }[] = []
  const seen = new Set<string>()
  for (const [index, accept] of ask.accepts.entries()) {
    if (index >= MAX_ACCEPTS) {
      refused.push({ asset: accept.asset, reason: 'too-many' })
      continue
    }
    const key = assetKey(accept.asset)
    if (seen.has(key)) {
      refused.push({ asset: accept.asset, reason: 'duplicate' })
      continue
    }
    seen.add(key)
    const known = supported.find((entry) => sameAsset(entry.asset, accept.asset))
    if (known === undefined) {
      refused.push({ asset: accept.asset, reason: 'unsupported-asset' })
      continue
    }
    const parsed = parseUnits(accept.amount, known.decimals)
    if (parsed.ok) roots.push({ legs: [], asset: accept.asset, amount: parsed.units })
    else refused.push({ asset: accept.asset, reason: parsed.reason })
  }
  return { roots, refused }
}

/**
 * Composes routes for an ask. Quotes are requested backwards from the payee, so each leg is asked
 * to deliver what the leg after it needs, and the payee gets at least the asked amount after every
 * fee and rate. The requests come from the accepts and `supported` only: what the person holds is
 * read after every quote has returned, so no quoter learns it from the pairs it is asked about.
 */
export async function composeRoutes(input: ComposeInput): Promise<ComposeResult> {
  const limits: ComposeLimits = { ...DEFAULT_LIMITS, ...input.limits }
  const dropped = Object.fromEntries(DROP_REASONS.map((reason) => [reason, 0])) as Record<DropReason, number>
  const { roots, refused } = readAccepts(input.ask, input.supported)
  const askable = input.quoters.filter((quoter) => quoter.mechanisms.length > 0)
  const sources = input.supported.filter((entry, index, all) => all.findIndex((other) => sameAsset(other.asset, entry.asset)) === index)
  const nodes: Node[] = []
  let frontier: readonly Node[] = roots
  let calls = 0
  let capped = false

  for (let depth = 1; depth <= MAX_LEGS && frontier.length > 0 && askable.length > 0; depth++) {
    const pending: { node: Node; request: LegRequest; quoter: FacilitatorQuoter }[] = []
    for (const node of frontier) {
      const used = new Set(node.legs.flatMap((leg) => [assetKey(leg.from), assetKey(leg.to)]))
      for (const { asset } of sources) {
        if (depth > 1 && (sameAsset(asset, node.asset) || used.has(assetKey(asset)))) continue
        for (const quoter of askable) {
          if (quoter.serves?.(asset, node.asset) === false) continue
          pending.push({ node, request: { from: asset, to: node.asset, amount: node.amount }, quoter })
        }
      }
    }
    const room = Math.max(0, limits.maxQuoteCalls - calls)
    if (pending.length > room) capped = true
    const batch = interleave(pending, room)
    calls += batch.length
    const answers = await Promise.all(
      batch.map(async ({ node, request, quoter }) => {
        const legs: Leg[] = []
        let raw: unknown
        try {
          if (input.signal?.aborted === true) throw new Error('aborted')
          raw = await untilAborted(quoter.quote(request, input.signal), input.signal)
        } catch {
          dropped['quoter-failed']++
          return { node, legs }
        }
        if (!Array.isArray(raw)) {
          dropped.malformed++
          return { node, legs }
        }
        for (const entry of raw.slice(0, limits.rawLegsPerAnswer)) {
          const checked = checkQuotedLeg(entry, request, quoter, input.now, limits)
          if ('leg' in checked) legs.push(checked.leg)
          else dropped[checked.drop]++
        }
        legs.sort((a, b) => (a.input < b.input ? -1 : a.input > b.input ? 1 : 0))
        return { node, legs: legs.slice(0, limits.legsPerAnswer) }
      }),
    )
    const next: Node[] = []
    for (const { node, legs } of answers) {
      for (const leg of legs) next.push({ legs: [leg, ...node.legs], asset: leg.from, amount: leg.input })
    }
    nodes.push(...next)
    frontier = capped ? [] : next
  }

  const byId = new Map<string, Route>()
  const heldBack = new Map<string, FeeShortfall>()
  const holdBack = (head: Leg, funding: Extract<ReturnType<typeof fundingOf>, { readonly kind: 'fee' }>): void => {
    heldBack.set(`${assetKey(head.from)}>${assetKey(funding.feeAsset)}`, { asset: head.from, feeAsset: funding.feeAsset })
  }
  for (const node of nodes) {
    const head = node.legs[0]
    if (head === undefined) continue
    const paymentType = paymentTypeOf(head.from)
    if (paymentType === undefined) continue
    const funding = fundingOf(node.legs, input.holdings)
    if (funding.kind === 'fee') holdBack(head, funding)
    if (funding.kind !== 'funded') continue
    const route = buildRoute(node.legs, paymentType)
    byId.set(route.id, route)
  }
  const ordered = [...byId.values()].sort(input.order ?? defaultOrder)
  const kept: Route[] = []
  let rest = ordered
  const priced = input.priced
  if (priced === undefined) {
    kept.push(...ordered)
  } else {
    // The routes are priced in the order they would be shown, a screenful at a time, until enough are kept: the work is bounded by the quotes asked for, and a route nobody could be shown is never priced.
    for (; rest.length > 0 && kept.length < MAX_ROUTES; rest = rest.slice(MAX_ROUTES)) {
      const batch = rest.slice(0, MAX_ROUTES)
      const answers = await Promise.all(batch.map(async (route): Promise<readonly Leg[] | null> => {
        try {
          return await untilAborted(priced(route.legs, input.signal), input.signal)
        } catch {
          return null
        }
      }))
      for (const [at, route] of batch.entries()) {
        const answer = answers[at]
        if (answer === null || answer === undefined || answer.length !== route.legs.length) continue
        const legs = route.legs.map((leg, place) => networkFrom(leg, answer[place]))
        const funding = fundingOf(legs, input.holdings)
        if (funding.kind === 'fee') holdBack(legs[0] as Leg, funding)
        if (funding.kind === 'funded') kept.push({ ...route, legs })
      }
    }
  }
  const routes = kept.slice(0, MAX_ROUTES)
  const offeredFrom = new Set([...kept, ...rest].map((route) => assetKey((route.legs[0] as Leg).from)))
  const feeShort = [...heldBack.values()].filter((short) => !offeredFrom.has(assetKey(short.asset)))
  return { routes, calls, capped, refused, feeShort, dropped }
}

/** Routes whose earliest leg has not expired. */
export function liveRoutes(routes: readonly Route[], now: number): readonly Route[] {
  return routes.filter((route) => route.expiresAt > now)
}
