// The Available networks popup in the running shell, while the run switches the Helios package off: Helios runs as a package, so its row
// draws a card only when it fails or waits, and a row that is off does neither; the integrations that need an Ethereum node say so.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/helios/e2e/e2e-networks-popup-no-card.test.ts
import { afterAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors, closeElectron } from '../../../../test/support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { cardOf, openPopup } from '../../../../test/support/networks-popup-support.js'
import { evaluateRetrying, waitFor } from '../../../../test/support/smoke-helpers.mjs'

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

it('has no Helios card while the run switches the package off, and the integrations that need an Ethereum node say so', async () => {
  const { app, chrome } = await launchShell()
  try {
    const popup = await openPopup(app, chrome)
    // Helios runs as a package: its row draws a card only when it fails or waits, and a row that is off does neither, so the popup holds no card for it, in the nodes' list or under it.
    expect(await cardOf(popup, 'light-client')).toBeUndefined()
    expect(await popup.locator('.integration-card[data-id^="https://helios.orivon.eth#"]').count()).toBe(0)
    // What the switch leaves undone is told where it is felt: a package that needs an Ethereum node has the card that says none answers.
    const waiting = async (): Promise<string[]> => await evaluateRetrying(popup, () => Array.from(document.querySelectorAll<HTMLElement>('#integrations .integration-card .card-state')).map((state) => state.textContent ?? ''))
    expect(await waitFor(async () => (await waiting()).includes('Needs setup: no Ethereum node'))).toBe(true)
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)
