// What the specs that need a Bitcoin Crypto of a site share: the site that offers the fixture Crypto (`test/apps/integrations/btc-crypto-fixture/`), its install, the Replace that makes it the Crypto
// every Bitcoin call of the browser goes through, the reads of what its host was asked, and the keys of the fixture Account's device (`test/apps/integrations/test-account/`) for Bitcoin: the
// Account holds none, so a spec gives it the public keys it serves and plays the device that signs a payment. The Crypto is installed beside the one the build carries, which stays installed and idle.
import { hex } from '@scure/base'
import type { ElectronApplication, Page } from 'playwright'
import { expect } from 'vitest'
import { testBtcCryptoSiteFiles } from '../apps/integrations/btc-crypto-fixture/site.mjs'
import { BIP84, MASTER_FINGERPRINT, buildPsbt, ownAddress, ownScript, privateKeyAt, publicKeyAt } from '../../src/wallet/btc/tests/psbt-fixtures.js'
import { signBtcPayload } from '../../src/wallet/sign-payloads/btc.js'
import { openIntegrations } from '../support/integrations-page-support.js'
import { answerQuestion, waitQuestion } from '../support/question-support.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { activeTabId, closeSiteTab } from '../support/web3site-data-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { seam } from './channel-support.js'

export const BTC_CRYPTO_SITE = 'btccrypto.eth'
export const BTC_CRYPTO_ORIGIN = `https://${BTC_CRYPTO_SITE}`
export const BTC_CRYPTO_ROW = `${BTC_CRYPTO_ORIGIN}#btc`
export const BTC_CRYPTO_PRINCIPAL = `integration:${BTC_CRYPTO_ORIGIN}#btc`
export const BTC_CRYPTO_NAME = 'Test Bitcoin'
/** What the sheet says of the Crypto that read a request, as an installed one: "Read by <name>, <level>". */
export const BTC_CRYPTO_READ_BY = `Read by ${BTC_CRYPTO_NAME}`

/** The first receive address of the device and the first change address, as the fixture Account is given them (the published BIP-39 test phrase's keys). */
export const BTC_RECEIVE_PATH = BIP84(0)
export const BTC_CHANGE_PATH = BIP84(0, 1)
/** The address the fixture Account gives for the first receive key, spelled as the fixture Crypto spells it. */
export const FIXTURE_BTC_ADDRESS = ownAddress(BTC_RECEIVE_PATH, 'p2wpkh')
/** The address of the change key. */
export const FIXTURE_BTC_CHANGE = ownAddress(BTC_CHANGE_PATH, 'p2wpkh')
/** A script nobody here holds a key of, which a payment of a spec pays. */
export const OUTSIDE_SCRIPT = Uint8Array.of(0, 20, ...new Uint8Array(20).fill(0x11))

/** What the host of the fixture Crypto says it was asked, and how it behaves. */
export interface BtcCryptoState {
  readonly calls: { readonly addressFromKey: number, readonly prepare: number, readonly read: number, readonly finish: number }
  /** The name of each call `prepare` was handed, in order. */
  readonly prepared: readonly string[]
  readonly behaviour: Record<string, boolean>
}

/** The files of the site that offers the fixture Crypto, with its tree declared as a site's is. */
export async function btcCryptoSite (options: Parameters<typeof testBtcCryptoSiteFiles>[0] = {}): Promise<Awaited<ReturnType<typeof withDeclaredTree>>> {
  return await withDeclaredTree(testBtcCryptoSiteFiles(options))
}

/** What the host of the fixture Crypto was asked, as its own page reports it. */
export async function btcCryptoState (app: ElectronApplication): Promise<BtcCryptoState> {
  const started = await seam<{ ok: boolean, reason?: string }>(app, 'start', BTC_CRYPTO_PRINCIPAL)
  if (!started.ok) throw new Error(`the host did not start: ${JSON.stringify(started)}`)
  return await seam(app, 'call', BTC_CRYPTO_PRINCIPAL, 'cryptoState')
}

/** Makes the fixture Crypto dishonest or unable to read (`wrongAddress`, `otherPath`, `extraField`, `noFacts`, `chips`), or honest again. */
export async function misbehaveBtcCrypto (app: ElectronApplication, change: Record<string, boolean>): Promise<void> {
  await seam(app, 'start', BTC_CRYPTO_PRINCIPAL)
  await seam(app, 'call', BTC_CRYPTO_PRINCIPAL, 'cryptoBehaviour', change)
}

const CRYPTO_PAGE = '.type-title:text-is("Crypto")'

/**
 * Installs the fixture Crypto from its site (the rig was launched with `btcCrypto`) and makes it the Crypto that answers Bitcoin, as a person does on Integrations > Crypto: Make default, then
 * Replace. It is done before any site is connected, so the browser has no address to keep. The Crypto the build carries stays installed and idle.
 */
export async function installBtcCrypto (app: ElectronApplication, chrome: Page): Promise<void> {
  const installed = await seam<{ outcome: string }>(app, 'install', `${BTC_CRYPTO_ORIGIN}/`, ['btc'])
  expect(installed.outcome, JSON.stringify(installed)).toBe('installed')
  const page = await openIntegrations(app, chrome, '/type/crypto')
  await page.waitForSelector(CRYPTO_PAGE)
  await page.reload()
  await page.waitForSelector(CRYPTO_PAGE)
  const tab = await activeTabId(chrome)
  try {
    const row = page.locator('section.group', { has: page.locator('h3.group-head', { hasText: /BTC_0_1$/ }) }).locator('.irow', { hasText: BTC_CRYPTO_NAME })
    await row.getByRole('button', { name: `Make ${BTC_CRYPTO_NAME} the default` }).click()
    const panel = await waitQuestion(app)
    await panel.waitForSelector('.q:not(.arming)')
    await answerQuestion(app, 'Replace')
    expect(await waitFor(async () => (await row.locator('.default-badge').count()) === 1), 'the fixture Bitcoin Crypto was made the default').toBe(true)
  } finally {
    await closeSiteTab(app, chrome, tab, 'orivon://settings')
  }
}

/** One request the host of the Account was asked to sign, as its page reports it. */
export interface BtcAskedToSign { readonly path: string, readonly payloadType: string, readonly payload: string, readonly context: Record<string, string>, readonly ownIndexes: number[] | null }

/** Gives the host of the Account the keys it serves for Bitcoin: the device's public keys at the first receive path and the first change path. */
export async function giveBitcoinKeys (app: ElectronApplication, principal: string): Promise<void> {
  await seam(app, 'start', principal)
  await seam(app, 'call', principal, 'accountBitcoin', { keys: { [BTC_RECEIVE_PATH]: hex.encode(publicKeyAt(BTC_RECEIVE_PATH)), [BTC_CHANGE_PATH]: hex.encode(publicKeyAt(BTC_CHANGE_PATH)) } })
}

/** What the host of `principal` was asked to sign for Bitcoin, in order. */
export async function btcAsked (app: ElectronApplication, principal: string): Promise<BtcAskedToSign[]> {
  return (await seam<{ bitcoin: { asked: BtcAskedToSign[] } }>(app, 'call', principal, 'accountState')).bitcoin.asked
}

/** What the device signs for `request`: the transaction in its payload with the signature of every input of its own, or the signature of a message, as the browser's own signer makes it. */
export function btcDeviceSigns (request: Pick<BtcAskedToSign, 'path' | 'payloadType' | 'payload' | 'context'>, scheme = 'secp256k1-ecdsa'): Uint8Array {
  const outcome = signBtcPayload({ scheme, path: request.path, payloadType: request.payloadType, payload: hex.decode(request.payload), context: request.context }, { fingerprint: MASTER_FINGERPRINT, privateKeyAt })
  if (!outcome.ok) throw new Error(`the device could not sign: ${outcome.reason}`)
  return outcome.signature
}

/** Plays the device for the request the host is asked next after the `since` it had been asked before: waits for it, signs it as the device would and answers. Returns the request. */
export async function btcDeviceSignsOne (app: ElectronApplication, principal: string, since: number): Promise<BtcAskedToSign> {
  const seen = await waitFor(async () => (await btcAsked(app, principal)).length > since, 30_000)
  const asked = (await btcAsked(app, principal))[since]
  if (!seen || asked === undefined) throw new Error('the Account was never asked for a Bitcoin signature')
  await seam(app, 'call', principal, 'accountBitcoin', { answer: hex.encode(btcDeviceSigns(asked)) })
  return asked
}

/** A payment of 90,000 sats to `OUTSIDE_SCRIPT` out of a coin of 100,000 at the receive key, with 9,000 coming back to the change key and the previous transaction attached, as a PSBT. */
export function btcPayment (): Uint8Array {
  return buildPsbt(
    [{ script: ownScript(BTC_RECEIVE_PATH, 'p2wpkh'), amount: 100_000n, path: BTC_RECEIVE_PATH, fingerprint: MASTER_FINGERPRINT, proof: true }],
    [{ script: OUTSIDE_SCRIPT, amount: 90_000n }, { script: ownScript(BTC_CHANGE_PATH, 'p2wpkh'), amount: 9_000n, path: BTC_CHANGE_PATH }]
  ).bytes
}
