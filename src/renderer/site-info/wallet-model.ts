import type { WalletUseRow } from '../../main/wallet/site-wallet.js'

// The words of the wallet rows of the Uses page and of the page that changes an address. Composed here from the rows main built: the
// address is main's, cut to fit a row, and the account label is the person's own.

export const WALLET_HEADING = 'Address for this site'
export const WALLET_CHANGE_LABEL = 'Change'
/** The title of the page that changes an address: the site's name once the row is known. */
export const addressTitle = (row: WalletUseRow | undefined): string => `Address for ${row?.display ?? 'this site'}`
export const ADDRESS_INTRO = 'The address this site sees. An address of its own is given to this site only.'
export const ADDRESS_UNAVAILABLE = 'Not available for this page.'
export const MAIN_ADDRESS_LABEL = 'Main'
export const OWN_ADDRESS_LABEL = 'Separate for this site'
export const OWN_ADDRESS_NEW = 'A new address is made when you choose this'
export const LISTS_HEADING = 'Addresses from'

/** How the site came to hold the connection, when the wallet remembers it. */
export function connectedWords (how: WalletUseRow['how']): string | undefined {
  if (how === 'level-4') return 'Connected automatically: Level 4 site'
  if (how === 'asked') return 'Connected when you allowed it'
  return undefined
}

/** What the second line of a row says: whose Account holds the key, and which address it is. */
export function walletMeta (row: WalletUseRow): string {
  const parts = [row.account, row.separate ? 'Address of its own' : 'Main address']
  const connected = connectedWords(row.how)
  return (connected === undefined ? parts : [...parts, connected]).join(' · ')
}

/** What the Change link of a row is called to a screen reader. */
export function changeLabel (row: WalletUseRow): string {
  return `${WALLET_CHANGE_LABEL} the ${row.title.toLowerCase()} for this site`
}

export interface AddressRadio {
  /** 'main' or 'separate' on the group choice, a list id on the list choice. */
  readonly id: string
  readonly label: string
  readonly detail?: string
  readonly checked: boolean
}

/** The choice between the main address and an address of its own. */
export function groupRadios (row: WalletUseRow): readonly AddressRadio[] {
  return [
    { id: 'main', label: MAIN_ADDRESS_LABEL, ...(row.main === null ? {} : { detail: row.main }), checked: !row.separate },
    { id: 'separate', label: OWN_ADDRESS_LABEL, detail: row.own ?? OWN_ADDRESS_NEW, checked: row.separate }
  ]
}

/** The lists the address can come from, when more than one is on; none otherwise. */
export function listRadios (row: WalletUseRow): readonly AddressRadio[] {
  if (row.lists.length < 2) return []
  return row.lists.map((list) => ({ id: list.id, label: list.label, ...(list.address === null ? {} : { detail: list.address }), checked: list.selected }))
}
