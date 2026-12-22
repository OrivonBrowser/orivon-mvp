// The Bitcoin node and price the money functions ask: the codes of the call being answered (`context.use`), so each read is filed under the call that needed it and runs on the Crypto's own
// grant. Nothing here names a server: the person's own providers answer, in the person's order. A read that cannot be done throws, so it is never taken for an empty answer.
import type { CodeHandle, OrivonUse, StandardCode } from '../../../../contracts/index.js'
import { BTC_PRICE_CODE, BTC_READ_CODE, BTC_SEND_CODE } from '../../integration/declaration.js'

export interface Utxo {
  readonly txid: string
  readonly index: number
  readonly sats: number
  readonly height: number | null
}

export interface Mined {
  readonly raw: Uint8Array
  readonly height: number | null
  readonly confirmations: number
}

export type Outspend = { readonly spent: false } | { readonly spent: true, readonly txid: string, readonly confirmations: number }

export interface BtcNode {
  utxos: (address: string) => Promise<readonly Utxo[]>
  /** Satoshis per virtual byte for the next few blocks, or null when the node answers none. */
  feeRate: () => Promise<number | null>
  /** Null when the node does not know the transaction. */
  transaction: (txid: string) => Promise<Mined | null>
  /** Null when the node does not know the transaction `txid`. */
  outspend: (txid: string, index: number) => Promise<Outspend | null>
  /** Sends the signed bytes once, and answers the id the node gives for them. */
  broadcast: (raw: Uint8Array) => Promise<unknown>
  /** The dollars of one bitcoin as decimal text, or undefined when none could be read. */
  price: () => Promise<string | undefined>
}

const PRICE = /^\d{1,12}(?:\.\d{1,18})?$/
const TXID = /^[0-9a-f]{64}$/

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null
const whole = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
const unreadable = (): Error => new Error('the Bitcoin node answered what cannot be read')

export function createBtcNode (use: OrivonUse): BtcNode {
  const handles = new Map<StandardCode, Promise<CodeHandle | null>>()
  const ask = async (code: StandardCode, fn: string, args: readonly unknown[]): Promise<unknown> => {
    let opened = handles.get(code)
    if (opened === undefined) handles.set(code, opened = use(code))
    const handle = await opened
    const call = handle?.[fn]
    if (typeof call !== 'function') throw new Error(`no provider answers ${fn} of ${code}`)
    return await (call as (...given: unknown[]) => Promise<unknown>)(...args)
  }
  const read = async (fn: string, args: readonly unknown[]): Promise<unknown> => await ask(BTC_READ_CODE, fn, args)

  return {
    async utxos (address) {
      const found = await read('getUTXOs', [address])
      if (!Array.isArray(found)) throw unreadable()
      return found.map((coin: unknown): Utxo => {
        if (!isRecord(coin) || typeof coin['txid'] !== 'string' || !whole(coin['index']) || !whole(coin['sats'])) throw unreadable()
        return { txid: coin['txid'], index: coin['index'], sats: coin['sats'], height: typeof coin['height'] === 'number' ? coin['height'] : null }
      })
    },
    async feeRate () {
      const found = await read('estimateFees', []).catch((): null => null)
      const fast = isRecord(found) ? found['fast'] : undefined
      return typeof fast === 'number' && Number.isFinite(fast) ? fast : null
    },
    async transaction (txid) {
      const found = await read('getTransaction', [txid])
      if (found === null) return null
      if (!isRecord(found) || !(found['raw'] instanceof Uint8Array) || !whole(found['confirmations'])) throw unreadable()
      return { raw: found['raw'], height: whole(found['height']) ? found['height'] : null, confirmations: found['confirmations'] }
    },
    async outspend (txid, index) {
      const found = await read('getOutspend', [txid, index])
      if (found === null) return null
      if (isRecord(found) && found['spent'] === false) return { spent: false }
      if (!isRecord(found) || found['spent'] !== true || typeof found['txid'] !== 'string' || !TXID.test(found['txid']) || !whole(found['confirmations'])) throw unreadable()
      return { spent: true, txid: found['txid'], confirmations: found['confirmations'] }
    },
    broadcast: async (raw) => await ask(BTC_SEND_CODE, 'broadcastTransaction', [raw]),
    async price () {
      const found = await ask(BTC_PRICE_CODE, 'price', ['USD']).catch((): null => null)
      const price = isRecord(found) ? found['price'] : undefined
      return typeof price === 'string' && PRICE.test(price) ? price : undefined
    }
  }
}
