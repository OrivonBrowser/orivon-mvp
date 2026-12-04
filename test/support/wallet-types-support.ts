// What a spec of the wallet's three types in orivon://settings/integrations starts a profile with: an Account a site offers, a rival for the
// built-in Bitcoin rules, and the registry as it stands after the browser has started once.
import type { Integration } from '../../src/contracts/index.js'
import { cryptoSource } from '../../src/main/wallet/builtins.js'
import { ACCOUNT_DECLARATION_ID } from '../../src/packages/wallet/integration/declaration.js'
import { WALLET_PACKET } from '../../src/packages/wallet/main/index.js'
import { installedRow, seedInstalled } from './integrations-page-support.js'
import { packetRowId } from './preinstalled-packets.js'

/** An Account a site offers, whose keys sit on a device. */
export const LEDGER: Integration = {
  type: 'account', id: 'ledger', name: 'Ledger Nano',
  descriptors: [{ algorithm: { mode: 'asymmetric', scheme: 'secp256k1', capabilities: ['sign'] }, key: { keyList: ["m/44'/60'/0'/0/{0-*}"], held: 'device' }, context: { maxPayloadSize: 1024 } }]
}

/** A rival for the built-in Bitcoin rules, installed beside it. */
export const OTHER_BITCOIN: Integration = { type: 'crypto', id: 'other-bitcoin', name: 'Other Bitcoin', codes: ['BTC_0_1'] }

/** A profile that started once, so the built-ins stand first in their groups, with the Account and the Crypto installed after them. */
export const seedRivals = (dir: string): void => {
  seedInstalled(dir, [installedRow(LEDGER, 'account'), installedRow(OTHER_BITCOIN, 'BTC_0_1')], [], cryptoSource())
}

/** The id of the row the build's wallet packet adds for its Account, read from the packet's listing. */
export const WALLET_ACCOUNT_ROW = packetRowId(WALLET_PACKET, ACCOUNT_DECLARATION_ID)

/** The profile of a person whose registry holds the pre-installed wallet's Account row, with its private-windows answer as given. */
export const seedAccountRow = (privateWindows: boolean) => (dir: string): void => {
  seedInstalled(dir, [], privateWindows ? [WALLET_ACCOUNT_ROW] : [], [])
}
