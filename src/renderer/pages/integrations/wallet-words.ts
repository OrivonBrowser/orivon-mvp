// What the page says and where it points for the three types of the wallet (Accounts, Crypto, Address lists), with no DOM.
// The ids and places below are copies of the ones main holds (`src/main/wallet/builtins.ts`,
// `src/main/integrations/builtins/passwords.ts`); a change to one is made in both, and `tests/wallet-words.test.ts` pins them.
import type { IntegrationRow } from './types.js'

/** The Account of the wallet's own keys. A private window holds it only when the person allowed it there. */
export const BUILT_IN_ACCOUNT = {
  id: 'builtin:orivon-mnemonic',
  name: 'Main account (this computer)',
  words: 'Recovery phrase on this computer',
  /** The mark main gives the row (`builtins/marks.ts`), for the place it holds in a window that has no row of it. */
  icon: 'orivon'
} as const

export const MANAGE_WORDS = 'Manage in Wallet'
export const SET_UP_WORDS = 'Set up'
export const OPEN_SETUP_WORDS = 'Open'
export const SETUP_LINE = 'Add accounts to this Account, or see the ones it holds, in the page it offers.'

/** The button of an installed Account's own page: Set up while it lists no account, Open once it lists one. */
export const setupWords = (accounts: number): string => accounts === 0 ? SET_UP_WORDS : OPEN_SETUP_WORDS
/** What the second press of Remove says for an Account that keeps recovery phrases in its own storage: they are deleted with it and cannot be got back from here. */
export const REMOVE_KEYS_WORDS = 'Press again: its recovery phrases are deleted with it. Back them up first'
export const IDLE_WORDS = 'Idle'
/** What a Crypto or an Address list earns when every test at install passed and one of them expected an answer. */
export const VERIFIED_WORDS = 'Verified implementation'
export const NOT_AVAILABLE_WORDS = 'Not available in a private window'
export const NOT_AVAILABLE_HOW = 'To use it here, turn on Allow in private windows for it in a normal window, under Integrations.'

/** Where `orivon://wallet` shows each built-in Account: the wallet's own accounts are one list, the saved logins one card. */
const WALLET_PLACE: Readonly<Record<string, string>> = {
  [BUILT_IN_ACCOUNT.id]: '/accounts',
  'builtin:saved-passwords': '/accounts/saved-passwords'
}

/** The path of the wallet page that manages the Account, or undefined for one the wallet does not hold (an installed Account is managed on its own page). */
export function walletPlace (row: Pick<IntegrationRow, 'id' | 'builtIn'>): string | undefined {
  return row.builtIn && Object.hasOwn(WALLET_PLACE, row.id) ? WALLET_PLACE[row.id] : undefined
}

/** Whether the built-in Account is left out of this window's list: a private window whose switch for it is off holds no row of it. */
export function accountUnavailable (rows: readonly Pick<IntegrationRow, 'id' | 'type'>[], isPrivate: boolean): boolean {
  return isPrivate && !rows.some((row) => row.type === 'account' && row.id === BUILT_IN_ACCOUNT.id)
}

/** The words a row of an Account or of an Address list carries, on the second line ahead of where it comes from. */
export const rowWords = (row: { readonly note?: string | undefined }): string | undefined => row.note

/** What stands at the end of a Crypto row: the active one reads Default, an idle one Idle beside Make default, one switched off Make default alone. */
export type CryptoEnd = 'default' | 'idle' | 'make-default'

export function cryptoEnd (row: Pick<IntegrationRow, 'state'>): CryptoEnd {
  return row.state === 'on' ? 'default' : row.state === 'idle' ? 'idle' : 'make-default'
}
