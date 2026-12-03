// Name resolution lists each domain found for a proxy as a group of its own. A profile starts with `.tunnelled` found for the person's own proxy, and
// orivon://settings/integrations/type/name-resolution:
//   - heads a group "Names ending .tunnelled" before "Every other name", holding one row, Orivon, tagged "Built in engine", with the line "Through your
//     proxy, found automatically", a switch that is on and a Forget button, and no grip, no link to a page and no menu;
//   - switching it off says the names open nowhere and takes the group off the engine path of the name router; switching it on gives it back;
//   - Forget removes the group, the record and the file the profile keeps, and the group does not come back when the browser starts again.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-found-domains-page.test.ts
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Locator, Page } from 'playwright'
import { startSocks5Fixture } from '../../src/broker/route/tests/socks5-fixture.test-helpers.js'
import type { Socks5Fixture } from '../../src/broker/route/tests/socks5-fixture.test-helpers.js'
import { assertNoElectronSurvivors, closeElectron, profileDirOf } from '../support/launch-electron.mjs'
import { foundDomainsList, foundDomainsOnDisk, foundDomainsSeamReady, foundTable, seedFoundDomains } from '../support/found-domains-support.js'
import { openIntegrations } from '../support/integrations-page-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { waitFor } from '../support/smoke-helpers.mjs'

const HEADING = 'Names ending .tunnelled'
const HOST = 'shop.tunnelled'
const ON_WORDS = 'Through your proxy, found automatically'
const OFF_WORDS = 'Off, so these names open nowhere. Found automatically through your proxy'

let proxy: Socks5Fixture
let scratch = ''
let app: ElectronApplication | undefined

afterAll(async () => {
  if (app !== undefined) await closeElectron(app)
  await proxy?.close()
  if (scratch !== '') rmSync(scratch, { recursive: true, force: true })
  expect(await assertNoElectronSurvivors()).toEqual([])
})

beforeAll(async () => {
  scratch = mkdtempSync(join(tmpdir(), 'orivon-found-domains-page-'))
  proxy = await startSocks5Fixture({})
}, 60_000)

const groupOf = (page: Page): Locator => page.locator('section.group', { has: page.locator('h3.group-head', { hasText: HEADING }) })

/** The group's headings in the order drawn. */
const headings = async (page: Page): Promise<string[]> => await page.locator('section.group > h3.group-head').allTextContents()

it('[app:integration-found-domains] a domain found for the proxy is a group of Name resolution with the Orivon row, its line, a switch and Forget; off, its names open nowhere; forgotten, it is gone for good', async () => {
  const address = `127.0.0.1:${String(proxy.port)}`
  const first = await launchShell({
    seedProfile: async (userDataDir) => {
      writeFileSync(join(userDataDir, 'settings.json'), JSON.stringify({ version: 1, values: { 'network.route.proxy': address } }))
      seedFoundDomains(userDataDir, [{ domain: '.tunnelled', carrier: { kind: 'socks5', address } }])
    }
  })
  app = first.app
  const userData = profileDirOf(app) ?? ''
  expect(await waitFor(async () => await foundDomainsSeamReady(app as ElectronApplication))).toBe(true)

  const page = await openIntegrations(app, first.chrome, '/type/name-resolution')
  await groupOf(page).waitFor()
  const order = await headings(page)
  expect(order.indexOf(HEADING), `the group stands before Every other name: ${order.join(' | ')}`).toBeGreaterThan(-1)
  expect(order.indexOf(HEADING)).toBeLessThan(order.indexOf('Every other name'))

  const group = groupOf(page)
  const row = group.locator('.irow')
  expect(await row.count()).toBe(1)
  expect(await row.locator('.row-name').textContent()).toBe('Orivon')
  expect(await row.locator('.row-origin').textContent()).toBe('Built in engine')
  expect(await row.locator('.row-found').textContent()).toBe(ON_WORDS)
  expect(await row.locator('.row-health').textContent()).toBe('Working')
  expect(await row.locator('.switch input').isChecked()).toBe(true)
  expect(await row.locator('button', { hasText: 'Forget' }).count()).toBe(1)
  // Nothing to place and no page to open: no grip, no link, no menu, no Details.
  expect(await row.locator('.drag-grip, a.row-name, .btn.icon').count()).toBe(0)

  // Off: the names open nowhere, which the row says, and the name router gives the domain no engine path.
  await row.locator('.switch').click()
  expect(await waitFor(async () => (await row.locator('.row-found').textContent()) === OFF_WORDS)).toBe(true)
  expect(await row.locator('.switch input').isChecked()).toBe(false)
  expect(await waitFor(async () => (await foundDomainsList(app as ElectronApplication))[0]?.state === 'off')).toBe(true)
  const off = await foundTable(app, HOST)
  expect(off.snapshot.engine).not.toContain('tunnelled')
  expect(off.paths[HOST]).toBe('integration')

  await row.locator('.switch').click()
  expect(await waitFor(async () => (await row.locator('.row-found').textContent()) === ON_WORDS)).toBe(true)
  const on = await foundTable(app, HOST)
  expect(on.snapshot.engine).toContain('tunnelled')
  expect(on.paths[HOST]).toBe('engine')

  // Forget: the group, the record, the router's table and the file all lose it.
  await row.locator('button', { hasText: 'Forget' }).click()
  await groupOf(page).waitFor({ state: 'detached' })
  expect(await foundDomainsList(app)).toEqual([])
  const gone = await foundTable(app, HOST)
  expect(gone.snapshot.engine).not.toContain('tunnelled')
  expect(gone.snapshot.integration).not.toContain('tunnelled')
  expect(foundDomainsOnDisk(userData)).toEqual([])

  // A restart on the same profile keeps it gone.
  await closeElectron(app, { keepProfile: true })
  const second = await launchShell({ reuseProfile: userData })
  app = second.app
  expect(await waitFor(async () => await foundDomainsSeamReady(app as ElectronApplication))).toBe(true)
  const again = await openIntegrations(app, second.chrome, '/type/name-resolution')
  await again.locator('section.group', { has: again.locator('h3.group-head', { hasText: 'Every other name' }) }).waitFor()
  expect(await groupOf(again).count()).toBe(0)
  expect(await foundDomainsList(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)
