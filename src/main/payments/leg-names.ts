// The two spellings a stored leg says its coin, its place in line and what it moves in. One names a `network`, a `chainId` and a `nonce`, and `expected`, what a receipt must show. The
// other names a `code`, a `place` in line and, for a transfer, a `move`. A record keeps the spelling it was written in, whatever service it is of: the runner and the executors read one
// set of names, and the file is written back as it was. A record that cannot be read is followed by nobody and its nonce is held by nothing, so a new payment would replace a pending one:
// a spelling this version knows is therefore never refused for the service it names. One that says its names both ways, or not whole, says nothing that can be trusted. Pure.
import { BITCOIN_CODE, ETHEREUM_CODE, readDirectAsset } from '../../payments/assets.js'
import type { Expected, LegState, TransferMove } from './executors/executor.js'

type Json = Record<string, unknown>
const object = (value: unknown): Json | undefined => typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Json : undefined
const has = (value: Json, keys: readonly string[]): boolean => Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key))

/** The code of the coin each network of the one spelling is of. */
const CODE_OF: Readonly<Record<LegState['network'], string>> = { bitcoin: BITCOIN_CODE, ethereum: ETHEREUM_CODE }

const PLACE_KEY = /^eip155:([1-9]\d{0,14})$/

/** The chain and the number a place in line says, or undefined for anything that is not one. */
function placeOf (value: unknown): { readonly chainId: number, readonly nonce: number } | undefined {
  const place = object(value)
  if (place === undefined || !has(place, ['key', 'at'])) return undefined
  const chain = typeof place['key'] === 'string' ? PLACE_KEY.exec(place['key'])?.[1] : undefined
  const at = place['at']
  return chain === undefined || typeof at !== 'number' || !Number.isSafeInteger(at) || at < 0 ? undefined : { chainId: Number(chain), nonce: at }
}

/** What a receipt must show for `move`, a transfer of an asset of `code` on the chain the record was signed for. */
function expectedOf (code: string, move: Json, chainId: number | undefined): Expected | undefined {
  const { kind, asset: named, to, amount } = move
  if (!has(move, ['kind', 'asset', 'to', 'amount']) || kind !== 'transfer' || typeof named !== 'string' || typeof to !== 'string' || typeof amount !== 'string') return undefined
  const asset = readDirectAsset({ code, asset: named })
  if (asset === undefined || ('chainId' in asset ? asset.chainId : undefined) !== chainId) return undefined
  return { kind: asset.kind, to, amount, ...(asset.kind === 'token' ? { token: asset.token.contract } : {}) }
}

/** A held record under the names the runner reads, `code` and `move` kept beside them; a record that has neither is handed back as it is. Undefined for one that says its names both ways or not whole. */
export function readNames (held: Json): Json | undefined {
  const { code, place, move, ...rest } = held
  if (code === undefined && place === undefined && move === undefined) return held
  if (['network', 'chainId', 'nonce'].some((key) => rest[key] !== undefined) || (move === undefined) === (rest['expected'] === undefined)) return undefined
  const at = placeOf(place)
  const network = at === undefined ? 'bitcoin' : 'ethereum'
  if (code !== CODE_OF[network]) return undefined
  if (at === undefined && place !== undefined) return undefined
  const moved = object(move)
  const expected = move === undefined ? rest['expected'] : moved === undefined ? undefined : expectedOf(code, moved, at?.chainId)
  if (expected === undefined) return undefined
  return { ...rest, network, ...at, expected, code, ...(move === undefined ? {} : { move }) }
}

/** The standard code of the coin a held leg's transaction is of, in either spelling. */
export const codeOfLeg = (held: Pick<LegState, 'code' | 'network'>): string => held.code ?? CODE_OF[held.network]

/** A held leg as the file has it: under the spelling it was read in, or was made in. */
export function writeNames (held: LegState): unknown {
  if (held.code === undefined) return held
  const { network: _network, chainId, nonce, expected, move, ...rest } = held
  return { ...rest, ...(chainId === undefined || nonce === undefined ? {} : { place: { key: `eip155:${String(chainId)}`, at: nonce } }), ...(move === undefined ? { expected } : { move }) }
}

/** The names of a transfer this browser signed, for its record. */
export const transferNames = (code: string, asset: string, expected: Expected): { readonly code: string, readonly move: TransferMove } =>
  ({ code, move: { kind: 'transfer', asset, to: expected.to, amount: expected.amount } })
