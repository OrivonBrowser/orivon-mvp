// What the wallet knows about a send the person made in the wallet's own page, kept for the signature the send's payment asks for. The payments
// ask the wallet to sign that payment on the wallet page's behalf, and the wallet signs it only while the book holds the send: the entry is found
// by the token main made for that one send, which the payer of its payment carries (`own-send-origin.ts`), and by the coin the signature is asked in.
// Nothing of the bytes to be signed is read here. An entry brings the rows and cautions the signature sheet shows, and for an account a name answered the check that reads the name
// again before the key is used. A payment whose send let go of its entry finds none, so it cannot be signed under another send's entry. Only
// main-process code holds an entry; a call that is not the wallet page's own finds none.
import type { ConfirmRow } from '../shell/confirm-sheet/confirm-spec.js'
import { OWN_SEND_ORIGIN, ownSendTokenOf } from './own-send-origin.js'
import type { Recheck } from './sign-flow.js'

export { OWN_SEND_ORIGIN }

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
  /** What main made for this one send and the payments carry to the signature as the payer's own (`ownSendPayer`); the entry is found for that payer alone. */
  readonly token: string
  /** The account the send pays, as its coin writes it: EIP-55 case for Ethereum, the address as encoded for Bitcoin. For a token it is the recipient, never the contract. */
  readonly account: string
  readonly asset: PaidAsset
  /** What the account is paid, in the asset's smallest unit: wei, a token's own units, or satoshis (all of what the payee's outputs pay). */
  readonly amount: bigint
  /** The shell's rows of the signature sheet: who was paid, the account in full, who answered, the proof. */
  readonly rows: readonly ConfirmRow[]
  /** The shell's caution chips of the signature sheet. */
  readonly cautions: readonly string[]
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
  /** Keeps `entry` until the returned function is called, which is when its payment ends; refused `busy` while another entry holds the same account of the same coin. */
  hold: (entry: SendEntry) => SendHold
  /** Whether `entry` is the one the book holds now: false once it was released, and for an entry that is only equal to a held one. */
  holds: (entry: SendEntry) => boolean
  /**
   * The entry for a signature asked in the coin of `code`: found only for a payer that carries the entry's token (`origin` is that payer), and only for the coin of the entry's asset.
   */
  find: (origin: string, code: string) => SendEntry | undefined
}

const BECH32 = /^(?:bc|tb|bcrt)1/i

/** The coin an asset is a coin of. */
const codeOf = (asset: PaidAsset): string => asset.kind === 'bitcoin' ? BTC : ETH

/** One account one key: an Ethereum account in any case, a bech32 address in any case, a base58 address as written. */
export const keyOfAccount = (code: string, account: string): string => `${code}\n${code === ETH || BECH32.test(account) ? account.toLowerCase() : account}`

export function createSendBook (): SendBook {
  const held = new Map<string, SendEntry>()
  const keyOfEntry = (entry: SendEntry): string => keyOfAccount(codeOf(entry.asset), entry.account)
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
    find (origin, code) {
      const token = ownSendTokenOf(origin)
      if (token === undefined) return undefined
      return [...held.values()].find((entry) => entry.token === token && codeOf(entry.asset) === code)
    }
  }
}
