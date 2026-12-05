// What the specs of a third-party Crypto and Address list share: a rig of sites that offer the fixture Crypto (`Test Nostr`), a Crypto
// that spells the wrong address, the fixture Address list and the fixture Account, a launch that has the built-in Account beside them,
// and the reads of what each host was asked.
import type { ElectronApplication, Page } from 'playwright'
import { PHRASE } from '../../src/wallet/btc/tests/psbt-fixtures.js'
import { closeElectron } from '../support/launch-electron.mjs'
import { findChrome } from '../support/smoke-helpers.mjs'
import { devGrant, grantRequest, manifestOf } from '../support/web3sites-kept-support.js'
import { launchPhase, ownedByPublisher, startRig } from '../web3/app-update-support.js'
import type { Rig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { testAccountSiteFiles } from '../apps/integrations/test-account/site.mjs'
import { testCryptoSiteFiles } from '../apps/integrations/crypto-fixture/site.mjs'
import { testListSiteFiles } from '../apps/integrations/list-fixture/site.mjs'
import { seam } from './channel-support.js'
import { KEYS_ORIGIN, KEYS_SITE } from './third-party-account-support.js'

export { KEYS_ORIGIN, KEYS_SITE, installFrom, verifies } from './third-party-account-support.js'
export type { InstallResult } from './third-party-account-support.js'

export const NOSTR_SITE = 'nostr.eth'
export const NOSTR_ORIGIN = `https://${NOSTR_SITE}`
export const NOSTR_ROW = `${NOSTR_ORIGIN}#nostr`
export const NOSTR_PRINCIPAL = `integration:${NOSTR_ORIGIN}#nostr`
/** A site whose Crypto spells the address of a key another way than the coin does: the install refuses it. */
export const BAD_SITE = 'badnostr.eth'
export const BAD_ORIGIN = `https://${BAD_SITE}`
export const LISTS_SITE = 'lists.eth'
export const LISTS_ORIGIN = `https://${LISTS_SITE}`
export const LIST_ROW = `${LISTS_ORIGIN}#addresses`
export const LIST_PRINCIPAL = `integration:${LISTS_ORIGIN}#addresses`
/** The row of the browser's own Crypto of Nostr, and of the Account that holds the test phrase. */
export const BUILT_IN_NOSTR = 'builtin:orivon-nostr'
export const BUILT_IN_ACCOUNT = 'builtin:orivon-mnemonic'

export interface CryptoRun {
  readonly app: ElectronApplication
  readonly chrome: Page
  readonly rig: Rig
  close: () => Promise<void>
}

/** The sites the rig serves: the Crypto, a Crypto that lies about the address, the Address list, and the Account a private window signs with. */
async function cryptoSites (): Promise<Record<string, Awaited<ReturnType<typeof withDeclaredTree>>>> {
  return {
    nostr: await withDeclaredTree(testCryptoSiteFiles()),
    bad: await withDeclaredTree(testCryptoSiteFiles({ behaviour: { wrongAddress: true } })),
    lists: await withDeclaredTree(testListSiteFiles()),
    keys: await withDeclaredTree(testAccountSiteFiles())
  }
}

/** The sites of the rig, served and waiting for a launch. */
export async function startCryptoSites (): Promise<Rig> {
  return await startRig(await cryptoSites(), {})
}

/** Starts the shell on `rig`, with the published test phrase in the built-in Account and loopback sites allowed. `reuse` is a profile kept by an earlier launch; `args` are extra command-line arguments, `--orivon-private` among them. */
export async function launchCryptoApp (rig: Rig, options: { readonly scheme?: 'light' | 'dark', readonly reuse?: string, readonly args?: readonly string[] } = {}): Promise<ElectronApplication> {
  const app = await launchPhase(rig, {
    names: { [NOSTR_SITE]: 'nostr', [BAD_SITE]: 'bad', [LISTS_SITE]: 'lists', [KEYS_SITE]: 'keys' },
    owners: ownedByPublisher(NOSTR_SITE, BAD_SITE, LISTS_SITE, KEYS_SITE),
    ...(options.scheme === undefined ? {} : { scheme: options.scheme }),
    ...(options.reuse === undefined ? {} : { reuse: options.reuse }),
    ...(options.args === undefined ? {} : { args: [...options.args] }),
    env: { ORIVON_DEV_ORIGINS: '1', ORIVON_TEST_WALLET_MNEMONIC: PHRASE }
  })
  try {
    for (const [origin, id] of [[NOSTR_ORIGIN, 'nostr'], [BAD_ORIGIN, 'bad'], [LISTS_ORIGIN, 'lists'], [KEYS_ORIGIN, 'keys']] as const) {
      await devGrant(app, grantRequest(origin, manifestOf(`app.orivon.integrations.crypto.${id}`, `Crypto ${id}`)))
    }
  } catch (error) {
    await closeElectron(app)
    throw error
  }
  return app
}

/** Launches the shell on a new rig. Nothing is installed yet. */
export async function launchCryptoRig (options: { readonly scheme?: 'light' | 'dark' } = {}): Promise<CryptoRun> {
  const rig = await startCryptoSites()
  let app: ElectronApplication
  try {
    app = await launchCryptoApp(rig, options)
  } catch (error) {
    await rig.close()
    throw error
  }
  return {
    app,
    chrome: findChrome(app),
    rig,
    close: async () => {
      await closeElectron(app)
      await rig.close()
    }
  }
}

/** What the host of the Crypto at `principal` was asked, as its own page reports it. */
export async function cryptoState (app: ElectronApplication, principal: string): Promise<{ calls: { addressFromKey: number, prepare: number, read: number, finish: number }, behaviour: Record<string, boolean> }> {
  const started = await seam<{ ok: boolean, reason?: string }>(app, 'start', principal)
  if (!started.ok) throw new Error(`the host did not start: ${JSON.stringify(started)}`)
  return await seam(app, 'call', principal, 'cryptoState')
}

/** What the host of the Address list at `principal` was asked. */
export async function listState (app: ElectronApplication, principal: string): Promise<{ calls: { describe: number, addresses: number } }> {
  const started = await seam<{ ok: boolean, reason?: string }>(app, 'start', principal)
  if (!started.ok) throw new Error(`the host did not start: ${JSON.stringify(started)}`)
  return await seam(app, 'call', principal, 'listState')
}

/** Makes the Crypto dishonest, or honest again. */
export async function misbehave (app: ElectronApplication, principal: string, change: { wrongAddress?: boolean, otherPath?: boolean, extraField?: boolean, noFacts?: boolean, chips?: boolean }): Promise<void> {
  await seam(app, 'start', principal)
  await seam(app, 'call', principal, 'cryptoBehaviour', change)
}
