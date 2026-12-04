// The wallet package's Account, listed as a packet the way a build lists one (the test variable's `packets`) and run by the browser beside the built-in Account. With a keyring the first
// run makes one account whose recovery phrase rests only as ciphertext (a data key sealed through `secrets`, the phrase sealed under it in the host's own storage); the phrase is drawn in the
// Account's panel when the person asks and nowhere else, and a signature is asked for on the sheet and made by the host, before and after the host slept and after a restart. With no keyring
// the Account says it needs setup and an imported phrase lives in the host's memory alone. Removing the integration says first that the phrases go with it. The packet's host is given
// `secrets` by the spec, as an install will give it once capability rows are granted at install.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-wallet-package-account.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { Page } from 'playwright'
import { confirmGone, pressConfirm, readConfirm, waitConfirm } from '../support/confirm-support.js'
import { openIntegrations, openPlace, pressArmed, pressRowMenu, rowNamed } from '../support/integrations-page-support.js'
import { assertNoElectronSurvivors, closeElectron, mainOutput } from '../support/launch-electron.mjs'
import { QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { noNativeDialogs, stubNativeDialogs } from '../support/question-support.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { seam } from './channel-support.js'
import { packageNameOf, recordedOutcome, siteRows } from './preinstalled-support.js'
import { windowViews, waitForPageAt } from './panel-support.js'
import { verifies } from './third-party-account-support.js'
import { MAIN_ACCOUNT, PHRASE, WALLET_NAME, WALLET_ORIGIN, WALLET_PACKAGE, WALLET_PANEL_URL, WALLET_PRINCIPAL, WALLET_ROW, accountsOf, connectAs, filesHolding, hostLive, keyOf, launchWallet, leaveWallet, newSite, startCode, startHost, startWalletSetup } from './wallet-package-support.js'
import type { SigningSite, WalletRun, WalletSetup } from './wallet-package-support.js'

const TEST_TIMEOUT_MS = QA_TEST_TIMEOUT_MS * 2
/** The words of the armed Remove of an Account that keeps recovery phrases here, and the name of its button. */
const KEEPS_KEYS_WORDS = 'Press again: its recovery phrases are deleted with it. Back them up first'
const KEEPS_KEYS_LABEL = `Confirm removing ${WALLET_NAME}: its recovery phrases are deleted with it`
const event = { createdAt: 1_700_000_000, kind: 1, tags: [], content: 'signed by the wallet package' }
/** Twelve words of the wordlist, as the panel draws a phrase. */
const TWELVE_WORDS = /^(?:[a-z]+ ){11}[a-z]+$/

let setup: WalletSetup

beforeAll(async () => { setup = await startWalletSetup() }, 180_000)

afterAll(async () => {
  await setup?.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** Asks `site` to sign the fixed event on the sheet, confirms it, and returns the signed event the page was given. */
async function signOnSheet (run: WalletRun, site: SigningSite): Promise<{ pubkey: string, id: string, sig: string }> {
  const pending = startCode(run, site, [{ fn: 'signEvent', args: [event] }])
  const sheet = await waitConfirm(run.app)
  const shown = await readConfirm(sheet)
  expect(`${shown.headline} ${shown.payloadRows.join(' ')}`).toContain('signed by the wallet package')
  expect(await waitFor(async () => (await windowViews(run.app, WALLET_PANEL_URL)).panel !== null, 15_000), 'the Account\'s own panel is drawn in the sheet it signs on').toBe(true)
  await pressConfirm(sheet)
  expect(await waitFor(async () => await confirmGone(run.app), 20_000)).toBe(true)
  const done = await pending
  const signed = done.steps[0] as { ok: boolean, value: { pubkey: string, id: string, sig: string } }
  expect(signed.ok, JSON.stringify(done.steps)).toBe(true)
  expect(verifies(signed.value.sig, signed.value.id, signed.value.pubkey)).toBe(true)
  return signed.value
}

/** Opens the Account's setup in the sheet from its row of the Accounts list, and returns the sheet and the panel it draws. */
async function openSetup (run: WalletRun): Promise<{ sheet: Page, panel: Page, settings: Page }> {
  const settings = await openIntegrations(run.app, run.chrome, '/type/account')
  await rowNamed(settings, WALLET_NAME).getByRole('button', { name: new RegExp(`^(?:Set up|Open): ${WALLET_NAME}$`) }).click()
  const sheet = await waitConfirm(run.app, false)
  expect(await sheet.locator('.cs-headline').textContent()).toBe(`${WALLET_NAME} setup`)
  expect(await waitFor(async () => (await windowViews(run.app, WALLET_PANEL_URL)).panel?.visible === true, 30_000)).toBe(true)
  const panel = await waitForPageAt(run.app, WALLET_PANEL_URL)
  await panel.waitForLoadState('load')
  await panel.waitForSelector('#forms textarea')
  return { sheet, panel, settings }
}

async function closeSetup (run: WalletRun, sheet: Page): Promise<void> {
  await sheet.getByRole('button', { name: 'Close' }).click()
  expect(await waitFor(async () => await confirmGone(run.app), 30_000)).toBe(true)
}

it('adds the packet at the first start under its package name, makes one account sealed under its own principal, and signs on the sheet, asleep and after a restart, with the phrase shown in the panel only', async () => {
  let run: WalletRun = await launchWallet(setup, { keyring: true })
  try {
    await stubNativeDialogs(run.app)
    expect(recordedOutcome(run.userData, WALLET_ORIGIN), 'the packet was added by the time the first window was there').toBe('installed')
    expect(packageNameOf(run.userData, WALLET_ORIGIN)).toBe(WALLET_PACKAGE)
    expect(siteRows(run.userData, WALLET_ORIGIN).map((row) => row.id)).toEqual([WALLET_ROW])

    // The first run found the grant and a keyring, and made the one account, which is not backed up until the person says so.
    expect(await waitFor(async () => (await accountsOf(run.app)).length === 1, 60_000)).toBe(true)
    expect(await accountsOf(run.app)).toEqual([expect.objectContaining({ type: 'mnemonic', label: MAIN_ACCOUNT, backedUp: false, state: 'ready' })])

    // A site asked which Account answers: the built-in default first, the packet's second, named by where it is kept. The consent sheet signs.
    const site = await newSite(run, 'wallet-package-sign')
    const picked = await connectAs(run, site, 1)
    expect(picked.options.map((option) => option.message)[1]).toBe(WALLET_NAME)
    expect(picked.options[1]?.detail).toMatch(/^this computer|wallet\.orivon\.eth/)
    const key = keyOf(await picked.run)
    expect(key).toMatch(/^[0-9a-f]{64}$/)
    expect((await signOnSheet(run, site)).pubkey).toBe(key)

    // The phrase is drawn in the panel when the person asks, and the person marks it written down there.
    const { sheet, panel, settings } = await openSetup(run)
    expect(await panel.locator('#accounts li').count()).toBe(1)
    expect(await panel.locator('#accounts li .muted').first().textContent()).toBe('Not backed up yet')
    await panel.getByRole('button', { name: 'Show recovery phrase' }).click()
    const phrase = (await panel.locator('.phrase').textContent()) ?? ''
    expect(phrase).toMatch(TWELVE_WORDS)
    for (const other of [sheet, settings, run.chrome]) expect(await other.content(), 'the phrase is in no frame but the panel\'s').not.toContain(phrase)
    await panel.getByRole('button', { name: 'I wrote it down' }).click()
    expect(await waitFor(async () => (await accountsOf(run.app))[0]?.backedUp === true, 20_000)).toBe(true)
    await closeSetup(run, sheet)

    // At rest the phrase is ciphertext: no file of the profile holds it, and no log line of the browser does.
    expect(filesHolding(run.userData, phrase)).toEqual([])
    expect(mainOutput(run.app)).not.toContain(phrase)

    // The host sleeps (its process leaves, its storage stays) and the next signature wakes it and opens the phrase through `secrets` again.
    await seam(run.app, 'sleep', WALLET_PRINCIPAL)
    expect(await waitFor(async () => !(await hostLive(run.app)), 30_000)).toBe(true)
    expect((await signOnSheet(run, site)).pubkey).toBe(key)

    // A restart of the browser: the profile keeps the sealed phrase and the grant, and the same account answers with the same key.
    const userData = await leaveWallet(run)
    run = await launchWallet(setup, { keyring: true, reuse: userData })
    await stubNativeDialogs(run.app)
    expect(await accountsOf(run.app)).toEqual([expect.objectContaining({ label: MAIN_ACCOUNT, backedUp: true, state: 'ready' })])
    const again = await newSite(run, 'wallet-package-restart')
    expect(keyOf(await (await connectAs(run, again, 1)).run)).toBe(key)
    expect((await signOnSheet(run, again)).pubkey).toBe(key)
    expect(filesHolding(run.userData, phrase)).toEqual([])
    expect(await noNativeDialogs(run.app)).toEqual([])
    expect(mainOutput(run.app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(run.app).catch(() => {})
  }
}, TEST_TIMEOUT_MS)

it('says it needs setup when nothing can seal a phrase, makes no account, and keeps a phrase the person imports in the host\'s memory alone', async () => {
  let run: WalletRun = await launchWallet(setup, { keyring: false })
  try {
    await stubNativeDialogs(run.app)
    // The first run found no keyring to seal under, made nothing, and said so to the browser, which reads it on the Health page.
    expect(await accountsOf(run.app)).toEqual([])
    const health = await openIntegrations(run.app, run.chrome)
    await openPlace(health, 'Health')
    const words = health.locator(`.health-card[data-id="${WALLET_ROW}"] .card-words`)
    expect(await waitFor(async () => ((await words.textContent().catch(() => null)) ?? '').includes('Needs setup: no OS keyring'), 30_000), String(await words.textContent().catch(() => null))).toBe(true)

    // The panel says why, and an import is kept in memory by the host, which it hands over to through the channel they share.
    await startHost(run.app)
    const { sheet, panel } = await openSetup(run)
    expect(await panel.locator('#notice').textContent()).toContain('No OS keyring is available here')
    await panel.getByLabel('Account name').fill('Imported')
    await panel.getByLabel('Recovery phrase to import').fill(PHRASE)
    await panel.getByRole('button', { name: 'Import this phrase' }).click()
    expect(await waitFor(async () => ((await panel.locator('#notice').textContent()) ?? '').includes('for this run only'), 30_000)).toBe(true)
    expect(await panel.getByLabel('Recovery phrase to import').inputValue(), 'the panel does not keep what it handed over').toBe('')
    await closeSetup(run, sheet)
    expect(await accountsOf(run.app)).toEqual([expect.objectContaining({ label: 'Imported', backedUp: true, state: 'ready' })])

    const site = await newSite(run, 'wallet-package-memory')
    const picked = await connectAs(run, site, 1)
    const key = keyOf(await picked.run)
    expect((await signOnSheet(run, site)).pubkey).toBe(key)

    // Nothing of it is on disk or in a log, and a restart finds no account: the phrase was held while the host ran.
    expect(filesHolding(run.userData, PHRASE)).toEqual([])
    expect(mainOutput(run.app)).not.toContain(PHRASE)
    const userData = await leaveWallet(run)
    run = await launchWallet(setup, { keyring: false, reuse: userData })
    expect(await accountsOf(run.app)).toEqual([])
    expect(filesHolding(run.userData, PHRASE)).toEqual([])
  } finally {
    await closeElectron(run.app).catch(() => {})
  }
}, TEST_TIMEOUT_MS)

it('says on the armed Remove of the wallet that its recovery phrases are deleted with it, and removes it on the second press', async () => {
  const run = await launchWallet(setup, { keyring: true })
  try {
    expect(await waitFor(async () => (await accountsOf(run.app)).length === 1, 60_000)).toBe(true)
    const page = await openIntegrations(run.app, run.chrome, '/type/account')
    expect(siteRows(run.userData, WALLET_ORIGIN)).toHaveLength(1)
    await pressRowMenu(rowNamed(page, WALLET_NAME))
    await page.getByRole('menuitem', { name: 'Remove' }).click()
    const confirm = page.getByRole('button', { name: KEEPS_KEYS_LABEL, exact: true })
    expect(await confirm.textContent()).toBe(KEEPS_KEYS_WORDS)
    // One press only arms it: the row and its sealed phrase are still there.
    expect(siteRows(run.userData, WALLET_ORIGIN)).toHaveLength(1)
    expect(await accountsOf(run.app)).toHaveLength(1)
    await pressArmed(confirm)
    expect(await waitFor(() => siteRows(run.userData, WALLET_ORIGIN).length === 0, 60_000)).toBe(true)
    // The host is gone with the integration: nothing answers for the Account any more.
    expect(await hostLive(run.app)).toBe(false)
    expect(await accountsOf(run.app)).toEqual([])
  } finally {
    await closeElectron(run.app).catch(() => {})
  }
}, TEST_TIMEOUT_MS)
