// What the specs of the wallet's core promises share when they run on fixtures and not on the wallet package: a shell whose only Account is the fixture Account of
// test/apps/integrations/test-account/ (it holds no key: the spec gives it the public key of a device) and whose Ethereum Crypto is the fixture Crypto of a site
// (test/apps/integrations/eth-crypto-fixture/), both installed before any site connects. The built-in Account holds no account, so no question draws a picker and
// the one Account that answers is the fixture's.
import { getAddress } from 'viem'
import { expect } from 'vitest'
import { stubNativeDialogs } from '../support/question-support.js'
import { ethCryptoState, installEthCrypto } from './eth-crypto-support.js'
import { DEVICE_ADDRESS, giveDeviceKey } from './third-party-account-series-support.js'
import { FIXTURE_ACCOUNT_NAME, WAIT_ORIGIN, WAIT_PRINCIPAL, WAIT_SITE, installFrom, launchAccountRig } from './third-party-account-support.js'
import type { AccountRun, AccountLaunch } from './third-party-account-support.js'

/** The address the fixture Account gives for the first address of its device's key, spelled as the fixture Crypto spells it (EIP-55). */
export const FIXTURE_ADDRESS = getAddress(DEVICE_ADDRESS)
/** How the browser names the one account of the fixture Account in a line of its own (a question's line, a popover's header): its label, and where the Account comes from. */
export const FIXTURE_ACCOUNT_LINE = `${FIXTURE_ACCOUNT_NAME} from ${WAIT_SITE}`
/** The principal the host of the fixture Account answers as. */
export const FIXTURE_ACCOUNT_PRINCIPAL = WAIT_PRINCIPAL

/**
 * Starts the shell with the fixture Account and the fixture Ethereum Crypto installed, the Crypto made the one that answers Ethereum, and no account in the built-in Account.
 * `close` ends the shell and every site the rig serves.
 */
export async function launchFixtureWallet (options: Pick<AccountLaunch, 'scheme' | 'env' | 'seed'> = {}): Promise<AccountRun> {
  const launched = await launchAccountRig({ ...options, ethCrypto: true, noBuildAccount: true })
  try {
    await stubNativeDialogs(launched.app)
    const installed = await installFrom(launched.app, WAIT_ORIGIN, ['keys'])
    expect(installed.outcome, JSON.stringify(installed)).toBe('installed')
    // The wallet holds an Account to the key it answered first for a path, so the key the device has is given before anything reads it.
    await giveDeviceKey(launched.app, WAIT_PRINCIPAL)
    await installEthCrypto(launched.app, launched.chrome)
    expect((await ethCryptoState(launched.app)).behaviour, 'the installed Crypto answers, honestly').toMatchObject({ wrongAddress: false })
    return launched
  } catch (error) {
    await launched.close().catch(() => {})
    throw error
  }
}
