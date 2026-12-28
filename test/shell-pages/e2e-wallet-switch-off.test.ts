// A site the person switched off in the wallet page's Connections view, in the running shell: its handle fails, its next request is asked even when its Web3 Score is Level 4, a Not now ends the
// asking for the visit, and a Level 4 site never switched off still connects without a question. The score provider is a loopback server; the pages are loopback origins in developer mode; the
// Account is the fixture Account of test/apps/integrations/test-account/ and the Ethereum Crypto the fixture Crypto of a site (test/apps/integrations/eth-crypto-fixture/), installed before any site connects.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/shell-pages/e2e-wallet-switch-off.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { activeTabId, closeSiteTab, visitInNewTab } from '../support/web3site-data-support.js'
import { LEVEL_4, ETH, siteCard, startListsRig } from '../support/wallet-page-lists-support.js'
import type { ListsRig } from '../support/wallet-page-lists-support.js'
import { bytesOf } from '../integrations/code-support.js'
import { callHeld, holdHandle } from '../integrations/use-support.js'

let rig: ListsRig

beforeAll(async () => {
  rig = await startListsRig({ fixtures: true })
  await stubNativeDialogs(rig.app)
}, 120_000)

afterAll(async () => {
  await rig?.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

it('switches a site off: its handle fails, its next request is asked even at Level 4, and a Level 4 site never switched off still connects without a question', async () => {
  const off = await rig.siteAt('lists-off', LEVEL_4)
  const stays = await rig.siteAt('lists-stays', LEVEL_4)
  expect(await rig.addressOf(stays), 'a Level 4 site is connected by the rule').toBeDefined()

  const opened = await visitInNewTab(rig.app, rig.chrome, `${off.origin}/`)
  await holdHandle(off.server, opened.view, ETH)
  expect(await callHeld(off.server, opened.view, 'getAddresses', [])).toBe('ok')

  const page = await rig.openWallet('/connections', 'Connections')
  const row = siteCard(page, off.origin)
  await row.waitFor()
  expect(await row.textContent()).toContain('Connected without a question because its Web3 Score is Level 4.')
  // A click, not uncheck(): the card is gone once the switch is off, and uncheck() waits to read the state of the element it pressed.
  await row.locator('.site-switch', { hasText: 'Connected' }).locator('input').click()
  expect(await waitFor(async () => (await siteCard(page, off.origin).count()) === 0)).toBe(true)
  expect(await siteCard(page, stays.origin).count()).toBe(1)

  // The handle the page held before is no longer let through.
  await rig.chrome.evaluate((id) => { document.querySelector<HTMLElement>(`.tab[data-id="${id}"]`)?.click() }, opened.tabId)
  expect(await waitFor(async () => (await activeTabId(rig.chrome)) === opened.tabId)).toBe(true)
  expect(await callHeld(off.server, opened.view, 'getAddresses', [])).not.toBe('ok')

  // Its next orivon.use is a question, not the rule again, also for a group it did not hold when it was switched off. A Not now ends the asking for the visit, so each is asked in a visit of its own.
  const other = rig.connect(off, opened.view, ['sign'], 'signMessage', [bytesOf('after switch-off')])
  const first = await waitQuestion(rig.app)
  await first.waitForSelector('.q:not(.arming)')
  expect(other.settled(), 'the call waits for the person').toBe(false)
  await answerQuestion(rig.app, 'Not now')
  await other.address
  await closeSiteTab(rig.app, rig.chrome, opened.tabId, off.origin)

  const again = await visitInNewTab(rig.app, rig.chrome, `${off.origin}/`)
  const asked = rig.connect(off, again.view)
  const question = await waitQuestion(rig.app)
  await question.waitForSelector('.q:not(.arming)')
  expect(asked.settled(), 'the call waits for the person').toBe(false)
  await answerQuestion(rig.app, 'Not now')
  expect(await asked.address).toBeUndefined()
  await closeSiteTab(rig.app, rig.chrome, again.tabId, off.origin)

  // The other Level 4 site is still connected without one.
  expect(await rig.addressOf(stays)).toBeDefined()
  expect(await noNativeDialogs(rig.app)).toEqual([])
}, QA_TEST_TIMEOUT_MS * 3)
