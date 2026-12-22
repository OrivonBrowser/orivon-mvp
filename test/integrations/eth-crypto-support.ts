// What the specs that need an Ethereum Crypto of a site share: the site that offers the fixture Crypto (`test/apps/integrations/eth-crypto-fixture/`), its install, the Replace that makes it the Crypto
// every Ethereum call of the browser goes through, and the reads of what its host was asked. The Crypto is installed beside the one the build carries, which stays installed and idle.
import type { ElectronApplication, Page } from 'playwright'
import { testEthCryptoSiteFiles } from '../apps/integrations/eth-crypto-fixture/site.mjs'
import { readByLine } from '../support/confirm-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { fixtureDoors } from './fixture-doors.js'
import { installSiteCrypto, misbehaveSiteCrypto, siteCryptoState } from './site-crypto-support.js'

export const ETH_CRYPTO_SITE = 'ethcrypto.eth'
export const ETH_CRYPTO_ORIGIN = `https://${ETH_CRYPTO_SITE}`
export const ETH_CRYPTO_ROW = `${ETH_CRYPTO_ORIGIN}#eth`
export const ETH_CRYPTO_PRINCIPAL = `integration:${ETH_CRYPTO_ORIGIN}#eth`
export const ETH_CRYPTO_NAME = 'Test Ethereum'
/** The line of a sheet that names the fixture Crypto as the one that read the request: "Read by <name>, <level>". */
export const ETH_CRYPTO_READ_BY = readByLine(ETH_CRYPTO_NAME)

/** What the host of the fixture Crypto says it was asked, and how it behaves. */
export interface EthCryptoState {
  readonly calls: { readonly addressFromKey: number, readonly prepare: number, readonly read: number, readonly finish: number }
  /** The name of each call `prepare` was handed, in order. */
  readonly prepared: readonly string[]
  /** The function of the node's handle each read of the chain used, in order. */
  readonly reads: readonly string[]
  readonly behaviour: Record<string, boolean>
}

/** The files of the site that offers the fixture Crypto, with its tree declared as a site's is. */
export async function ethCryptoSite (options: Parameters<typeof testEthCryptoSiteFiles>[0] = {}): Promise<Awaited<ReturnType<typeof withDeclaredTree>>> {
  return await withDeclaredTree(testEthCryptoSiteFiles({ ...await fixtureDoors('ethereum'), ...options }))
}

/** What the host of the fixture Crypto was asked, as its own page reports it. */
export async function ethCryptoState (app: ElectronApplication): Promise<EthCryptoState> {
  return await siteCryptoState(app, ETH_CRYPTO_PRINCIPAL)
}

/** Makes the fixture Crypto dishonest or unable to read (`wrongAddress`, `otherPath`, `extraField`, `noFacts`, `chips`), or honest again. */
export async function misbehaveEthCrypto (app: ElectronApplication, change: Record<string, boolean>): Promise<void> {
  await misbehaveSiteCrypto(app, ETH_CRYPTO_PRINCIPAL, change)
}

/**
 * Installs the fixture Crypto from its site (the rig was launched with `ethCrypto`) and makes it the Crypto that answers Ethereum, as a person does on Integrations > Crypto: Make default, then
 * Replace. It is done before any site is connected, so the browser has no address to keep.
 */
export async function installEthCrypto (app: ElectronApplication, chrome: Page): Promise<void> {
  await installSiteCrypto(app, chrome, { origin: ETH_CRYPTO_ORIGIN, id: 'eth', name: ETH_CRYPTO_NAME, code: 'ETH_0_1' })
}
