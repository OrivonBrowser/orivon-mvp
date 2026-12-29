// The numbered place of a transaction in the line of its address: the nonce. The key is the chain's, the next free place the node's count at the latest block, and
// `given` the nonce the caller named. A call that signs no transaction has no place. A chain that cannot be read is an error, never "no place"; a count that cannot be read leaves `next`
// out, and the browser then places the transaction only where the caller named its nonce.
import { decodePlain } from '../../../../wallet/plain-wire.js'
import type { ChainNodes } from '../chains.js'
import { chainOf, Refusal } from '../crypto.js'
import { count, record } from './reads.js'

const MAX_TEXT = 262_144
const MAX_PLACE = 2_147_483_647

export interface Place {
  readonly key: string
  readonly next?: number
  readonly given?: number
}

const bad = (words?: string): never => { throw new Refusal('bad-arguments', words) }
const placeOf = (value: unknown): number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= MAX_PLACE ? value : bad()

export async function placeOfOperation (nodes: (chainId?: number) => Promise<ChainNodes>, operation: unknown, from: unknown): Promise<Place | null> {
  const call = record(typeof operation === 'string' ? decodePlain(operation, MAX_TEXT) : undefined)
  if (call === undefined) return bad()
  if (call['name'] !== 'signTransaction') return null
  const transaction = record(Array.isArray(call['args']) ? call['args'][0] : undefined) ?? bad()
  const address = record(from)?.['address']
  if (typeof address !== 'string') return bad()
  const { net } = await nodes(typeof transaction['chainId'] === 'number' ? transaction['chainId'] : undefined)
  const chainId = Number(await chainOf(net))
  if (transaction['chainId'] !== undefined && transaction['chainId'] !== chainId) return bad('the transaction is for another network than the browser uses')
  const given = transaction['nonce'] === undefined ? undefined : placeOf(transaction['nonce'])
  const next = await net('getTransactionCount', [address, 'latest']).then((value) => placeOf(count(value))).catch((): undefined => undefined)
  return { key: `eip155:${String(chainId)}`, ...(next === undefined ? {} : { next }), ...(given === undefined ? {} : { given }) }
}
