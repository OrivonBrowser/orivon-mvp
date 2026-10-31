// What the specs of a third-party Account share: a rig of sites that offer the fixture Account, a launch that has the built-in Account
// beside it, the install of one of the sites, and the reads of what the Account's host did.
import type { ElectronApplication, Page } from 'playwright'
import { hex } from '@scure/base'
import { schnorr } from '@noble/curves/secp256k1'
import { PHRASE } from '../../src/wallet/btc/tests/psbt-fixtures.js'
import { closeElectron } from '../support/launch-electron.mjs'
import { findChrome } from '../support/smoke-helpers.mjs'
import { devGrant, grantRequest, manifestOf } from '../support/web3sites-kept-support.js'
import { launchPhase, startRig } from '../web3/app-update-support.js'
import type { Rig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { testAccountSiteFiles, testNode } from '../apps/integrations/test-account/site.mjs'
import { seam } from './channel-support.js'

export const KEYS_SITE = 'keys.eth'
export const KEYS_ORIGIN = `https://${KEYS_SITE}`
export const KEYS_PRINCIPAL = `integration:${KEYS_ORIGIN}#keys`
export const KEYS_PANEL = `${KEYS_ORIGIN}/panel.html`
/** A site that offers the Account and a network node, to see that the two share nothing. */
export const PAIR_SITE = 'pair.eth'
export const PAIR_ORIGIN = `https://${PAIR_SITE}`
export const PAIR_ACCOUNT = `integration:${PAIR_ORIGIN}#keys`
export const PAIR_NODE = `integration:${PAIR_ORIGIN}#node`
/** A site whose Account keeps its keys here and also asks for a code: the install refuses it. */
export const GREEDY_SITE = 'greedy.eth'
export const GREEDY_ORIGIN = `https://${GREEDY_SITE}`

export interface AccountRun {
  readonly app: ElectronApplication
  readonly chrome: Page
  readonly rig: Rig
  close: () => Promise<void>
}

/** Launches the shell on the rig, with the published test phrase in the built-in Account and loopback sites allowed. Nothing is installed yet. */
export async function launchAccountRig (options: { readonly scheme?: 'light' | 'dark' } = {}): Promise<AccountRun> {
  const rig = await startRig({
    keys: await withDeclaredTree(testAccountSiteFiles()),
    pair: await withDeclaredTree(testAccountSiteFiles({ others: [testNode()] })),
    greedy: await withDeclaredTree(testAccountSiteFiles({ uses: [{ code: 'BTC_NET_0_1_READONLY', why: 'To look at the chain.' }] }))
  }, {})
  let app: ElectronApplication | undefined
  try {
    app = await launchPhase(rig, {
      names: { [KEYS_SITE]: 'keys', [PAIR_SITE]: 'pair', [GREEDY_SITE]: 'greedy' },
      ...(options.scheme === undefined ? {} : { scheme: options.scheme }),
      env: { ORIVON_DEV_ORIGINS: '1', ORIVON_TEST_WALLET_MNEMONIC: PHRASE }
    })
    for (const [origin, id] of [[KEYS_ORIGIN, 'keys'], [PAIR_ORIGIN, 'pair'], [GREEDY_ORIGIN, 'greedy']] as const) {
      await devGrant(app, grantRequest(origin, manifestOf(`app.orivon.integrations.accounts.${id}`, `Accounts ${id}`)))
    }
  } catch (error) {
    if (app !== undefined) await closeElectron(app)
    await rig.close()
    throw error
  }
  const running = app
  return {
    app: running,
    chrome: findChrome(running),
    rig,
    close: async () => {
      await closeElectron(running)
      await rig.close()
    }
  }
}

export interface InstallResult { readonly outcome: string, readonly message?: string, readonly reason?: string }

/** Installs what the site at `origin` offers, the question answered Add to browser. */
export async function installFrom (app: ElectronApplication, origin: string, ids: readonly string[]): Promise<InstallResult> {
  return await seam<InstallResult>(app, 'install', `${origin}/`, ids)
}

/** What the host of `principal` did, as its own page reports it. */
export async function accountState (app: ElectronApplication, principal: string): Promise<{ keyReads: number, operations: Array<{ path: string, kind: number }>, heardOn?: unknown, stored: Record<string, string> }> {
  const started = await seam<{ ok: boolean, reason?: string }>(app, 'start', principal)
  if (!started.ok) throw new Error(`the host did not start: ${JSON.stringify(started)}`)
  return await seam(app, 'call', principal, 'accountState')
}

/** Makes the Account lie about what it signs or which key it holds. */
export async function misbehave (app: ElectronApplication, principal: string, change: { lieAboutSignature?: boolean, otherKeyEveryRead?: boolean }): Promise<void> {
  await seam(app, 'start', principal)
  await seam(app, 'call', principal, 'accountBehaviour', change)
}

/** Whether `signature` of the event `id` verifies under the x-only key `pubkey`, all as the hex a page was given. */
export function verifies (signature: string, id: string, pubkey: string): boolean {
  try {
    return schnorr.verify(hex.decode(signature), hex.decode(id), hex.decode(pubkey))
  } catch {
    return false
  }
}
