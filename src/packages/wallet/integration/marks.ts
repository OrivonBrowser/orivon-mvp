// The marks the wallet package's rows wear beside their names: each is a file of `../icons/` that the packet carries and a declaration names as its `icon`, so the row of a coin shows the coin's
// mark and the rows that are Orivon's own (the Account, the links row) show Orivon's. Imported by the declarations (`declaration.ts`, `lists.ts`) and by the packet, which carries the files.

/** The folder of the bundle that holds the marks, as a path of the manifest. */
export const MARKS_FOLDER = 'icons'

const markOf = (file: string): string => `${MARKS_FOLDER}/${file}`

/** The mark of the rows that are Orivon's own: the Account and the row that reads `bitcoin:` links. */
export const ORIVON_MARK = markOf('orivon.png')
export const ETHEREUM_MARK = markOf('ethereum.svg')
export const BITCOIN_MARK = markOf('bitcoin.png')
export const NOSTR_MARK = markOf('nostr.png')
/** The mark of the Ledger Live path, which is Ledger's way of deriving Ethereum addresses. */
export const LEDGER_MARK = markOf('ledger.png')

/** Every mark the packet carries, as the path of the manifest it is served at. */
export const MARK_PATHS: readonly string[] = [ORIVON_MARK, ETHEREUM_MARK, BITCOIN_MARK, NOSTR_MARK, LEDGER_MARK]
