// What the wallet knows about a send the person made in the wallet's own page, kept for the signature the send's payment asks for. The payments
// ask the wallet to sign that payment on the wallet page's behalf, and the wallet signs it only while the book holds the send: the entry is found
// by what the wallet reads from the bytes it is asked to sign, with its own readers (the account paid, the asset, the chain, the amount), and never
// by a field a caller wrote beside them. An entry brings the rows and cautions the signature sheet shows, and for an account a name answered the
// check that reads the name again before the key is used. Only main-process code holds an entry; a call that is not the wallet page's own finds none.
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

/** The codes the wallet page's own send signs through; a call for the own send on any other code is denied before it is read (`wallet-session.ts`). */
export const OWN_SEND_CODES: ReadonlySet<string> = new Set([ETH, BTC])

/** What a send pays: Ether on a chain, a pinned token's contract on a chain, or Bitcoin on the main network. */
export type PaidAsset =
  | { readonly kind: 'ether', readonly chainId: number }
  | { readonly kind: 'token', readonly chainId: number, readonly contract: string }
  | { readonly kind: 'bitcoin' }

interface SendTerms {
  /** The account the send pays, as its coin writes it: EIP-55 case for Ethereum, the address as encoded for Bitcoin. For a token it is the recipient, never the contract. */
  readonly account: string
  readonly asset: PaidAsset
  /** What the account is paid, in the asset's smallest unit: wei, a token's own units, or satoshis (all of what the payee's outputs pay). */
  readonly amount: bigint
  /** The shell's rows of the signature sheet: who was paid, the account in full, who answered, the proof. */
  readonly rows: readonly ConfirmRow[]
  /** The shell's caution chips of the signature sheet. */
  readonly cautions: readonly string[]
  /** Called once after the key signed this send, so that its holder lets go of the entry; a send is signed once. */
  readonly signed?: () => void
}

/** An account the person typed: nothing answered it, so there is nothing to read again. */
export interface TypedSend extends SendTerms {
  readonly kind: 'typed'
}

/** An account a name answered: the name is read again after the person's last Confirm, and the send is not signed unless `recheck` answers nothing. */
export interface NamedSend extends SendTerms {
  readonly kind: 'name'
  readonly recheck: Recheck
  /** The words the sheet shows while `recheck` runs; "Reading the name again..." when left out. */
  readonly reading?: string
}

export type SendEntry = TypedSend | NamedSend

export type SendHold = { readonly ok: true, readonly release: () => void } | { readonly ok: false, readonly reason: 'busy' }

export interface SendBook {
  /** Keeps `entry` until the returned function is called; refused `busy` while another entry holds the same account of the same coin. */
  hold: (entry: SendEntry) => SendHold
  /** Whether `entry` is the one the book holds now: false once it was released, and for an entry that is only equal to a held one. */
  holds: (entry: SendEntry) => boolean
  /**
   * The entry for the signature `request` asks for, read from its bytes: found only for the wallet page's own origin, and only when the bytes pay
   * exactly what the entry holds (its account, its asset, its chain and its amount). `owns` says which Bitcoin outputs are the person's own change;
   * without it every output is a payee.
   */
  find: (origin: string, code: string, request: SignRequest, owns?: (script: Uint8Array) => boolean) => SendEntry | undefined
}

const BECH32 = /^(?:bc|tb|bcrt)1/i

/** The coin an asset is a coin of. */
const codeOf = (asset: PaidAsset): string => asset.kind === 'bitcoin' ? BTC : ETH

/** One account one key: an Ethereum account in any case, a bech32 address in any case, a base58 address as written. */
const keyOf = (code: string, account: string): string => `${code}\n${code === ETH || BECH32.test(account) ? account.toLowerCase() : account}`

/** What the bytes pay, in the entry's own terms; the chain is the transaction's own, whole. */
interface Paid {
  readonly account: string
  readonly asset: { readonly kind: 'ether', readonly chainId: bigint } | { readonly kind: 'token', readonly chainId: bigint, readonly contract: string } | { readonly kind: 'bitcoin' }
  readonly amount: bigint
}

/** What an Ether transfer pays (the `to` and the value), or what a pinned token's `transfer` pays (the recipient and the amount); null for any other transaction, message or bytes. */
function ethPaidBy (request: SignRequest): Paid | null {
  const { payload } = request
  if (request.payloadType !== 'eth-transaction' || payload[0] !== ETH_PAYLOAD_TAGS['eth-transaction']) return null
  const tx = parseUnsignedTransaction(payload.subarray(1))
  if (tx === null || tx.to === null) return null
  const to = toChecksumAddress(tx.to)
  if (tx.data.length === 0) return { account: to, asset: { kind: 'ether', chainId: tx.chainId }, amount: tx.value }
  if (tx.value !== 0n || pinnedToken(tx.chainId, to) === undefined) return null
  const call = decodeTransfer(tx.data)
  return call === null ? null : { account: toChecksumAddress(hexToBytes(call.to.slice(2))), asset: { kind: 'token', chainId: tx.chainId, contract: to }, amount: call.amount }
}

/** What a Bitcoin payment on the main network pays besides the person's own change: the one address and the sum of its outputs; null when it pays two, or data, or a script with no address. */
function btcPaidBy (request: SignRequest, owns: ((script: Uint8Array) => boolean) | undefined): Paid | null {
  if (request.payloadType !== BTC_PSBT || request.context.network !== 'mainnet') return null
  const tx = readPsbt(request.payload)
  if (tx === null) return null
  let payee: string | undefined
  let total = 0n
  for (const output of viewOutputs(tx)) {
    if (owns?.(output.script) === true) continue
    const address = encodeAddress(output.script, 'mainnet')
    if (address === null || (payee !== undefined && address !== payee)) return null
    payee = address
    total += output.amount
  }
  return payee === undefined ? null : { account: payee, asset: { kind: 'bitcoin' }, amount: total }
}

/** Whether the entry's asset is the one the bytes pay: the same kind, the same chain id exactly, and for a token the same contract in any case. */
function sameAsset (held: PaidAsset, read: Paid['asset']): boolean {
  if (held.kind === 'bitcoin') return read.kind === 'bitcoin'
  if (read.kind === 'bitcoin' || held.kind !== read.kind) return false
  if (!Number.isSafeInteger(held.chainId) || BigInt(held.chainId) !== read.chainId) return false
  return held.kind === 'ether' || (read.kind === 'token' && held.contract.toLowerCase() === read.contract.toLowerCase())
}

export function createSendBook (): SendBook {
  const held = new Map<string, SendEntry>()
  const keyOfEntry = (entry: SendEntry): string => keyOf(codeOf(entry.asset), entry.account)
  return {
    hold (entry) {
      const key = keyOfEntry(entry)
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
    holds: (entry) => held.get(keyOfEntry(entry)) === entry,
    find (origin, code, request, owns) {
      if (origin !== OWN_SEND_ORIGIN) return undefined
      const paid = code === ETH ? ethPaidBy(request) : code === BTC ? btcPaidBy(request, owns) : null
      if (paid === null) return undefined
      const entry = held.get(keyOf(code, paid.account))
      return entry !== undefined && codeOf(entry.asset) === code && entry.amount === paid.amount && sameAsset(entry.asset, paid.asset) ? entry : undefined
    }
  }
}
