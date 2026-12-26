// The words of a payment sheet's rows: a ranked route as the person reads it, in Orivon's own voice. What a facilitator wrote (the sentence it
// gives for a leg that fails) is carried apart as `providerSays`; everything else is composed here from the fields the browser checked.
import type { IsOwn } from '../../integrations/claim-order.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { providerNameShown } from '../../trust/provider-name.js'
import { readDirectAsset } from '../../payments/assets.js'
import { formatUnits } from '../../payments/units.js'
import { feesOf, totalFee } from '../../payments/rules.js'
import type { PaymentRules, Rule, RuleContext, RuleKind, RuleVerdict } from '../../payments/rules.js'
import { rulesOf } from '../../payments/rules.js'
import type { AssetRef, Custody, FeeShortfall, Leg, LegFee, Mechanism, PaymentType, Route, Stopper, Unpriced } from '../../payments/types.js'
import { sameAsset } from '../../payments/types.js'
import { ratingOf } from '../../payments/weakest-leg.js'
import type { PaymentLegView, PaymentRouteView } from '../shell/confirm-sheet/payment-body.js'
import { shortAddress } from '../wallet/wallet-popover-view.js'
import type { PlanServices } from './payment-plan.js'

export interface RouteWords {
  readonly facilitatorName: (facilitatorId: string) => string
  /** The decimals of an asset the planner knows, to write a fee in its own coin. */
  readonly decimalsOf: (asset: AssetRef) => number | undefined
  readonly rule: RuleContext
  /** The Account that pays from a coin's code, or undefined when none does. */
  readonly account: (code: string) => string | undefined
}

/** The decimals of a coin, as the planner's own list of the assets it knows has them. */
export const decimalsIn = (services: Pick<PlanServices, 'supportedAssets'>): RouteWords['decimalsOf'] => (asset) => services.supportedAssets().find((supported) => sameAsset(supported.asset, asset))?.decimals

const NETWORK_WORDS: Readonly<Record<string, string>> = { ETH_0_1: 'Ethereum', BTC_0_1: 'Bitcoin', LN_0_1: 'Lightning' }

const TYPE_WORDS: Readonly<Record<PaymentType, string>> = { ethereum: 'Ethereum payments', 'bitcoin-onchain': 'Bitcoin payments', lightning: 'Lightning payments' }

const MECHANISM_WORDS: Readonly<Record<Mechanism, string>> = {
  transfer: 'transfer',
  swap: 'swap',
  'atomic-swap': 'atomic swap',
  bridge: 'bridge',
  lightning: 'Lightning payment',
  shield: 'shield',
  unshield: 'unshield'
}

const CUSTODY_WORDS: Readonly<Record<Custody, string>> = {
  none: 'Nobody holds your funds while it runs',
  'time-locked': 'Your funds are locked by a time limit while it runs',
  network: 'A network of validators holds your funds while it runs',
  custodial: 'The provider holds your funds while it runs'
}

/** Added to what a step's provider declares of it. A send is the browser's own, so it states its facts plainly; of any other step the browser cannot check them. */
const AS_STATED = ', as the provider states'
const stated = (leg: Leg, words: string): string => leg.mechanism === 'transfer' ? words : `${words}${AS_STATED}`

const STOPPER_WORDS: Readonly<Record<Stopper, string>> = { nobody: 'nobody', you: 'you', provider: 'the provider', network: 'the network' }

/** `USDC (Ethereum)`: the coin, and the network it is on. A test network's coin carries its network (`USDC@sepolia`). */
export function assetWords (asset: AssetRef): string {
  const [symbol, named] = asset.asset.split('@')
  const network = NETWORK_WORDS[asset.code] ?? asset.code
  const where = named === undefined ? network : `${network} ${named.charAt(0).toUpperCase()}${named.slice(1)}`
  return `${symbol ?? asset.asset} (${where})`
}

/**
 * The sentence for ways to pay the person holds enough for the amount and not for the network fee of: they are not offered. A fee paid in another asset than the
 * one the way starts from (a token's gas, in Ether) names that asset. `offered` says whether the sheet lists other ways to pay.
 */
export function feeShortWords (shortfalls: readonly FeeShortfall[], offered: boolean): string | undefined {
  if (shortfalls.length === 0) return undefined
  const own = shortfalls.filter((short) => sameAsset(short.asset, short.feeAsset)).map((short) => assetWords(short.asset))
  const other = shortfalls.filter((short) => !sameAsset(short.asset, short.feeAsset))
  if (offered) {
    const parts = [...own, ...other.map((short) => `${assetWords(short.asset)}, for which the network fee, paid in ${assetWords(short.feeAsset)}, is not covered`)]
    return `Not offered, because what you hold would not also cover the network fee: ${parts.join('; ')}.`
  }
  const sentences = [
    ...(own.length === 0 ? [] : [`What you hold in ${own.join(', ')} covers the amount but not the fee.`]),
    ...other.map((short) => `What you hold in ${assetWords(short.asset)} covers the amount, but not the network fee, paid in ${assetWords(short.feeAsset)}.`)
  ]
  return `Nothing you hold can pay this and its network fee right now. ${sentences.join(' ')}`
}

/**
 * What the sheet adds to its words when what the person holds falls short: of Ether and tokens only what the paying address holds counts, which address that is, and how to bring
 * more to it. An executor pays from that address alone, so Ether at another of the person's addresses is not a holding a payment can use.
 */
export function payingAddressWords (address: string | undefined): string {
  const who = address === undefined ? 'the paying address' : `the paying address, ${shortAddress(address)},`
  return `Of Ether and tokens, only what ${who} holds counts, not what sits at your other addresses. To pay with those, send them to it: the wallet page lists your addresses and copies them.`
}

const UNPRICED_WORDS: Readonly<Record<Unpriced, string>> = {
  'fee-unreadable': 'The network fee could not be read, or is above what is paid here, so no way to pay can be offered.',
  'payee-contract': 'This payee is a contract, which cannot be paid from here through more than one step, so those ways to pay are not offered.',
  'payee-unreadable': 'Whether this payee is a contract could not be read, so ways to pay it through more than one step are not offered.',
  'invoice-lapses': 'The invoice lapses before some ways to pay it could finish, so those ways are not offered.'
}

/** The same reasons for the log that orivon://report reads, without the person's words. */
export const UNPRICED_LOG: Readonly<Record<Unpriced, string>> = {
  'fee-unreadable': 'the network fee could not be read, or is above what is paid here',
  'payee-contract': 'the payee holds code, and a route of several steps cannot be priced for it',
  'payee-unreadable': 'the code at the payee could not be read, and a route of several steps cannot be priced without it',
  'invoice-lapses': 'the invoice lapses before the way could finish'
}

/**
 * The sentence for ways to pay that the person holds enough for and that could not be priced, said when nothing else is offered: a fee that could not be read, or a payee
 * that is a contract (or cannot be read) and needs more than one step. Never "nothing you hold can pay this": the holding was not the reason.
 */
export function unpricedWords (reasons: readonly Unpriced[]): string | undefined {
  return reasons.length === 0 ? undefined : reasons.map((reason) => UNPRICED_WORDS[reason]).join(' ')
}

/** Units with their zeros dropped, kept to at least two places for a currency (`0.40`) and to what the coin has otherwise. */
function amountOf (units: bigint, decimals: number): string {
  const plain = formatUnits(units, decimals)
  const [whole = '0', fraction = ''] = plain.split('.')
  const places = Math.min(decimals, 2)
  return fraction.length >= places ? plain : `${whole}.${fraction.padEnd(places, '0')}`
}

/** What the sheet says a payment is for: `25.00 USD`. */
export const priceWords = (value: string, unit: string): string => `${value} ${unit}`

function feeWords (route: Route, words: RouteWords): string {
  const priced = totalFee(route, words.rule)
  if (priced !== undefined) return priced === 0n ? 'fee none' : `fee ${amountOf(priced, words.rule.unit.decimals)} ${words.rule.unit.symbol}`
  const owed = new Map<string, { readonly fee: LegFee, total: bigint }>()
  for (const fee of route.legs.flatMap(feesOf)) {
    if (fee.amount === 0n) continue
    const key = `${fee.asset.code}:${fee.asset.asset}`
    const entry = owed.get(key)
    if (entry === undefined) owed.set(key, { fee, total: fee.amount })
    else entry.total += fee.amount
  }
  const parts = [...owed.values()].map(({ fee, total }) => {
    const decimals = words.decimalsOf(fee.asset)
    return decimals === undefined ? undefined : `${formatUnits(total, decimals)} ${fee.asset.asset.split('@')[0] ?? fee.asset.asset}`
  })
  return parts.length === 0 || parts.includes(undefined) ? 'fee not priced' : `fee ${parts.join(' + ')}`
}

/** What a leg takes or delivers, in its own coin with its network; only the coin when its decimals are not known. */
export function coinWords (units: bigint, asset: AssetRef, words: Pick<RouteWords, 'decimalsOf'>): string {
  const decimals = words.decimalsOf(asset)
  return decimals === undefined ? assetWords(asset) : `${formatUnits(units, decimals)} ${assetWords(asset)}`
}

export function timeWords (seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return 'time unknown'
  if (seconds < 45) return 'under 1 min'
  if (seconds < 5400) return `about ${String(Math.round(seconds / 60))} min`
  if (seconds < 48 * 3600) return `about ${String(Math.round(seconds / 3600))} h`
  return `about ${String(Math.round(seconds / 86400))} days`
}

export function scoreWords (score: unknown): string {
  const rated = ratingOf(score)
  return rated === 'not-rated' ? 'not rated' : `L${String(rated)}`
}

function ruleWords (rule: Rule, names: (id: string) => string): string {
  switch (rule.kind) {
    case 'never-custodial': return 'never custodial'
    case 'max-fee': return `fee at most ${rule.limit}${rule.unit === undefined ? '' : ` ${rule.unit}`}`
    case 'prefer-lightning': return 'prefer Lightning'
    case 'only-facilitators': return `only ${rule.ids.map(names).join(', ')}`
    case 'always-shield-through': return `always shield through ${rule.protocol}`
    case 'unread': return 'a rule this version cannot read'
  }
}

/** `never custodial, fee at most 2.00`: the rules of the kinds `kinds` for a payment type, as the person set them. */
function kindsWords (rules: PaymentRules, type: PaymentType, kinds: readonly RuleKind[], names: (id: string) => string): string {
  return rulesOf(rules, type).filter((rule) => kinds.includes(rule.kind)).map((rule) => ruleWords(rule, names)).join(', ')
}

/** `never custodial, a rule this version cannot read`: the rules, of the kinds `kinds`, that a payment sheet sets aside for the one payment, each named as the person set it. */
export function waivedWords (rules: PaymentRules, routes: readonly Route[], kinds: readonly RuleKind[], names: (id: string) => string): string | undefined {
  const types = [...new Set(routes.map((route) => route.paymentType))]
  const words = [...new Set(types.flatMap((type) => rulesOf(rules, type).filter((rule) => kinds.includes(rule.kind)).map((rule) => ruleWords(rule, names))))]
  return words.length === 0 ? undefined : words.join(', ')
}

/** The line over the rows: the rules of the kinds of funds the rows spend, or none when the person set none. */
export function ruleLine (rules: PaymentRules, routes: readonly Route[], names: (id: string) => string): string | undefined {
  const types = [...new Set(routes.map((route) => route.paymentType))]
  const parts = types.flatMap((type) => {
    const set = rulesOf(rules, type)
    return set.length === 0 ? [] : [`${TYPE_WORDS[type]} ${set.map((rule) => ruleWords(rule, names)).join(', ')}`]
  })
  return parts.length === 0 ? undefined : `${parts.length === 1 ? 'Your rule' : 'Your rules'}: ${parts.join('; ')}`
}

/** `breaks your rule: never custodial`, for the rules a route breaks and the person has not set aside. */
export function brokenWords (rules: PaymentRules, route: Route, verdict: RuleVerdict, names: (id: string) => string): string | undefined {
  if (verdict.broken.length === 0) return undefined
  const words = kindsWords(rules, route.paymentType, verdict.broken, names)
  return `breaks your rule: ${words === '' ? verdict.broken.join(', ') : words}`
}

function ifItStops (leg: Leg): string {
  const blocks = leg.inputs.timelockBlocks
  if (blocks !== null && blocks > 0) return `If it stops: your funds can be taken back after ${String(blocks)} blocks`
  if (leg.custody === 'custodial' || leg.custody === 'network') return 'If it stops: your funds stay with the provider or the network until it finishes or returns them'
  if (leg.mechanism === 'transfer') return 'If it stops: the transaction stays on the network and needs nothing from you'
  return 'If it stops: nothing more is sent, and what was not moved stays in your wallet'
}

function stopperWords (leg: Leg): string {
  const who = leg.inputs.whoCanStop.filter((stopper) => stopper !== 'nobody')
  return who.length === 0 ? 'Nobody can stop it once it is sent' : `Can be stopped by ${who.map((stopper) => STOPPER_WORDS[stopper]).join(', ')}`
}

export function legView (leg: Leg, words: RouteWords): PaymentLegView {
  const blocks = leg.inputs.timelockBlocks
  return {
    what: `${MECHANISM_WORDS[leg.mechanism]} via ${words.facilitatorName(leg.facilitator)}`,
    score: scoreWords(leg.score),
    custody: stated(leg, CUSTODY_WORDS[leg.custody]),
    lock: blocks !== null && blocks > 0 ? stated(leg, `Time lock: ${String(blocks)} blocks`) : undefined,
    stoppers: stated(leg, stopperWords(leg)),
    ifItStops: ifItStops(leg),
    providerSays: leg.ifItFails === '' ? undefined : leg.ifItFails,
    amounts: `${coinWords(leg.input, leg.from, words)} in, ${coinWords(leg.output, leg.to, words)} out`
  }
}

export interface RouteDestination {
  /** An address in the form of the chain, or an invoice. */
  readonly address: string
}

/** The route's row: where it starts, each step that changes what the person holds, and where the last step pays. */
export function routeView (route: Route, verdict: RuleVerdict, at: number, sheetId: string, destination: RouteDestination, rules: PaymentRules, words: RouteWords): PaymentRouteView {
  const first = route.legs[0] as Leg
  const steps = route.legs.filter((leg) => leg.mechanism !== 'transfer' || !sameAsset(leg.from, leg.to)).map((leg) => `${leg.to.asset.split('@')[0] ?? leg.to.asset} (${words.facilitatorName(leg.facilitator)})`)
  return {
    id: sheetId,
    number: at + 1,
    account: words.account(first.from.code),
    // What leaves the wallet is the figure the person agrees to, whatever the facilitator says of its fee.
    path: [coinWords(first.input, first.from, words), ...steps].join(' -> '),
    to: shortAddress(destination.address),
    toFull: destination.address,
    score: scoreWords(route.score),
    fee: feeWords(route, words),
    time: timeWords(route.duration.expected),
    broken: brokenWords(rules, route, verdict, words.facilitatorName),
    legs: route.legs.map((leg) => legView(leg, words))
  }
}

/**
 * The name a payment service is shown by on the sheet and in the rule lines. It is text the service chose, so one that would pass for the browser's or for another service's says who gave
 * it; a row of the browser's own (`isOwn`) is shown as it is.
 */
export function facilitatorNameOf (entries: readonly IntegrationEntry[], isOwn: IsOwn, facilitatorId: string): string {
  const entry = entries.find((candidate) => candidate.id === facilitatorId)
  if (entry === undefined) return facilitatorId
  if (isOwn(entry)) return entry.name
  return providerNameShown(entry.name, entries.filter((other) => other.type === 'payment' && other.origin !== entry.origin).map((other) => other.name))
}

/** The words over a signature of a payment that has several: `Step 1 of 2: sign the swap`. */
export function stepWords (legs: readonly (Pick<Leg, 'mechanism'> & Partial<Pick<Leg, 'to'>>)[], at: number): string | undefined {
  const leg = legs[at]
  if (legs.length < 2 || leg === undefined) return undefined
  const what = leg.mechanism === 'transfer' ? 'payment' : MECHANISM_WORDS[leg.mechanism]
  return `Step ${String(at + 1)} of ${String(legs.length)}: sign the ${what}${unchecked(legs[at - 1]) ? ` (arrival of step ${String(at)} not checked)` : ''}`
}

/** A payout in a chain's own coin is taken on a transaction being in a block: nothing reads that it reached the person's address, so the next signature says so. */
function unchecked (before: Pick<Leg, 'mechanism'> & Partial<Pick<Leg, 'to'>> | undefined): boolean {
  if (before?.to === undefined || before.mechanism === 'transfer') return false
  const kind = readDirectAsset(before.to)?.kind
  return kind !== undefined && kind !== 'token'
}
