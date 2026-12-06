// What the specs of the wallet package share: the packet as the build makes it, listed through the test build's variable the way a build lists its own, a launch that adds it at the first
// start and gives its host `secrets` (the grant the install will give once capability rows are granted at install), the Account's answers as the standards router reads them, a loopback site
// that signs with it, and a scan of a profile for a recovery phrase in the clear.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { expect } from 'vitest'
import { builtPackets } from '../../scripts/build/bundles/preinstalled-sites-bundle.js'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import type { Manifest } from '../../src/contracts/index.js'
import { WALLET_PACKET } from '../../src/packages/wallet/main/index.js'
import { grantApp } from '../app-behaviours/app-behaviour-support.js'
import { confirmGone, waitConfirm } from '../support/confirm-support.js'
import { openIntegrations, rowNamed } from '../support/integrations-page-support.js'
import { closeElectron } from '../support/launch-electron.mjs'
import { answerQuestion, waitQuestion } from '../support/question-support.js'
import { visit } from '../support/qa-helpers.js'
import { findChrome, waitFor } from '../support/smoke-helpers.mjs'
import { manifestOf } from '../support/web3sites-kept-support.js'
import { launchPhase, profileOf, startRig } from '../web3/app-update-support.js'
import type { Rig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { runCode } from './code-support.js'
import type { AppServer, CodeRun } from './code-support.js'
import { seam, seamRaw } from './channel-support.js'
import { waitForPageAt, windowViews } from './panel-support.js'
import { writeListing } from './preinstalled-support.js'
import type { Listing } from './preinstalled-support.js'
import { registerBareSite, startAppServer } from './use-support.js'

export const WALLET_ORIGIN = `https://${WALLET_PACKET.address}`
export const WALLET_PANEL_URL = `${WALLET_ORIGIN}/panel.html`
/** The id of the Account's row in the registry, and the principal its host and its panel are answered as. */
export const WALLET_ROW = `${WALLET_ORIGIN}#account`
export const WALLET_PRINCIPAL = integrationPrincipal(WALLET_ORIGIN, 'account') ?? ''
export const WALLET_PACKAGE = 'orivon.wallet'
/** The name the Account is listed under, and the name of the one account its first run makes. */
export const WALLET_NAME = 'Orivon Wallet'
export const MAIN_ACCOUNT = 'Main account'
/** The test phrase whose keys are published (the Hardhat default). */
export const PHRASE = 'test test test test test test test test test test test junk'

const NOSTR = 'NOSTR_0_1'
const GROUPS = ['public-key', 'sign']
const OWNER = WALLET_PACKET.publisher.kind === 'owner' ? WALLET_PACKET.publisher.owner : ''

/** The wallet packet as the build makes it, listed the way a build lists a packet, and the rig that serves its files under its name. */
export interface WalletSetup {
  readonly rig: Rig
  readonly listing: Listing
  close: () => Promise<void>
}

export async function startWalletSetup (): Promise<WalletSetup> {
  const [built, ...rest] = await builtPackets(process.cwd(), { packets: [WALLET_PACKET], sites: [] })
  if (built === undefined || rest.length > 0) throw new Error('the build did not make exactly the wallet packet')
  const text = Object.fromEntries([...built.files].map(([path, bytes]) => [path.slice(1), new TextDecoder().decode(bytes)]))
  const listing = writeListing([], [built])
  const rig = await startRig({ wallet: await withDeclaredTree(text) }, {})
  return { rig, listing, close: async () => { await rig.close(); listing.dispose() } }
}

export interface WalletOptions {
  /** The test build's stand-in for the OS keyring: with it, `secrets` can seal. */
  readonly keyring: boolean
  /** A profile kept by an earlier launch. */
  readonly reuse?: string
  /** More of the launch's environment, such as the fixtures a chain is read from; it never holds the test phrase, which this launch leaves out. */
  readonly env?: Record<string, string>
  /** The colour scheme of a launch that is a visual state. */
  readonly scheme?: 'light' | 'dark'
}

export interface WalletRun {
  readonly app: ElectronApplication
  readonly chrome: Page
  readonly userData: string
}

/**
 * Starts the shell with the packet listed and no account handed to it by the test build (the first run of the Account decides for itself), loopback sites allowed. The host is given `secrets` and
 * restarted, so its first run finds the grant; a profile that already holds the Account's host keeps what it kept.
 */
export async function launchWallet (setup: WalletSetup, { keyring, reuse, env, scheme }: WalletOptions): Promise<WalletRun> {
  const app = await launchPhase(setup.rig, {
    names: { [WALLET_PACKET.address]: 'wallet' },
    owners: { [WALLET_PACKET.address]: OWNER },
    ...(reuse === undefined ? {} : { reuse }),
    ...(scheme === undefined ? {} : { scheme }),
    env: { ...setup.listing.env, ...env, ORIVON_DEV_ORIGINS: '1', ORIVON_TEST_WALLET_MNEMONIC: '', ...(keyring ? { ORIVON_TEST_PASSWORD_KEYRING: '1' } : {}) }
  })
  try {
    await grantSecrets(app)
    if (await hostLive(app)) await seam(app, 'sleep', WALLET_PRINCIPAL)
    await startHost(app)
  } catch (error) {
    await closeElectron(app)
    throw error
  }
  return { app, chrome: findChrome(app), userData: profileOf(app) }
}

/** Ends a launch and keeps its profile for the next, as a quit does. */
export async function leaveWallet (run: WalletRun): Promise<string> {
  await closeElectron(run.app, { keepProfile: true })
  return run.userData
}

const secretsManifest = (): Manifest => ({ ...manifestOf('app.orivon.integrations.wallet-secrets', 'Wallet secrets'), capabilities: { secrets: {} } })
/** Gives the Account's host and panel `secrets`, as an install will once it grants what a declaration asks for. */
export const grantSecrets = async (app: ElectronApplication): Promise<void> => { await grantApp(app, WALLET_PRINCIPAL, secretsManifest(), [{ capability: 'secrets', patterns: [] }]) }

export async function startHost (app: ElectronApplication): Promise<void> {
  const started = await seam<{ ok: boolean, reason?: string }>(app, 'start', WALLET_PRINCIPAL)
  if (!started.ok) throw new Error(`the wallet's host did not start: ${JSON.stringify(started)}`)
}

export interface Listed { readonly id: string, readonly type: string, readonly label: string, readonly backedUp: boolean, readonly state: string }

/** What the standards router answers when the browser asks the wallet's Account for `fn`, as the wallet does; `{ refused }` when the call fails. */
export async function asked (app: ElectronApplication, fn: string, ...args: unknown[]): Promise<unknown> {
  const answer = await seam<{ ok: boolean, value?: unknown, code?: string }>(app, 'routed', { code: 'ACCOUNT_0_1', fn, args, provider: WALLET_PRINCIPAL, timeoutMs: 20_000 })
  return answer.ok ? answer.value : { refused: answer.code }
}

export const accountsOf = async (app: ElectronApplication): Promise<readonly Listed[]> => {
  const listed = await asked(app, 'accountList')
  return Array.isArray(listed) ? listed as Listed[] : []
}

/** Whether the wallet's host holds a view now. */
export const hostLive = async (app: ElectronApplication): Promise<boolean> => (await seamRaw<readonly string[]>(app, 'live')).includes(WALLET_PRINCIPAL)

/** The files under `root` that hold `phrase` as text, in the encodings a profile writes one in, or its first words as a run; none for a phrase that is kept only as ciphertext or only in memory. */
export function filesHolding (root: string, phrase: string): string[] {
  const words = phrase.split(' ')
  const needles = [phrase, words.slice(0, 5).join(' ')].flatMap((text) => [Buffer.from(text, 'utf8'), Buffer.from(text, 'utf16le')])
  const found: string[] = []
  const walk = (folder: string): void => {
    for (const name of readdirSync(folder)) {
      const path = join(folder, name)
      let stats: ReturnType<typeof statSync>
      try { stats = statSync(path) } catch { continue }
      if (stats.isDirectory()) walk(path)
      else if (stats.isFile() && stats.size < 64 * 1024 * 1024 && needles.some((needle) => readFileSync(path).includes(needle))) found.push(path)
    }
  }
  walk(root)
  return found
}

/** A loopback Web3site holding nothing, opened in the tab in front, so its first wallet call is asked. */
export interface SigningSite { readonly server: AppServer, view: Page, readonly origin: string }
let inFront = ''

export async function newSite (run: WalletRun, id: string): Promise<SigningSite> {
  const server = await startAppServer()
  await registerBareSite(run.app, server.origin, id)
  inFront = server.origin
  return { server, view: await visit(run.app, run.chrome, `${server.origin}/`), origin: server.origin }
}

async function enter (run: WalletRun, site: SigningSite): Promise<void> {
  if (inFront === site.origin) return
  inFront = site.origin
  site.view = await visit(run.app, run.chrome, `${site.origin}/`)
}

/** The page's `orivon.use('NOSTR_0_1', { groups })` and the steps called on its handle, started now. */
export async function startCode (run: WalletRun, site: SigningSite, steps: Parameters<typeof runCode>[3]): Promise<CodeRun> {
  await enter(run, site)
  return await runCode(site.server, site.view, NOSTR, steps, { groups: GROUPS })
}

export interface Picked {
  /** What the question said of each Account that could answer, in its order. */
  readonly options: ReadonlyArray<{ readonly message: string, readonly detail: string, readonly on: boolean }>
  readonly run: Promise<CodeRun>
}

/** Asks for the site's key, picks the Account at `at` of those the question lists (the wallet's own is the only one in a launch that installs no other), allows it on this site, and returns what the question said. */
export async function connectAs (run: WalletRun, site: SigningSite, at: number): Promise<Picked> {
  await enter(run, site)
  const pending = runCode(site.server, site.view, NOSTR, [{ fn: 'getPublicKey' }], { groups: GROUPS })
  const panel = await waitQuestion(run.app)
  await panel.waitForSelector('.q:not(.arming)')
  const options = await panel.evaluate(() => Array.from(document.querySelectorAll('.q .q-option'), (option) => ({
    message: option.querySelector('.q-option-message')?.textContent ?? '',
    detail: option.querySelector('.q-option-detail')?.textContent ?? '',
    on: option.classList.contains('on')
  })))
  expect(options.length, await panel.locator('body').innerText()).toBeGreaterThan(at)
  await panel.locator('.q .q-option').nth(at).click()
  await answerQuestion(run.app, 'Allow on this site')
  return { options, run: pending }
}

export const keyOf = (done: CodeRun): string => ((done.steps[0] as { value: { hex: string } }).value).hex

/** The Account's setup as the Accounts list offers it: the sheet, the panel the sheet draws, and the Integrations page it was opened from. */
export interface OpenSetup { readonly sheet: Page, readonly panel: Page, readonly settings: Page }

/** Presses Set up (or Open) on the wallet's row of `settings`, an Integrations page at the Accounts list, and returns the sheet and the panel once the panel's form is drawn. */
export async function pressSetup (run: WalletRun, settings: Page): Promise<OpenSetup> {
  await rowNamed(settings, WALLET_NAME).getByRole('button', { name: new RegExp(`^(?:Set up|Open): ${WALLET_NAME}$`) }).click()
  const sheet = await waitConfirm(run.app, false)
  expect(await sheet.locator('.cs-headline').textContent()).toBe(`${WALLET_NAME} setup`)
  expect(await waitFor(async () => (await windowViews(run.app, WALLET_PANEL_URL)).panel?.visible === true, 30_000)).toBe(true)
  const panel = await waitForPageAt(run.app, WALLET_PANEL_URL)
  await panel.waitForLoadState('load')
  await panel.waitForSelector('#forms textarea')
  return { sheet, panel, settings }
}

/** Opens the Account's setup in the sheet from its row of the Accounts list of the Integrations page. */
export async function openSetup (run: WalletRun): Promise<OpenSetup> {
  return await pressSetup(run, await openIntegrations(run.app, run.chrome, '/type/account'))
}

export async function closeSetup (run: WalletRun, sheet: Page): Promise<void> {
  await sheet.getByRole('button', { name: 'Close' }).click()
  expect(await waitFor(async () => await confirmGone(run.app), 30_000)).toBe(true)
}
