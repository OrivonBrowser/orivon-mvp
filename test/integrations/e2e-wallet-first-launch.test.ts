// The built-in Account at the first start of a profile. On a Linux computer with no OS keyring (every launch here passes
// --password-store=basic) nothing is made and the Available networks popup and the Health view carry a card, "Needs setup: no
// OS keyring". With the test build's fake keyring, which reports a real backend, the first start makes one Main account
// silently, the file holds no word of the phrase, and the next start finds the same account. A private window makes nothing,
// reads nothing and shows no card, even with a real keyring and a test phrase in its environment, whether it was started with
// the process or opened from a running window; its registry holds the Account row only when the person allowed it there.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-wallet-first-launch.test.ts
import { existsSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { createFakeKeyring } from '../../src/main/passwords/dev-password-storage.js'
import { accountSource } from '../../src/main/wallet/builtins.js'
import { assertNoElectronSurvivors, closeElectron, mainOutput, profileDirOf } from '../support/launch-electron.mjs'
import { openIntegrations, seedInstalled } from '../support/integrations-page-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { delay, waitFor } from '../support/smoke-helpers.mjs'
import { privatePeer } from '../window/private-peer.js'
import type { PrivatePeer } from '../window/private-peer.js'
import { integrationCardsOf, openNetworks } from './lifetime-support.js'

const ACCOUNT_ID = 'builtin:orivon-mnemonic'
const ACCOUNT_NAME = 'Main account (this computer)'
const TEST_PHRASE = 'test test test test test test test test test test test junk'
/** The launch's own test phrase, switched off: the first start then meets the keyring it would meet on a person's computer. */
const NO_TEST_PHRASE = { ORIVON_TEST_WALLET_MNEMONIC: '' }
const FAKE_KEYRING = { ORIVON_TEST_PASSWORD_KEYRING: '1' }
/** How long a write that must not happen is given to happen. */
const ABSENCE_SETTLE_MS = 3_000

const peerPids: number[] = []
const leftBehind: string[] = []

afterAll(async () => {
  for (const pid of peerPids) { try { process.kill(-pid, 'SIGKILL') } catch { /* already gone */ } }
  for (const dir of leftBehind) rmSync(dir, { recursive: true, force: true })
  expect(await assertNoElectronSurvivors()).toEqual([])
})

interface Held { id: string, label: string, words: number, backedUp: boolean, locked: boolean, persisted: boolean }
const accountsOf = async (app: ElectronApplication): Promise<Held[]> => await app.evaluate(() => {
  const hook = (globalThis as unknown as { __orivonDevWallet?: { accounts: () => unknown[] } }).__orivonDevWallet
  if (hook === undefined) throw new Error('the wallet hook is not in this build -- run node scripts/build/build-e2e.mjs')
  return hook.accounts()
}) as Held[]
/** What the first start decided; undefined until it has, and before the hook exists. */
const outcomeOf = async (app: ElectronApplication): Promise<{ kind: string, [field: string]: unknown } | undefined> =>
  await app.evaluate(() => (globalThis as unknown as { __orivonDevWallet?: { outcome: () => unknown } }).__orivonDevWallet?.outcome()) as { kind: string } | undefined
const registryIds = async (app: ElectronApplication): Promise<string[]> =>
  await app.evaluate(() => (globalThis as unknown as { __orivonDevIntegrations: { entries: () => Array<{ id: string }> } }).__orivonDevIntegrations.entries().map((entry) => entry.id))
const userDataOf = async (app: ElectronApplication): Promise<string> => await app.evaluate(({ app: electron }) => electron.getPath('userData'))
const dotOf = async (chrome: Page): Promise<string | null> => await chrome.locator('#networks-btn .networks-dot').getAttribute('data-dot')
const keystoreIn = (userData: string): string => join(userData, 'wallet', 'keystore.json')

it.skipIf(process.platform !== 'linux')('with no OS keyring makes no account, writes nothing, and shows a Needs setup card in the popup and in Health', async () => {
  const { app, chrome } = await launchShell({ env: NO_TEST_PHRASE })
  try {
    expect(await waitFor(async () => (await outcomeOf(app))?.kind === 'needs-setup')).toBe(true)
    expect(await outcomeOf(app)).toEqual({ kind: 'needs-setup', reason: 'no-keyring' })
    expect(await accountsOf(app)).toEqual([])
    expect(existsSync(join(await userDataOf(app), 'wallet'))).toBe(false)

    const popup = await openNetworks(app)
    expect(await waitFor(async () => (await integrationCardsOf(popup)).length > 0)).toBe(true)
    expect(await integrationCardsOf(popup)).toEqual([{ id: ACCOUNT_ID, name: ACCOUNT_NAME, type: 'account', state: 'Needs setup: no OS keyring', button: 'Open in Integrations' }])
    expect(await waitFor(async () => await dotOf(chrome) === 'amber')).toBe(true)

    await popup.locator('#integrations .open-integrations').click()
    const healthPage = (): Page | undefined => app.windows().find((window) => !window.isClosed() && window.url().startsWith('orivon://settings/integrations') && window.url().endsWith('/health'))
    expect(await waitFor(() => healthPage() !== undefined, 10_000)).toBe(true)
    const health = healthPage() as Page
    const card = health.locator(`.health-card[data-id="${ACCOUNT_ID}"]`)
    await card.waitFor()
    expect(await card.locator('.card-name').textContent()).toBe(ACCOUNT_NAME)
    expect(await card.locator('.card-words').textContent()).toBe('Needs setup: no OS keyring')
    expect(existsSync(join(await userDataOf(app), 'wallet'))).toBe(false)

    // The card also offers to bring a phrase in, which opens the import view of the wallet page.
    const again = await openNetworks(app)
    await again.locator('#integrations .import-phrase').click()
    const importPage = (): Page | undefined => app.windows().find((window) => !window.isClosed() && window.url() === 'orivon://wallet/import')
    expect(await waitFor(() => importPage() !== undefined, 10_000)).toBe(true)
    await (importPage() as Page).waitForSelector('#import-words')
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('with a keyring makes one Main account silently, seals the phrase, and finds the same account on the next start', async () => {
  let home = ''
  let id = ''
  const first = await launchShell({ env: { ...NO_TEST_PHRASE, ...FAKE_KEYRING } })
  try {
    home = profileDirOf(first.app) ?? ''
    expect(await waitFor(async () => (await outcomeOf(first.app))?.kind === 'created')).toBe(true)
    const accounts = await accountsOf(first.app)
    expect(accounts).toMatchObject([{ label: 'Main account', words: 12, backedUp: false, locked: false, persisted: true }])
    id = (accounts[0] as Held).id
    expect(await outcomeOf(first.app)).toEqual({ kind: 'created', id })

    const popup = await openNetworks(first.app)
    await delay(500)
    expect(await integrationCardsOf(popup)).toEqual([])
    expect(await dotOf(first.chrome)).not.toBe('amber')
    expect(mainOutput(first.app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(first.app, { keepProfile: true })
  }

  const stored = readFileSync(keystoreIn(home), 'utf8')
  const file = JSON.parse(stored) as { version: number, accounts: Array<{ id: string, sealed: string, words: number }> }
  expect(file.version).toBe(1)
  expect(file.accounts).toHaveLength(1)
  expect(file.accounts[0]?.id).toBe(id)
  const opened = await createFakeKeyring().decryptStringAsync(Buffer.from(file.accounts[0]?.sealed ?? '', 'base64'))
  expect(opened.result.split(' ')).toHaveLength(12)
  expect(stored).not.toContain(opened.result)
  expect(stored).not.toContain(opened.result.split(' ').slice(0, 2).join(' '))
  expect(Object.keys(file.accounts[0] ?? {}).sort()).toEqual(['backedUp', 'createdAt', 'id', 'label', 'sealed', 'words'])

  const second = await launchShell({ env: { ...NO_TEST_PHRASE, ...FAKE_KEYRING }, reuseProfile: home })
  try {
    expect(await waitFor(async () => (await outcomeOf(second.app))?.kind === 'existing')).toBe(true)
    expect(await outcomeOf(second.app)).toEqual({ kind: 'existing', opening: 'existing', keyring: true })
    expect((await accountsOf(second.app)).map((account) => account.id)).toEqual([id])
    await delay(ABSENCE_SETTLE_MS / 3)
    expect(readFileSync(keystoreIn(home), 'utf8')).toBe(stored)
    expect(mainOutput(second.app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(second.app)
  }
}, QA_TEST_TIMEOUT_MS * 2)

/** The profile of a person whose builtins.json lists the Account, with its private-windows answer as given. */
const seedAccountRow = (privateWindows: boolean) => (dir: string): void => { seedInstalled(dir, [], privateWindows ? [ACCOUNT_ID] : [], accountSource()) }

it('in a private window makes no account, reads no keystore, shows no card and lists no Account row, whatever the keyring and the test phrase say', async () => {
  const live = await launchShell({ env: FAKE_KEYRING, seedProfile: seedAccountRow(false) })
  let home = ''
  try {
    home = profileDirOf(live.app) ?? ''
    expect(await waitFor(async () => (await outcomeOf(live.app)) !== undefined)).toBe(true)
    expect(await registryIds(live.app)).toContain(ACCOUNT_ID)
  } finally {
    await closeElectron(live.app, { keepProfile: true })
  }

  const { app, chrome } = await launchShell({ args: ['--orivon-private'], reuseProfile: home, env: { ...FAKE_KEYRING, ORIVON_TEST_WALLET_MNEMONIC: TEST_PHRASE } })
  try {
    const session = await userDataOf(app)
    expect(session).not.toBe(home)
    expect(await waitFor(async () => (await outcomeOf(app)) !== undefined)).toBe(true)
    expect(await outcomeOf(app)).toEqual({ kind: 'private' })
    expect(await accountsOf(app)).toEqual([])
    expect(await registryIds(app)).not.toContain(ACCOUNT_ID)
    expect(readFileSync(join(home, 'integrations', 'builtins.json'), 'utf8')).toContain(ACCOUNT_ID)

    const popup = await openNetworks(app)
    await delay(500)
    expect(await integrationCardsOf(popup)).toEqual([])
    expect(await dotOf(chrome)).not.toBe('amber')
    // The private window's Health view has cards of its own (the light client is off there), so the absence is the Account's.
    const health = await openIntegrations(app, chrome, '/health')
    await health.locator('.type-title').waitFor()
    expect(await health.locator(`.health-card[data-id="${ACCOUNT_ID}"]`).count()).toBe(0)
    expect(await health.locator('main').innerText()).not.toContain(ACCOUNT_NAME)

    await delay(ABSENCE_SETTLE_MS)
    expect(existsSync(join(session, 'wallet'))).toBe(false)
    expect(existsSync(join(home, 'wallet'))).toBe(false)
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app, { keepProfile: true })
  }
  rmSync(home, { recursive: true, force: true })
}, QA_TEST_TIMEOUT_MS * 3)

it('in a private window lists the Account row when the person allowed it there, and still makes and shows nothing', async () => {
  const { app, chrome } = await launchShell({ args: ['--orivon-private'], env: { ...FAKE_KEYRING, ORIVON_TEST_WALLET_MNEMONIC: TEST_PHRASE }, seedProfile: seedAccountRow(true) })
  try {
    expect(await waitFor(async () => (await outcomeOf(app)) !== undefined)).toBe(true)
    expect(await outcomeOf(app)).toEqual({ kind: 'private' })
    expect(await accountsOf(app)).toEqual([])
    expect(await registryIds(app)).toContain(ACCOUNT_ID)
    const popup = await openNetworks(app)
    await delay(500)
    expect(await integrationCardsOf(popup)).toEqual([])
    expect(await dotOf(chrome)).not.toBe('amber')
    await delay(ABSENCE_SETTLE_MS)
    expect(existsSync(join(await userDataOf(app), 'wallet'))).toBe(false)
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS * 2)

it.skipIf(process.platform !== 'linux')('starts a private window opened from a running window with no wallet folder, though it inherits the keyring', async () => {
  // Without the sandbox, as `test/window/e2e-profiles.test.ts` starts its peer: the process this one starts inherits nothing of it.
  const { app, chrome } = await launchShell({ sandbox: false, env: { ...FAKE_KEYRING, ...NO_TEST_PHRASE } })
  try {
    const userData = await userDataOf(app)
    await chrome.evaluate(() => { (window as unknown as { orivonShell: { runCommand: (id: string) => void } }).orivonShell.runCommand('window.newPrivate') })
    let peer: PrivatePeer | undefined
    const found = await waitFor(() => { peer = privatePeer(userData); return peer !== undefined }, 30_000)
    if (!found) throw new Error(`no private process for ${userData}: ${mainOutput(app).split('\n').filter((line) => !/dbind|Permission/.test(line)).join('\n')}`)
    const { pids, dir } = peer as PrivatePeer
    peerPids.push(...pids)
    leftBehind.push(dir)
    expect(await waitFor(() => existsSync(join(dir, '.orivon-private.json')), 30_000), 'it started').toBe(true)
    await delay(ABSENCE_SETTLE_MS * 2)
    expect(existsSync(join(dir, 'wallet'))).toBe(false)
    expect(privatePeer(userData), 'and it is still running').toBeDefined()
    expect(await accountsOf(app)).toMatchObject([{ label: 'Main account', persisted: true }])
  } finally {
    for (const pid of peerPids) { try { process.kill(-pid, 'SIGKILL') } catch { /* already gone */ } }
    await delay(500)
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS * 2)
