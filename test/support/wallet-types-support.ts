// What a spec of the wallet's three types in orivon://integrations starts a profile with: an Account a site offers, a rival for the
// built-in Bitcoin rules, and the registry as it stands after the browser has started once.
import type { ElectronApplication } from 'playwright'
import type { Integration } from '../../src/contracts/index.js'
import { accountSource, cryptoSource } from '../../src/main/wallet/builtins.js'
import { installedRow, seedInstalled } from './integrations-page-support.js'
import { waitFor } from './smoke-helpers.mjs'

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

/** The profile of a person whose builtins.json lists the built-in Account, with its private-windows answer as given. */
export const seedAccountRow = (privateWindows: boolean) => (dir: string): void => {
  seedInstalled(dir, [], privateWindows ? ['builtin:orivon-mnemonic'] : [], accountSource())
}

/** Waits until the bubble that names the link under the pointer is gone, so a screenshot taken after a click on a link shows none. */
export const linkBubbleGone = async (app: ElectronApplication): Promise<boolean> =>
  await waitFor(async () => !(await app.evaluate(({ BaseWindow }) => (BaseWindow.getAllWindows()[0]?.contentView.children ?? []).some((child) =>
    (child as unknown as { webContents?: { getURL: () => string } }).webContents?.getURL().includes('overlay=link-status') === true && child.getVisible()))))
