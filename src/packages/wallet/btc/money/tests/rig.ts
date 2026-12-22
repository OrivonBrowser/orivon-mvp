// A fake Bitcoin node behind `context.use`, and the calls of the money functions over it. The coins are funded by real transactions, so a build proves its inputs, and the keys are the test phrase's.
import { secp256k1 } from '@noble/curves/secp256k1'
import { hex } from '@scure/base'
import { ECDSA_SCHEME } from '../../../../../wallet/btc/btc-paths.js'
import { BIP84, funding, ownAddress, ownScript, publicKeyAt } from '../../../../../wallet/btc/tests/psbt-fixtures.js'
import { createBtcMoney } from '../index.js'

export const FROM = { path: BIP84(0), scheme: ECDSA_SCHEME, address: ownAddress(BIP84(0), 'p2wpkh') }
export const CHANGE_ADDRESS = ownAddress(BIP84(0, 1), 'p2wpkh')
export const PAYEE = ownAddress(BIP84(7, 0), 'p2wpkh')
export const STRANGER_KEY = secp256k1.getPublicKey(Uint8Array.from({ length: 32 }, (_, at) => at + 90), true)

export interface Coin { readonly txid: string, readonly index: number, readonly sats: number, readonly address: string, readonly raw: Uint8Array, readonly height: number | null }

let salt = 1
export function coin (sats: number, index = 0, chain = 0, height: number | null = 800_000): Coin {
  const made = funding([{ script: ownScript(BIP84(index, chain), 'p2wpkh'), amount: BigInt(sats) }], salt += 1)
  return { txid: made.txid, index: 0, sats, address: ownAddress(BIP84(index, chain), 'p2wpkh'), raw: made.raw, height }
}

export const outpoint = (each: Coin): string => `${each.txid}:0`
export const keys = (...paths: string[]) => paths.map((path) => ({ scheme: ECDSA_SCHEME, path, publicKey: publicKeyAt(path) }))
export const PAIR = keys(BIP84(0), BIP84(0, 1))

export interface World {
  coins: Coin[]
  fast: unknown
  price: unknown
  confirmations: Map<string, { confirmations: number, height: number | null, raw: Uint8Array }>
  outspends: Map<string, unknown>
  broadcast: (raw: Uint8Array) => unknown
  /** Addresses whose coins cannot be read. */
  broken: Set<string>
  sent: string[]
}

export function world (coins: Coin[] = []): World {
  return { coins, fast: 10, price: { price: '65000.5' }, confirmations: new Map(), outspends: new Map(), broadcast: () => 'ab'.repeat(32), broken: new Set(), sent: [] }
}

export function money (w: World): Record<string, (...args: unknown[]) => Promise<any>> {
  const node = {
    getUTXOs: async (address: string) => {
      if (w.broken.has(address)) throw new Error('unreachable')
      return w.coins.filter((each) => each.address === address).map(({ txid, index, sats, height }) => ({ txid, index, sats, height }))
    },
    estimateFees: async () => ({ fast: w.fast }),
    getTransaction: async (txid: string) => {
      const known = w.confirmations.get(txid)
      if (known !== undefined) return known
      const funded = w.coins.find((each) => each.txid === txid)
      return funded === undefined ? null : { raw: funded.raw, height: funded.height, confirmations: 3 }
    },
    getOutspend: async (txid: string, index: number) => w.outspends.get(`${txid}:${String(index)}`) ?? { spent: false },
    broadcastTransaction: async (raw: Uint8Array) => { w.sent.push(hex.encode(raw)); return w.broadcast(raw) },
    price: async () => w.price
  }
  const context = { use: async () => node }
  const rules = createBtcMoney() as unknown as Record<string, (...args: unknown[]) => unknown>
  return Object.fromEntries(Object.entries(rules).map(([name, fn]) => [name, async (...args: unknown[]) => await fn(context, ...args)]))
}
