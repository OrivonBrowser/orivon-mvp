import type { DropReason, QuoteLimits } from './check-quote.js'
import { checkQuotedLeg, DROP_REASONS } from './check-quote.js'
import type { FacilitatorQuoter } from './facilitator.js'
import { FeeUnreadable } from './facilitator.js'
import type { AssetRef, FeeShortfall, Holding, Leg, LegRequest, PaymentAsk, Reach, Route, SupportedAsset, Unpriced } from './types.js'
import { assetKey, paymentTypeOf, sameAsset } from './types.js'
import { fundingOf, reachesOf } from './network-fee.js'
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
   * Whether the address that is paid in `asset` holds code (a contract) rather than being a plain account: true or false, or null when that cannot be read. Asked, once the
   * holdings are read, only about the payee of a route that ends in a plain transfer of Ether, which costs more gas to a contract. Nothing but that one address is read, and
   * never the payer or the amount. Left out, it cannot be read.
   */
  readonly payeeHasCode?: (asset: AssetRef, signal?: AbortSignal) => Promise<boolean | null>
  /**
   * The most the network may charge a transfer of `asset` to the address that is paid in it, as the Crypto of the coin answers for that very address, or undefined when it answers none. Asked only of
   * a route of one leg whose payee holds code or could not be read. Left out, or with no answer, that route is not offered, and `unpriced` says that its network fee could not be read.
   */
  readonly payeeCost?: (asset: AssetRef, signal?: AbortSignal) => Promise<bigint | undefined>
  /**
   * The most units one payment can carry, as the Crypto of its coin answers, or undefined when it answers none. Asked once every quote has returned, each question once and side by side, of the
   * routes the holding can start. Left out, or with no answer, a route that needs one is not offered, and `unpriced` says that its network fee could not be read.
   */
  readonly most?: (asked: Reach, signal?: AbortSignal) => Promise<bigint | undefined>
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
  /** Why ways to pay that the holding covers were left out although nothing it holds is short, each reason once. */
  readonly unpriced: readonly Unpriced[]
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
export function untilAborted<T>(pending: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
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
  /** The requests whose quoter could not read the going fee. */
  const unreadable: LegRequest[] = []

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
        } catch (error) {
          if (error instanceof FeeUnreadable) unreadable.push(request)
          dropped[error instanceof FeeUnreadable ? 'fee-unreadable' : 'quoter-failed']++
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
  const most = await answersOf(reachesOf(nodes.map((node) => node.legs), input.holdings), input)
  let unread = false
  // A route is first tried at what its quotes state, which is the least its legs can cost: what is short there is short whatever the payee turns out to be.
  for (const node of nodes) {
    const head = node.legs[0]
    if (head === undefined) continue
    const paymentType = paymentTypeOf(head.from)
    if (paymentType === undefined) continue
    const funding = fundingOf(node.legs, input.holdings, most)
    if (funding.kind === 'unread') unread = true
    if (funding.kind === 'fee') holdBack(head, funding)
    if (funding.kind !== 'funded') continue
    const route = buildRoute(node.legs, paymentType)
    byId.set(route.id, route)
  }
  const ordered = [...byId.values()].sort(input.order ?? defaultOrder)
  const unpriced = new Set<Unpriced>()
  if (unread || unreadable.some((request) => couldBeFunded(request, input.holdings))) unpriced.add('fee-unreadable')
  const reserve = await payeeReserve(ordered, input)
  const kept: Route[] = []
  for (const route of ordered) {
    const reserved = reserve(route.legs)
    if ('refused' in reserved) {
      unpriced.add(reserved.refused)
      continue
    }
    const funding = fundingOf(reserved.legs, input.holdings, most)
    if (funding.kind === 'fee') holdBack(reserved.legs[0] as Leg, funding)
    if (funding.kind === 'funded') kept.push({ ...route, legs: reserved.legs })
  }
  const routes = kept.slice(0, MAX_ROUTES)
  const offeredFrom = new Set(routes.map((route) => assetKey((route.legs[0] as Leg).from)))
  const feeShort = [...heldBack.values()].filter((short) => !offeredFrom.has(assetKey(short.asset)))
  return { routes, calls, capped, refused, feeShort, unpriced: [...unpriced], dropped }
}

/** The answers to `asked`, by its keys. A question nobody answered has none. */
async function answersOf (asked: ReturnType<typeof reachesOf>, input: ComposeInput): Promise<ReadonlyMap<string, bigint>> {
  const answers = new Map<string, bigint>()
  const { most } = input
  if (most === undefined) return answers
  await Promise.all([...asked].map(async ([key, reach]) => {
    const answer = await untilAborted(most(reach, input.signal), input.signal).catch((): undefined => undefined)
    if (answer !== undefined) answers.set(key, answer)
  }))
  return answers
}

/**
 * Whether the person holds enough of what a request starts from for its fee, which could not be read, to be the reason no way is offered: some of it, and, for a request that
 * moves an asset to itself, which is priced at the amount, at least the amount. A way whose fee was not read has no quote to measure the holding by, so any other is judged by
 * whether the person holds the asset at all; one the person holds none of is no way they could pay with, whatever its fee.
 */
function couldBeFunded (request: LegRequest, holdings: readonly Holding[]): boolean {
  const held = holdings.find((holding) => sameAsset(holding.asset, request.from))
  if (held === undefined || held.balance <= 0n) return false
  return !sameAsset(request.from, request.to) || held.balance >= request.amount
}

type Reserved = { readonly legs: readonly Leg[] } | { readonly refused: Extract<Unpriced, 'payee-contract' | 'payee-unreadable' | 'fee-unreadable'> }

/**
 * What each route's legs reserve once its payee is known. A leg whose cost depends on who is paid (a plain transfer of Ether) reserves what its quote said for a plain
 * account, and for any other payee what the Crypto answers for that payee. Only the last leg of a route pays the payee. A route of several legs is not offered to a payee that is a
 * contract, or that cannot be read: the leg would be estimated after the earlier legs had moved the person's funds, and a payee that reverts or asks for more gas than
 * the cap could not be paid then. A route of one leg that cannot be read is priced for its payee all the same, since nothing has moved when it is estimated and refused.
 */
async function payeeReserve (routes: readonly Route[], input: ComposeInput): Promise<(legs: readonly Leg[]) => Reserved> {
  const wanted = new Map<string, AssetRef>()
  for (const route of routes) {
    const last = route.legs[route.legs.length - 1]
    if (last?.network?.kind === 'gas' && last.network.byPayee === true) wanted.set(assetKey(last.to), last.to)
  }
  const codes = new Map<string, boolean | null>()
  await Promise.all([...wanted].map(async ([key, asset]) => {
    try {
      const read = input.payeeHasCode === undefined ? null : await untilAborted(input.payeeHasCode(asset, input.signal), input.signal)
      codes.set(key, typeof read === 'boolean' ? read : null)
    } catch {
      codes.set(key, null)
    }
  }))
  const costs = new Map<string, bigint>()
  const single = routes.flatMap((route) => route.legs.length === 1 ? [assetKey((route.legs[0] as Leg).to)] : [])
  await Promise.all([...wanted].filter(([key]) => codes.get(key) !== false && single.includes(key)).map(async ([key, asset]) => {
    const cost = input.payeeCost === undefined ? undefined : await untilAborted(input.payeeCost(asset, input.signal), input.signal).catch((): undefined => undefined)
    if (cost !== undefined) costs.set(key, cost)
  }))
  return (legs) => {
    const last = legs[legs.length - 1] as Leg
    const plain = legs.map((leg): Leg => {
      if (leg.network?.kind !== 'gas' || leg.network.byPayee === undefined) return leg
      const { byPayee: _asked, ...rest } = leg.network
      return { ...leg, network: rest }
    })
    const cost = last.network
    if (cost?.kind !== 'gas' || cost.byPayee === undefined) return { legs: plain }
    const code = codes.get(assetKey(last.to)) ?? null
    if (code === false) return { legs: plain }
    if (legs.length > 1) return { refused: code === true ? 'payee-contract' : 'payee-unreadable' }
    const amount = costs.get(assetKey(last.to))
    return amount === undefined ? { refused: 'fee-unreadable' } : { legs: [{ ...last, network: { kind: 'gas', asset: cost.asset, amount } }] }
  }
}

/** Routes whose earliest leg has not expired. */
export function liveRoutes(routes: readonly Route[], now: number): readonly Route[] {
  return routes.filter((route) => route.expiresAt > now)
}
