// The two spellings of what a held record says of its signed transaction. A record written for one of the two chains names its `network`, its `chainId` and its
// `nonce`; a record of a runner that names no chain names a `code`, a `place` in line and, for a transfer, a `move` in place of what a receipt must show. The one
// place the names of the second spelling are written: the carry of an earlier version writes through it, and tells the browser through it what a record it wrote says under
// the first spelling (`PaymentCarry.earlier`). Pure.

type Json = Record<string, unknown>

const CODES: Readonly<Record<string, string>> = { ethereum: 'ETH_0_1', bitcoin: 'BTC_0_1' }
const PLACE_KEY = /^eip155:(\d{1,15})$/

/** A number in a line of numbered places: the chain's line and the number taken in it. */
export interface NamedPlace { readonly key: string, readonly at: number }
/** What a transfer moves: the coin's asset, where to, and how much in base units. */
export interface TransferMove { readonly kind: 'transfer', readonly asset: string, readonly to: string, readonly amount: string }

/**
 * `held` under the second spelling: `network` and `chainId` become `code`, `nonce` becomes the place, and `expected` becomes `move` when one is given. Undefined for a
 * record that does not name one of the two chains whole: an Ethereum record has its chain and its number, a Bitcoin record has neither.
 */
export function renamedHeld (held: Json, move?: TransferMove): Json | undefined {
  const { network, chainId, nonce, expected, ...rest } = held
  const code = typeof network === 'string' && Object.hasOwn(CODES, network) ? CODES[network] : undefined
  const numbered = network === 'ethereum'
  if (code === undefined || (chainId !== undefined) !== numbered || (nonce !== undefined) !== numbered) return undefined
  const place: NamedPlace | undefined = numbered ? { key: `eip155:${String(chainId)}`, at: nonce as number } : undefined
  return { ...rest, code, ...(place === undefined ? {} : { place }), ...(move === undefined ? { expected } : { move }) }
}

/** The `network`, `chainId` and `nonce` a record of the second spelling says, or undefined when it does not say them whole or says them both ways. */
export function chainNamesOf (held: Json): { readonly network: string, readonly chainId?: number, readonly nonce?: number } | undefined {
  if (held['network'] !== undefined || held['chainId'] !== undefined || held['nonce'] !== undefined) return undefined
  const network = Object.keys(CODES).find((name) => CODES[name] === held['code'])
  if (network === undefined) return undefined
  const place = held['place']
  if (network !== 'ethereum') return place === undefined ? { network } : undefined
  if (typeof place !== 'object' || place === null) return undefined
  const { key, at, ...more } = place as Json
  const chain = typeof key === 'string' ? PLACE_KEY.exec(key)?.[1] : undefined
  if (chain === undefined || typeof at !== 'number' || Object.keys(more).length > 0) return undefined
  return { network, chainId: Number(chain), nonce: at }
}
