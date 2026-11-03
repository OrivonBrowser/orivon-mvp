// The Ledger Account fixture installed from a site and run by the browser: its hidden host answers ACCOUNT_0_1 and tells its panel, which the
// confirmation sheet draws in the host's session, where the person is on the three steps. With no Ledger plugged in the panel says so and offers to
// connect one. The device itself is proved without a browser (ledger-account-protocol.test.ts, ledger-account-signing.test.ts); a real Nano X
// is the practice test.
//
//   node scripts/build-e2e.mjs && node scripts/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-ledger-account-panel.test.ts
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication } from 'playwright'
import { finishConfirm } from '../support/confirm-support.js'
import { assertNoElectronSurvivors, mainOutput } from '../support/launch-electron.mjs'
import { QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { seam } from './channel-support.js'
import { LEDGER_PRINCIPAL, launchLedgerSite, openLedgerSheet } from './ledger-account-support.js'

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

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

// Owed once the panel draws outside a signature: opening add-account.html in a tab and adding an address must show in the routed accountList.
it.todo('lists an account added from the add-account page, through the standards router')
