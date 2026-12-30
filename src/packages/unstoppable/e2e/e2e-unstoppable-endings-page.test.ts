// The endings of a resolver that serves well over a hundred, on the Integrations pages of a fresh profile: Name resolution lists them together and draws the chosen one whole, `.og` stays a
// group of its own where this resolver stands last, and the switch of the resolver's own page turns every ending off in one change.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/unstoppable/e2e/e2e-unstoppable-endings-page.test.ts
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication } from 'playwright'
import { readInstalledEntries } from '../../../main/integrations/registry-store.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { ENDINGS } from '../integration/endings.js'
import { openIntegrations } from '../../../../test/support/integrations-page-support.js'
import { assertNoElectronSurvivors, closeElectron } from '../../../../test/support/launch-electron.mjs'
import { findChrome, waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { launchPhase, profileOf, rigsEnv, startRig } from '../../../../test/web3/app-update-support.js'
import type { Rig } from '../../../../test/web3/app-update-support.js'

const ID = 'https://unstoppable.orivon.eth#unstoppable'
const NAMES = 'orivon://settings/integrations/type/name-resolution'

let app: ElectronApplication | undefined
let rig: Rig | undefined

afterAll(async () => {
  if (app !== undefined) await closeElectron(app)
  await rig?.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

it('lists the endings of one resolver together, draws the chosen one, and one switch turns them all off', async () => {
  rig = await startRig({ site: { 'index.html': '<title>site</title>' } }, {})
  app = await launchPhase(rig, { names: {}, env: rigsEnv(rig) })
  const running = app
  const rows = (): IntegrationEntry[] => readInstalledEntries(profileOf(running)).filter((entry) => entry.id === ID)
  expect(await waitFor(() => rows().length === ENDINGS.length, 60_000)).toBe(true)

  const page = await openIntegrations(running, findChrome(running))
  const go = async (address: string): Promise<void> => { await page.evaluate((to) => { location.href = to }, address) }
  const heads = async (): Promise<string[]> => await page.locator('.groups .group-head').allTextContents()

  // `.og` has resolvers of its own before this one, so it is drawn whole and is not in the list.
  await go(NAMES)
  await page.locator('.endings').waitFor()
  const listed = ENDINGS.filter((ending) => ending !== 'og').map((ending) => `.${ending}`)
  expect(await page.locator('.endings .ending').allTextContents()).toEqual(listed)
  expect(await heads()).toEqual(['Names ending .eth', 'Names ending .og', 'Names ending .wei', `Names ending ${String(listed[0])}`, 'Every other name'])

  expect(await page.locator('.set-head').allTextContents()).toEqual([`${String(listed.length)} endings of Unstoppable Domains`])

  await page.locator('.endings').getByRole('link', { name: '.crypto', exact: true }).click()
  expect(await waitFor(() => page.url() === `${NAMES}?ending=.crypto`)).toBe(true)
  expect(await waitFor(async () => (await heads()).includes('Names ending .crypto'))).toBe(true)
  expect(await page.locator('.endings .ending[aria-current="true"]').allTextContents()).toEqual(['.crypto'])

  await go(`orivon://settings/integrations/entry/${encodeURIComponent(ID)}`)
  await page.locator('label.entry-state').click()
  expect(await waitFor(() => rows().every((row) => row.state === 'off'))).toBe(true)
  await go(NAMES)
  await page.locator('.endings').waitFor()
  expect(await waitFor(async () => await page.locator('.endings .ending.off').count() === listed.length)).toBe(true)

  await go(`orivon://settings/integrations/entry/${encodeURIComponent(ID)}`)
  await page.locator('label.entry-state').click()
  expect(await waitFor(() => rows().every((row) => row.state === 'on'))).toBe(true)
}, QA_TEST_TIMEOUT_MS * 2)
