// What the wallet knows about a send the person made in the wallet's own page, kept for the signature the send's payment asks for. The payments
// ask the wallet to sign that payment on the wallet page's behalf, and the wallet signs it only while the book holds the send: the entry is found
// by the account the wallet reads from the bytes it is asked to sign, with its own readers, and never by a field a caller wrote beside them.
// An entry brings the rows and cautions the signature sheet shows and the check that reads the name again before the key is used. Only
// main-process code holds an entry; a call that is not the wallet page's own finds none.
import { hexToBytes } from '@noble/hashes/utils.js'
import type { SignRequest } from '../../wallet/account.js'
import { encodeAddress } from '../../wallet/btc/btc-address.js'
import { readPsbt, viewOutputs } from '../../wallet/btc/psbt-inspect.js'
import { decodeTransfer } from '../../wallet/eth/eth-token-calls.js'
import { pinnedToken } from '../../wallet/eth/tokens.js'
import { BTC_PSBT } from '../../wallet/sign-payloads/btc.js'
import { ETH_PAYLOAD_TAGS } from '../../wallet/sign-payloads/eth.js'
import { toChecksumAddress } from '../../wallet/sign-payloads/eth-address.js'
import { parseUnsignedTransaction } from '../../wallet/sign-payloads/eth-transaction.js'
import type { ConfirmRow } from '../shell/confirm-sheet/confirm-spec.js'
import type { Recheck } from './sign-flow.js'

/** The origin the payments name as the one they pay for when the person's own send is the payment: not a site, and not a principal anyone else can be. */
export const OWN_SEND_ORIGIN = 'orivon://wallet'

const ETH = 'ETH_0_1'
const BTC = 'BTC_0_1'

export interface SendEntry {
  readonly code: typeof ETH | typeof BTC
  /** The account the send pays, as its coin writes it: EIP-55 case for Ethereum, the address as encoded for Bitcoin. */
  readonly account: string
  /** The shell's rows of the signature sheet: who was paid, the account in full, who answered, the proof. */
  readonly rows: readonly ConfirmRow[]
  /** The shell's caution chips of the signature sheet. */
  readonly cautions: readonly string[]
  /** Reads the name again after the person's last Confirm; left out for an account the person typed. */
  readonly recheck?: Recheck
}

export type SendHold = { readonly ok: true, readonly release: () => void } | { readonly ok: false, readonly reason: 'busy' }

export interface SendBook {
  /** Keeps `entry` until the returned function is called; refused `busy` while another entry holds the same account of the same coin. */
  hold: (entry: SendEntry) => SendHold
  /**
   * The entry for the signature `request` asks for, read from its bytes: found only for the wallet page's own origin and only when the
   * bytes pay exactly the entry's account. `owns` says which Bitcoin outputs are the person's own change; without it every output is a payee.
   */
  find: (origin: string, code: string, request: SignRequest, owns?: (script: Uint8Array) => boolean) => SendEntry | undefined
}

const BECH32 = /^(?:bc|tb|bcrt)1/i

/** One account one key: an Ethereum account in any case, a bech32 address in any case, a base58 address as written. */
const keyOf = (code: string, account: string): string => `${code}\n${code === ETH || BECH32.test(account) ? account.toLowerCase() : account}`

/** The account an Ether transfer sends to, or a pinned token's `transfer` names; null for any other transaction, message or bytes. */
function ethAccountOf (request: SignRequest): string | null {
  const { payload } = request
  if (request.payloadType !== 'eth-transaction' || payload[0] !== ETH_PAYLOAD_TAGS['eth-transaction']) return null
  const tx = parseUnsignedTransaction(payload.subarray(1))
  if (tx === null || tx.to === null) return null
  const to = toChecksumAddress(tx.to)
  if (tx.data.length === 0) return to
  if (tx.value !== 0n || pinnedToken(tx.chainId, to) === undefined) return null
  const call = decodeTransfer(tx.data)
  return call === null ? null : toChecksumAddress(hexToBytes(call.to.slice(2)))
}

/** The one address a Bitcoin payment on the main network pays besides the person's own change; null when it pays two, or data, or a script with no address. */
function btcAccountOf (request: SignRequest, owns: ((script: Uint8Array) => boolean) | undefined): string | null {
  if (request.payloadType !== BTC_PSBT || request.context.network !== 'mainnet') return null
  const tx = readPsbt(request.payload)
  if (tx === null) return null
  const paid = new Set<string>()
  for (const output of viewOutputs(tx)) {
    if (owns?.(output.script) === true) continue
    const address = encodeAddress(output.script, 'mainnet')
    if (address === null) return null
    paid.add(address)
  }
  const [only] = paid
  return paid.size === 1 && only !== undefined ? only : null
}

export function createSendBook (): SendBook {
  const held = new Map<string, SendEntry>()
  return {
    hold (entry) {
      const key = keyOf(entry.code, entry.account)
      if (held.has(key)) return { ok: false, reason: 'busy' }
      held.set(key, entry)
      let released = false
      return {
        ok: true,
        release: () => {
          if (released) return
          released = true
          if (held.get(key) === entry) held.delete(key)
        }
      }
    },
    find (origin, code, request, owns) {
      if (origin !== OWN_SEND_ORIGIN) return undefined
      const account = code === ETH ? ethAccountOf(request) : code === BTC ? btcAccountOf(request, owns) : null
      return account === null ? undefined : held.get(keyOf(code, account))
    }
  }
}
