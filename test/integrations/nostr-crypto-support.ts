// What the specs that need a Nostr Crypto of a site share: the site that offers the fixture Crypto (`test/apps/integrations/crypto-fixture/`), its install, the Replace that makes it the Crypto
// every Nostr call of the browser goes through, and the reads of what its host was asked. The Crypto is installed beside the one the build carries, which stays installed and idle.
import type { ElectronApplication, Page } from 'playwright'
import { TEST_DOOR, testCryptoSiteFiles } from '../apps/integrations/crypto-fixture/site.mjs'
import { readByLine } from '../support/confirm-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { fixtureDoors } from './fixture-doors.js'
import { installSiteCrypto, misbehaveSiteCrypto, siteCryptoState } from './site-crypto-support.js'

export const NOSTR_CRYPTO_SITE = 'nostrcrypto.eth'
export const NOSTR_CRYPTO_ORIGIN = `https://${NOSTR_CRYPTO_SITE}`
export const NOSTR_CRYPTO_PRINCIPAL = `integration:${NOSTR_CRYPTO_ORIGIN}#nostr`
export const NOSTR_CRYPTO_NAME = 'Test Nostr'
/** The line of a sheet that names the fixture Crypto as the one that read the request: "Read by <name>, <level>". */
export const NOSTR_CRYPTO_READ_BY = readByLine(NOSTR_CRYPTO_NAME)

/** What the host of the fixture Crypto says it was asked, and how it behaves. */
export interface NostrCryptoState {
  readonly calls: { readonly addressFromKey: number, readonly prepare: number, readonly read: number, readonly finish: number }
  /** How many calls of `page` the door `TestProviders.CoinProvider` was given, and the bytes of each request `read` was handed, as hex. */
  readonly pageCalls: number
  readonly readPayloads: readonly string[]
  readonly behaviour: Record<string, boolean | number>
}

/** Makes the fixture Crypto dishonest, late or unable to read, or honest again (`files/crypto.js` says each). */
export async function misbehaveNostrCrypto (app: ElectronApplication, change: Record<string, boolean | number>): Promise<void> {
  await misbehaveSiteCrypto(app, NOSTR_CRYPTO_PRINCIPAL, change)
}

/** The files of the site that offers the fixture Crypto, with its tree declared as a site's is. Its pages' `window.nostr` is answered by it; `testDoor` adds the door `TestProviders.CoinProvider`. */
export async function nostrCryptoSite (options: Parameters<typeof testCryptoSiteFiles>[0] & { testDoor?: boolean } = {}): Promise<Awaited<ReturnType<typeof withDeclaredTree>>> {
  const { testDoor = false, ...rest } = options
  const doors = await fixtureDoors('nostr')
  return await withDeclaredTree(testCryptoSiteFiles({ ...doors, page: testDoor ? [...doors.page, TEST_DOOR] : doors.page, ...rest }))
}

/** What the host of the fixture Crypto was asked, as its own page reports it. */
export async function nostrCryptoState (app: ElectronApplication): Promise<NostrCryptoState> {
  return await siteCryptoState(app, NOSTR_CRYPTO_PRINCIPAL)
}

/**
 * Installs the fixture Crypto from its site (the rig was launched with `nostrCrypto`) and makes it the Crypto that answers Nostr, as a person does on Integrations > Crypto: Make default, then
 * Replace. It is done before any site is connected, so the browser has no key to keep.
 */
export async function installNostrCrypto (app: ElectronApplication, chrome: Page): Promise<void> {
  await installSiteCrypto(app, chrome, { origin: NOSTR_CRYPTO_ORIGIN, id: 'nostr', name: NOSTR_CRYPTO_NAME, code: 'NOSTR_0_1' })
}
