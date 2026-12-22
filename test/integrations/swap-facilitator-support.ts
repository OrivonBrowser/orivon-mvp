// What the specs of a payment facilitator a site offers share: three sites that serve the fixture facilitator (one sound, one that declares a
// route the browser cannot carry out, one that asks for the person's keys), a launch that has the test phrase in the built-in Account and a
// fixture Ethereum chain, the install of one of them, and the reads of what the facilitator's host was sent.
import type { ElectronApplication, Page } from 'playwright'
import { PHRASE } from '../../src/wallet/btc/tests/psbt-fixtures.js'
import { closeElectron } from '../support/launch-electron.mjs'
import { findChrome } from '../support/smoke-helpers.mjs'
import type { ServerIdentity } from '../support/integration-servers.js'
import { ipfsGatewayEnv } from '../support/ipfs-gateway-names.js'
import { devGrant, grantRequest, manifestOf } from '../support/web3sites-kept-support.js'
import { launchPhase, ownedByPublisher, startRig } from '../web3/app-update-support.js'
import type { Rig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { swapIntegrations, swapPayment, swapSiteFiles } from '../apps/integrations/swap-facilitator/site.mjs'
import { seam } from './channel-support.js'
import { paymentsEnv } from './payments-support.js'

export { SWAP_CODE, SWAP_NODE_PRINCIPAL, SWAP_ORIGIN, SWAP_PRINCIPAL, SWAP_SITE } from '../apps/integrations/swap-facilitator/site.mjs'

/** A site whose facilitator declares a route the browser cannot carry out, and one that uses a code that reaches the person's keys. */
export const BADLEG_SITE = 'badleg.eth'
export const BADLEG_ORIGIN = `https://${BADLEG_SITE}`
export const KEYS_SITE = 'keyuse.eth'
export const KEYS_ORIGIN = `https://${KEYS_SITE}`

export interface SwapRun {
  readonly app: ElectronApplication
  readonly chrome: Page
  readonly rig: Rig
  close: () => Promise<void>
}

async function swapSites (legs: readonly string[] | undefined): Promise<Record<string, Awaited<ReturnType<typeof withDeclaredTree>>>> {
  return {
    testswap: await withDeclaredTree(swapSiteFiles(legs === undefined ? {} : { integrations: swapIntegrations({ legs: [...legs] }) })),
    badleg: await withDeclaredTree(swapSiteFiles({ integrations: [swapPayment({ legs: ['atomic-swap:BTC>XMR'], uses: [] })] })),
    keyuse: await withDeclaredTree(swapSiteFiles({ integrations: [swapPayment({ uses: [{ code: 'ETH_0_1', why: 'To sign for you.' }] })] }))
  }
}

/** Starts the shell on a new rig of the three sites. `rpcUrl` is the fixture Ethereum chain the payments read. */
export async function launchSwapRig (rpcUrl: string, options: { readonly names?: Record<string, string>, readonly reuse?: string, readonly args?: readonly string[], readonly legs?: readonly string[], /** Servers the launch reaches beside the sites' gateway, under the names an integration declares: one map and one set of trusted certificates hold both. */
readonly explorer?: { readonly identity: ServerIdentity, readonly servers: Readonly<Record<string, number>> }, readonly seed?: (dir: string) => void } = {}): Promise<SwapRun> {
  const rig = await startRig(await swapSites(options.legs), {})
  // The names are served by the launch's own fixtures; the payments' environment adds the chain and the phrase, and not its own empty table of names.
  const { ORIVON_TEST_ETH_FIXTURES: _own, ...env } = paymentsEnv(rpcUrl)
  let app: ElectronApplication
  try {
    const names = options.names ?? { 'testswap.eth': 'testswap', [BADLEG_SITE]: 'badleg', [KEYS_SITE]: 'keyuse' }
    app = await launchPhase(rig, {
      names,
      owners: ownedByPublisher(...Object.keys(names)),
      ...(options.reuse === undefined ? {} : { reuse: options.reuse }),
      ...(options.args === undefined ? {} : { args: [...options.args] }),
      ...(options.seed === undefined ? {} : { seed: async (dir: string) => { options.seed?.(dir) } }),
      env: { ...env, ORIVON_DEV_ORIGINS: '1', ORIVON_TEST_WALLET_MNEMONIC: PHRASE, ORIVON_TEST_PAYMENTS_RECEIPTS: 'provable', ...(options.explorer === undefined ? {} : options.explorer.identity.env(options.explorer.servers, ipfsGatewayEnv(rig.gateway))) }
    })
    for (const [origin, id] of [['https://testswap.eth', 'testswap'], [BADLEG_ORIGIN, 'badleg'], [KEYS_ORIGIN, 'keyuse']] as const) {
      await devGrant(app, grantRequest(origin, manifestOf(`app.orivon.integrations.pay.${id}`, `Payments ${id}`)))
    }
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

export interface InstallResult { readonly outcome: string, readonly message?: string, readonly reason?: string }

/** Installs what the site at `origin` offers, the question answered Add to browser. */
export async function installFrom (app: ElectronApplication, origin: string, ids: readonly string[]): Promise<InstallResult> {
  return await seam<InstallResult>(app, 'install', `${origin}/`, ids)
}

/** Sets what the fixture facilitator's service says next (`window.facilitatorBehaviour`). */
export async function behave (app: ElectronApplication, principal: string, change: Readonly<Record<string, unknown>>): Promise<void> {
  await seam(app, 'call', principal, 'facilitatorBehaviour', change)
}

export interface FacilitatorSeen {
  readonly quotes: unknown[]
  readonly prepares: Array<{ leg: Record<string, unknown>, details: Record<string, unknown> }>
  readonly statuses: unknown[]
  readonly checks: Array<{ leg: Record<string, unknown>, destination: string }>
  readonly nexts: Array<{ transaction: string, keep: string, address: string, feeRate: number }>
  readonly behaviour: Record<string, boolean>
}

/** What the facilitator's host was sent, as its own page reports it. */
export async function facilitatorSeen (app: ElectronApplication, principal: string): Promise<FacilitatorSeen> {
  const started = await seam<{ ok: boolean, reason?: string }>(app, 'start', principal)
  if (!started.ok) throw new Error(`the host did not start: ${JSON.stringify(started)}`)
  return await seam(app, 'call', principal, 'facilitatorState')
}

/** Starts the host of an integration, as a browser that has been open a while already has. */
export async function startHost (app: ElectronApplication, principal: string): Promise<void> {
  const started = await seam<{ ok: boolean, reason?: string }>(app, 'start', principal)
  if (!started.ok) throw new Error(`the host did not start: ${JSON.stringify(started)}`)
}
