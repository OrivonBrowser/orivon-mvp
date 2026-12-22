// What the page says and where it points for the three types of the wallet (Accounts, Crypto, Address lists), with no DOM.
// The ids and places below are copies of the ones main holds (`src/main/integrations/builtins/passwords.ts`); a change to one is made in both, and `tests/wallet-words.test.ts` pins them.
import type { IntegrationRow } from './types.js'

export const MANAGE_WORDS = 'Manage in Wallet'
export const SET_UP_WORDS = 'Set up'
export const OPEN_SETUP_WORDS = 'Open'
export const SETUP_LINE = 'Add accounts to this Account, or see the ones it holds, in the page it offers.'

/** The button of an installed Account's own page: Set up while it lists no account, Open once it lists one. */
export const setupWords = (accounts: number): string => accounts === 0 ? SET_UP_WORDS : OPEN_SETUP_WORDS
/** What the second press of Remove says for an Account that keeps recovery phrases in its own storage: they are deleted with it and cannot be got back from here. */
export const REMOVE_KEYS_WORDS = 'Press again: its recovery phrases are deleted with it. Back them up first'
export const IDLE_WORDS = 'Idle'
/** What a row says in a private window that leaves out an Account, and where the person turns it on. */
export const NOT_AVAILABLE_WORDS = 'Not available in a private window'
export const NOT_AVAILABLE_HOW = 'To use it here, turn on Allow in private windows for it in a normal window, under Integrations.'
/** What a Crypto or an Address list earns when every test at install passed and one of them expected an answer. */
export const VERIFIED_WORDS = 'Verified implementation'
/** What one of the build's own packages says in place of that: its vectors ran in the build's tests (the page of the integration says the same, from main). */
export const CAME_WITH_BROWSER_WORDS = 'Came with this browser'

/** Where `orivon://wallet` shows each built-in Account: the saved logins are one card. */
const WALLET_PLACE: Readonly<Record<string, string>> = {
  'builtin:saved-passwords': '/accounts/saved-passwords'
}

/** The path of the wallet page that manages the Account, or undefined for one the wallet does not hold (an installed Account is managed on its own page). */
export function walletPlace (row: Pick<IntegrationRow, 'id' | 'builtIn'>): string | undefined {
  return row.builtIn && Object.hasOwn(WALLET_PLACE, row.id) ? WALLET_PLACE[row.id] : undefined
}

/** The words a row of an Account or of an Address list carries, on the second line ahead of where it comes from. */
export const rowWords = (row: { readonly note?: string | undefined }): string | undefined => row.note

/** What stands at the end of a Crypto row: the active one reads Default, an idle one Idle beside Make default, one switched off Make default alone. */
export type CryptoEnd = 'default' | 'idle' | 'make-default'

export function cryptoEnd (row: Pick<IntegrationRow, 'state'>): CryptoEnd {
  return row.state === 'on' ? 'default' : row.state === 'idle' ? 'idle' : 'make-default'
}
