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
import { FALLBACK_LABEL } from '../../src/wallet/account-label.js'
import { grantApp } from '../app-behaviours/app-behaviour-support.js'
import { confirmGone, waitConfirm } from '../support/confirm-support.js'
import { openIntegrations, rowNamed } from '../support/integrations-page-support.js'
import { closeElectron } from '../support/launch-electron.mjs'
import { answerQuestion, waitQuestion } from '../support/question-support.js'
import { visit } from '../support/qa-helpers.js'
import { activeTabInfo, evaluateRetrying, findChrome, tabIds, waitFor } from '../support/smoke-helpers.mjs'
import { manifestOf } from '../support/web3sites-kept-support.js'
import { launchPhase, profileOf, startRig } from '../web3/app-update-support.js'
import type { Rig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { runCode } from './code-support.js'
import type { AppServer, CodeRun } from './code-support.js'
import { seam, seamRaw } from './channel-support.js'
import { waitForPageAt, windowViews } from './panel-support.js'
import { asOwnWallet, writeListing } from './preinstalled-support.js'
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
/** The label the Account answers for its one account: the package's own word, read raw from the Account (`asked`, `accountsOf`). */
export const MAIN_ACCOUNT = 'Main account'
/** The label the browser shows for the one account: `Main account` is a name the browser keeps for itself, so an Account's account that says it is shown as `Account`, as it is for every Account added. */
export const WALLET_ACCOUNT_LABEL = FALLBACK_LABEL
/** Where the browser says the Account keeps its accounts: the host the package is added from, as it says it for every Account added (`accountWhere`), under the label in a list to pick from. */
export const WALLET_ACCOUNT_WHERE = WALLET_PACKET.address
/** How a line of the browser's own (a question's line, a popover's header, a list's cell, a form's `From`) names an account of the wallet package: its label, and where the Account comes from, as it does for every Account added (`accountName`). */
export const walletAccountNamed = (label: string): string => `${label} from ${WALLET_ACCOUNT_WHERE}`
/** `walletAccountNamed` for the account its first run makes. */
export const WALLET_ACCOUNT_NAME = walletAccountNamed(WALLET_ACCOUNT_LABEL)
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
  const listing = writeListing([], [asOwnWallet(built)])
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
    await restartWithSecrets(app)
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

/**
 * Gives the Account's host `secrets` and starts it again, so its first run finds the grant: with a keyring that can seal (the test build's stand-in) and no phrase handed to the launch, the run keeps
 * one account, which has not been backed up. A launch of the build's own list needs this too, since a packet's host runs before any grant is given.
 */
export async function restartWithSecrets (app: ElectronApplication): Promise<void> {
  await grantSecrets(app)
  if (await hostLive(app)) await seam(app, 'sleep', WALLET_PRINCIPAL)
  await startHost(app)
}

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

/** The codes of the coins the wallet answers for, which the browser has a provider for only while an Account can answer them. */
export const COIN_CODES = ['ETH_0_1', 'BTC_0_1', 'NOSTR_0_1'] as const

/** The coin codes `routing` lists a provider for now, read from the browser's own standards. */
export const answeredCoins = async (app: ElectronApplication): Promise<readonly string[]> => await app.evaluate((_electron, codes) => {
  const routing = (globalThis as unknown as { __orivonDevIntegrations?: { routing?: { answering: (code: string) => string[] } } }).__orivonDevIntegrations?.routing
  return codes.filter((code) => (routing?.answering(code) ?? []).length > 0)
}, [...COIN_CODES])

/**
 * Waits until the browser has a provider for each coin of the wallet. The wallet package's first start adds them some seconds in, once its Account and its Address lists have answered; a popover or a
 * question drawn before then is built from what the wallet knew at that moment, so it has no row for a coin that had no provider yet and no line for the address a site would be given.
 */
export async function waitForWalletProviders (app: ElectronApplication): Promise<void> {
  const ready = await waitFor(async () => (await answeredCoins(app)).length === COIN_CODES.length, 90_000)
  expect(ready, 'the browser has a provider for each coin of the wallet').toBe(true)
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
export interface SigningSite { readonly server: AppServer, view: Page, readonly origin: string, tab: string | undefined }
let inFront = ''

export async function newSite (run: WalletRun, id: string): Promise<SigningSite> {
  const server = await startAppServer()
  await registerBareSite(run.app, server.origin, id)
  inFront = server.origin
  const view = await visit(run.app, run.chrome, `${server.origin}/`)
  return { server, view, origin: server.origin, tab: (await activeTabInfo(run.chrome)).activeId }
}

/**
 * Brings the site in front for its next call. A page that is still in its own tab is shown by pressing that tab, as a person comes back to it; opening the address again in the tab in front
 * would leave two tabs of the site, and a signature asked from the second is given no sheet.
 */
async function enter (run: WalletRun, site: SigningSite): Promise<void> {
  if (inFront === site.origin) return
  inFront = site.origin
  const kept = site.tab !== undefined && !site.view.isClosed() && site.view.url().startsWith(site.origin) && (await tabIds(run.chrome)).includes(site.tab)
  if (!kept) {
    site.view = await visit(run.app, run.chrome, `${site.origin}/`)
    site.tab = (await activeTabInfo(run.chrome)).activeId
    return
  }
  await run.chrome.click(`.tab[data-id="${String(site.tab)}"]`)
  expect(await waitFor(async () => (await evaluateRetrying(site.view, () => document.visibilityState)) === 'visible')).toBe(true)
}

/** The page's `orivon.use('NOSTR_0_1', { groups })` and the steps called on its handle, started now. */
export async function startCode (run: WalletRun, site: SigningSite, steps: Parameters<typeof runCode>[3]): Promise<CodeRun> {
  await enter(run, site)
  return await runCode(site.server, site.view, NOSTR, steps, { groups: GROUPS })
}

export interface Picked {
  /** What the question said of each Account that could answer, in its order: the browser lists them only when more than one could, and none when the wallet's own is the only one. */
  readonly options: ReadonlyArray<{ readonly message: string, readonly detail: string, readonly on: boolean }>
  /** Everything the question said. With one Account the lines under its message name the address the site is given and whose Account holds it. */
  readonly said: string
  readonly run: Promise<CodeRun>
}

/** What the use question says of a code nothing answers. */
const NO_PROVIDER_WORDS = 'No provider yet'

/** Whether a question's words name the Account that answers: it lists the Accounts to pick from or has a line with the address the site would be given. */
const namesAnAccount = (said: string, options: number): boolean => options > 0 || /Address: /.test(said)

/**
 * Waits until the browser answers the Nostr code with the wallet's own Account, asking as a site does: a fresh loopback site asks, reads the question and says Not now. The wallet adds the providers
 * of its Cryptos once it has read its Account and its Address lists, which a first start takes a few seconds to do, and the Account's part of a question is drawn from what it answered when the
 * question opened; a question drawn before either says nothing answers the code, or names no Account, and keeps saying so.
 */
async function waitForProvider (run: WalletRun): Promise<void> {
  let last = ''
  const ready = await waitFor(async () => {
    const probe = await newSite(run, `wallet-package-ready-${String(Date.now())}`)
    try {
      runCode(probe.server, probe.view, NOSTR, [{ fn: 'getPublicKey' }], { groups: GROUPS }).catch(() => {})
      const panel = await waitQuestion(run.app)
      await panel.waitForSelector('.q:not(.arming)')
      let named = false
      // The question may be drawn a moment before the Account's part of it, which then changes it.
      await waitFor(async () => {
        last = await panel.locator('body').innerText()
        named = !last.includes(NO_PROVIDER_WORDS) && namesAnAccount(last, await panel.locator('.q .q-option').count())
        return named
      }, 4_000)
      await answerQuestion(run.app, 'Not now')
      return named
    } finally {
      await probe.server.close()
    }
  }, 120_000)
  expect(ready, `the browser answers the Nostr code with the wallet's Account; the last question said: ${last}`).toBe(true)
}

/**
 * Asks for the site's key and allows it on this site. When the question lists the Accounts that could answer (more than one could), picks the one at `at`; with the wallet's own as the only Account it
 * lists none and names that Account in the lines under its message instead. Returns what the question said.
 */
export async function connectAs (run: WalletRun, site: SigningSite, at = 0): Promise<Picked> {
  await waitForProvider(run)
  await enter(run, site)
  const pending = runCode(site.server, site.view, NOSTR, [{ fn: 'getPublicKey' }], { groups: GROUPS })
  const panel = await waitQuestion(run.app)
  await panel.waitForSelector('.q:not(.arming)')
  const read = async () => ({
    said: await panel.locator('body').innerText(),
    options: await panel.evaluate(() => Array.from(document.querySelectorAll('.q .q-option'), (option) => ({
      message: option.querySelector('.q-option-message')?.textContent ?? '',
      detail: option.querySelector('.q-option-detail')?.textContent ?? '',
      on: option.classList.contains('on')
    })))
  })
  let seen = await read()
  // The wallet's part of the question is drawn once its Account has answered; a question drawn a moment before says nothing of it, and changes when the Account has.
  expect(await waitFor(async () => { seen = await read(); return seen.options.length > 0 || /Address: /.test(seen.said) }, 30_000), seen.said).toBe(true)
  if (seen.options.length > 0) {
    expect(seen.options.length, seen.said).toBeGreaterThan(at)
    await panel.locator('.q .q-option').nth(at).click()
  } else {
    expect(at, 'the question lists no Account to pick from').toBe(0)
  }
  await answerQuestion(run.app, 'Allow on this site')
  return { ...seen, run: pending }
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

/** Closes the setup sheet. The Integrations page it was opened from stays in front of the site, so the next call of a site enters the site again. */
export async function closeSetup (run: WalletRun, sheet: Page): Promise<void> {
  await sheet.getByRole('button', { name: 'Close' }).click()
  expect(await waitFor(async () => await confirmGone(run.app), 30_000)).toBe(true)
  inFront = ''
}
