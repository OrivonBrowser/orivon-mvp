// What a spec of the wallet's three types in orivon://settings/integrations starts a profile with: an Account a site offers, a rival for the
// built-in Bitcoin rules, and the registry as it stands after the browser has started once.
import type { Integration } from '../../src/contracts/index.js'
import { accountSource, cryptoSource } from '../../src/main/wallet/builtins.js'
import { WALLET_ADDRESS } from '../../src/packages/wallet/integration/declaration.js'
import { WALLET_LISTS, listDeclaration } from '../../src/packages/wallet/integration/lists.js'
import { installedRow, seedInstalled } from './integrations-page-support.js'

/** An Account a site offers, whose keys sit on a device. */
export const LEDGER: Integration = {
  type: 'account', id: 'ledger', name: 'Ledger Nano',
  descriptors: [{ algorithm: { mode: 'asymmetric', scheme: 'secp256k1', capabilities: ['sign'] }, key: { keyList: ["m/44'/60'/0'/0/{0-*}"], held: 'device' }, context: { maxPayloadSize: 1024 } }]
}

/** A rival for the built-in Bitcoin rules, installed beside it. */
export const OTHER_BITCOIN: Integration = { type: 'crypto', id: 'other-bitcoin', name: 'Other Bitcoin', codes: ['BTC_0_1'] }

/** A profile that started once, so the built-ins stand first in their groups, with the Account and the Crypto installed after them. */
export const seedRivals = (dir: string): void => {
  seedInstalled(dir, [installedRow(LEDGER, 'account'), installedRow(OTHER_BITCOIN, 'BTC_0_1')], [], [...accountSource(), ...cryptoSource()])
}

/** The wallet's Address lists as a normal start adds them: installed from the wallet's site, allowed in private windows, which no private start adds. */
const listRows = WALLET_LISTS.map((list) => installedRow(listDeclaration(list), list.code, `https://${WALLET_ADDRESS}`))
const listIds = WALLET_LISTS.map((list) => `https://${WALLET_ADDRESS}#${list.id}`)

/** The profile of a person whose builtins.json lists the built-in Account, with its private-windows answer as given, and whose Address lists were added by an earlier start. */
export const seedAccountRow = (privateWindows: boolean) => (dir: string): void => {
  seedInstalled(dir, listRows, [...(privateWindows ? ['builtin:orivon-mnemonic'] : []), ...listIds], accountSource())
}
