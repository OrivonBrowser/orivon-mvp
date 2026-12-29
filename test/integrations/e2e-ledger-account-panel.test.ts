// The Ledger Account fixture installed from a site and run by the browser: its hidden host answers ACCOUNT_0_1 and tells its panel, which the
// confirmation sheet draws in the host's session, where the person is on the three steps. With no Ledger plugged in the panel says so and offers to
// connect one. The Accounts list in orivon://settings/integrations and the Account's own page offer Set up, which opens the same page in the sheet with no request,
// where an account is added with a Ledger in software and then listed through the standards router; each says Open once it is. The device itself is proved without a
// browser (ledger-account-protocol.test.ts, ledger-account-signing.test.ts); a real Nano X is the practice test.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-ledger-account-panel.test.ts
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication, Locator, Page } from 'playwright'
import { confirmGone, finishConfirm, waitConfirm } from '../support/confirm-support.js'
import { entryPath, openIntegrations } from '../support/integrations-page-support.js'
import { assertNoElectronSurvivors, mainOutput } from '../support/launch-electron.mjs'
import { QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { seam } from './channel-support.js'
import { checksumAddress } from '../apps/integrations/ledger-account/site/ledger-eth.js'
import { LEDGER_ORIGIN, LEDGER_PANEL_URL, LEDGER_PRINCIPAL, launchLedgerSite, openLedgerSheet, plugLedgerIn } from './ledger-account-support.js'
import { waitForPageAt, windowViews } from './panel-support.js'

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

/** The Ledger Account's row in the registry: where its own page is. */
const LEDGER_ROW = `${LEDGER_ORIGIN}#ledger`

const hostCall = async <T>(app: ElectronApplication, name: string): Promise<T> => await seam<T>(app, 'call', LEDGER_PRINCIPAL, name)
/** What the standards router answers when the browser asks the Ledger Account for `fn`, as the wallet does. */
const asked = async (app: ElectronApplication, fn: string, ...args: unknown[]): Promise<unknown> => {
  const answer = await seam<{ ok: boolean, value?: unknown, code?: string }>(app, 'routed', { code: 'ACCOUNT_0_1', fn, args, provider: LEDGER_PRINCIPAL, timeoutMs: 10_000 })
  return answer.ok ? answer.value : { refused: answer.code }
}

it('answers the wallet from a host it started and has no account until one is added', async () => {
  const run = await launchLedgerSite()
  try {
    const started = await seam<{ ok: boolean, reason?: string }>(run.app, 'start', LEDGER_PRINCIPAL)
    expect(started, JSON.stringify(started)).toMatchObject({ ok: true })
    expect(await asked(run.app, 'accountTypes')).toEqual(['ledger'])
    expect(await asked(run.app, 'accountList')).toEqual([])
    expect(await asked(run.app, 'accountOperate', 'ledger-1', { scheme: 'secp256k1-ecdsa', path: 'm/44\'/60\'/0\'/0/0', payloadType: 'eth-personal-message', payload: Uint8Array.of(2, 104, 105), context: {} }))
      .toEqual({ ok: false, reason: 'unknown-account' })
    expect(await asked(run.app, 'accountCipher', 'ledger-1', { scheme: 'secp256k1-ecdsa', direction: 'encrypt', path: 'm/44\'/60\'/0\'/0/0', peerPublicKey: new Uint8Array(32).fill(1), payload: Uint8Array.of(1) })).toEqual({ ok: false, reason: 'unsupported' })
    expect(mainOutput(run.app)).not.toContain('uncaught exception')
  } finally {
    await run.close()
  }
}, QA_TEST_TIMEOUT_MS)

it('draws the three steps in the sheet and, with no Ledger plugged in, says so and offers to connect one', async () => {
  const run = await launchLedgerSite()
  try {
    const { panel, n } = await openLedgerSheet(run.app)
    expect(await panel.locator('#steps li').allTextContents()).toEqual(['1 Connect and unlock your Nano X', '2 Open the Ethereum app', '3 Review and approve on the device'])
    // The host starts with the sheet, hears the panel's probe and answers: the first step is the one the person is stuck at.
    expect(await waitFor(async () => (await panel.locator('#problem').textContent()) === 'Connect your Ledger with its USB cable.', 30_000)).toBe(true)
    expect(await panel.locator('#steps li').evaluateAll((items) => items.map((item) => item.className))).toEqual(['stuck', 'todo', 'todo'])
    expect(await panel.locator('#connect').isVisible()).toBe(true)
    expect(await hostCall(run.app, 'ledgerState')).toEqual({ step: 1, word: 'no-device', signing: false })
    await finishConfirm(run.app, n)
  } finally {
    await run.close()
  }
}, QA_TEST_TIMEOUT_MS)

/**
 * Adds the Ledger's second address with a Ledger in software, in the setup sheet that `press` opens (a click on a Set up button), closes the sheet
 * and checks that the standards router lists the account.
 */
async function addAccountInSheet (app: ElectronApplication, press: () => Promise<void>): Promise<void> {
  await press()
  const sheet = await waitConfirm(app, false)
  expect(await sheet.locator('.cs-headline').textContent()).toBe('Ledger setup')
  expect(await sheet.locator('.cs-shownby').getAttribute('title')).toBe(`Shown by Ledger (${LEDGER_ORIGIN})`)
  // Nothing here is a signature: no asker, no facts, no Reject or Confirm, and one Close.
  expect(await sheet.locator('.cs-facts, .cs-asker, .cs-reject, .cs-confirm').count()).toBe(0)
  expect(await sheet.locator('.cs-foot button').allTextContents()).toEqual(['Close'])
  expect(await waitFor(async () => (await windowViews(app, LEDGER_PANEL_URL)).panel?.visible === true, 30_000)).toBe(true)
  const panel = await waitForPageAt(app, LEDGER_PANEL_URL)
  await panel.waitForLoadState('load')
  await panel.waitForSelector('#setup:not([hidden])')
  expect(await panel.evaluate(async () => await (window as unknown as { orivonPanel: { context: () => Promise<unknown> } }).orivonPanel.context())).toBeNull()
  expect(await panel.locator('#signing').isHidden()).toBe(true)

  const ledger = await plugLedgerIn(panel)
  await panel.click('#setup-connect')
  await panel.waitForSelector('#addresses label')
  expect(await panel.locator('input[name=address]').count()).toBe(5)
  await panel.locator('input[name=address]').nth(1).check()
  await panel.click('#add')
  await panel.waitForSelector('#added li')
  const address = checksumAddress(ledger.addressDigits('m/44\'/60\'/0\'/0/1'))
  expect(await panel.locator('#added li').allTextContents()).toEqual([`Ledger ${address.slice(0, 6)}...${address.slice(-4)} (m/44'/60'/0'/0/1)`])

  await sheet.getByRole('button', { name: 'Close' }).click()
  expect(await waitFor(async () => await confirmGone(app), 30_000)).toBe(true)
  expect(await waitFor(async () => (await windowViews(app, LEDGER_PANEL_URL)).panel === null)).toBe(true)

  const listed = await asked(app, 'accountList') as Array<{ id: string, type: string, label: string }>
  expect(listed).toHaveLength(1)
  expect(listed[0]).toMatchObject({ type: 'ledger', label: `Ledger ${address.slice(0, 6)}...${address.slice(-4)}` })
}

it('adds an account from the Accounts list with a Ledger in software, and the standards router lists it once the sheet is closed', async () => {
  const run = await launchLedgerSite()
  try {
    const { app, chrome } = run
    const page = await openIntegrations(app, chrome, '/type/account')
    const row = page.locator('.irow', { hasText: 'Ledger' })
    // The Account lists no account, so the button reads Set up; the row and the Account's own page offer the same.
    await addAccountInSheet(app, async () => { await row.getByRole('button', { name: 'Set up: Ledger' }).click() })
    // The list reads the Account again and the button now says Open.
    expect(await waitFor(async () => (await row.getByRole('button', { name: 'Open: Ledger' }).count()) === 1, 30_000)).toBe(true)
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await run.close()
  }
}, QA_TEST_TIMEOUT_MS)

it('adds an account from the Account\'s own page, and its button now says Open', async () => {
  const run = await launchLedgerSite()
  try {
    const { app, chrome } = run
    const page = await openIntegrations(app, chrome, entryPath(LEDGER_ROW))
    const setup = page.locator('#section-setup')
    const button = (words: string): Locator => setup.getByRole('button', { name: `${words}: Ledger` })
    await button('Set up').waitFor()
    await addAccountInSheet(app, async () => { await button('Set up').click() })
    // The page reads the Account again, as the list does: the accounts are not in the registry, so nothing there says the page is out of date.
    expect(await waitFor(async () => (await button('Open').count()) === 1, 30_000)).toBe(true)
    expect(await button('Set up').count()).toBe(0)
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await run.close()
  }
}, QA_TEST_TIMEOUT_MS)
