// The Standards type of orivon://settings/integrations in the running shell: one table with a row for each code the browser defines, each
// in its group with its meaning, package, origin and status; the switch of a row, which main keeps; the filter, the sort and the group
// cards; "Turn all on"; the PATH strip, which reads the first code that is off; and the way from a row to the standard's own page and to
// its package's Info page.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-integrations-standards-list.test.ts
import type { Locator, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { packagesHolding } from '../../src/main/integrations/builtins/packages.js'
import { standardId } from '../../src/main/integrations/builtins/standards.js'
import { groupOfModule } from '../../src/renderer/pages/integrations/standards-model.js'
import { OFFICIAL_MODULES } from '../../src/standards/official/index.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { openIntegrations, pressSwitch } from '../support/integrations-page-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { waitFor } from '../support/smoke-helpers.mjs'

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

const OFFICIAL = OFFICIAL_MODULES.length
/** How many codes the page groups under Money: the section each official module falls in, by the rule the page draws its group cards with. */
const MONEY = OFFICIAL_MODULES.filter((module) => groupOfModule(module) === 'Money').length
/** The code the table draws first: the first of the first group by the code's own letters, which the page sorts by. A build with no such code fails the first test. */
const FIRST_OF_FIRST_GROUP = OFFICIAL_MODULES.filter((module) => groupOfModule(module) === 'Networks').map((module) => ({ code: module.code, title: module.title })).sort((a, b) => a.code < b.code ? -1 : a.code > b.code ? 1 : 0)[0]
/** The package the build's own table holds that first code's row in: what its Package cell and the link of that cell must name. */
const EXPECTED_PACKAGE = FIRST_OF_FIRST_GROUP === undefined ? undefined : packagesHolding({ id: standardId(FIRST_OF_FIRST_GROUP.code), name: FIRST_OF_FIRST_GROUP.title })[0]
const rowOf = (page: Page, code: string): Locator => page.locator('.std-row').filter({ has: page.locator('.std-cd', { hasText: new RegExp(`^${code}$`) }) })
const codes = async (page: Page): Promise<string[]> => await page.locator('.std-row .std-cd').allTextContents()
const shownCount = async (page: Page): Promise<string> => (await page.locator('.std-n').textContent()) ?? ''
const decided = async (page: Page): Promise<string> => (await page.locator('.std-big').textContent()) ?? ''
const pathWords = async (page: Page): Promise<string> => (await page.locator('.path-strip').getAttribute('aria-label')) ?? ''
const card = (page: Page, name: string): Locator => page.locator('.std-gc').filter({ has: page.locator('.std-gb b', { hasText: new RegExp(`^${name}$`) }) })

it('lists every code the browser defines in its group, and turns each on or off with its switch, which main keeps', async () => {
  const { app, chrome } = await launchShell()
  try {
    const page = await openIntegrations(app, chrome, '/type/standard')
    await page.waitForSelector('.std-row')
    expect(await waitFor(async () => (await page.locator('.std-row').count()) === OFFICIAL)).toBe(true)
    // The Package column is filled once the packages are read, after the rows are drawn.
    expect(await waitFor(async () => (await page.locator('.std-pk').count()) === OFFICIAL)).toBe(true)
    expect(await decided(page)).toBe(`${String(OFFICIAL)} of ${String(OFFICIAL)} on`)
    expect(await page.locator('.std-gb b').allTextContents()).toEqual(['Networks', 'Names', 'Money', 'Accounts', 'Storage', 'Data and agents'])
    expect(FIRST_OF_FIRST_GROUP, 'the build defines a code that falls in the first group').toBeDefined()
    const [group, code, meaning, packageTitle, origin] = (await page.locator('.std-row').first().locator('.std-td').allTextContents()).slice(0, 5)
    expect([group, code, meaning, origin]).toEqual(['Networks', FIRST_OF_FIRST_GROUP?.code, FIRST_OF_FIRST_GROUP?.title, 'Built in'])
    // The package that holds the standard is shown by its own title, and the link of that cell goes to that package's Info page (the third test).
    expect(EXPECTED_PACKAGE, 'the build holds that code in a package').toBeDefined()
    expect(packageTitle, 'the cell names the package the build holds the code in').toBe(EXPECTED_PACKAGE?.title)
    expect(await page.locator('.std-row .web3-mark').count()).toBe(0)

    const price = rowOf(page, 'ETH_PRICE_0_1')
    expect(await price.locator('.switch input').getAttribute('aria-label')).toBe('ETH_PRICE_0_1 is on')
    await pressSwitch(price.locator('.switch input'))
    expect(await waitFor(async () => (await price.locator('.std-hl').textContent()) === 'Off')).toBe(true)
    expect(await decided(page)).toBe(`${String(OFFICIAL - 1)} of ${String(OFFICIAL)} on`)
    expect(await page.locator('.std-hn').textContent()).toBe('Off: ETH_PRICE_0_1. Everything else can be asked for.')
    expect(await pathWords(page)).toBe('Path of a request: A site asks for ETH_PRICE_0_1, it is off, so the request is refused.')
    expect(await card(page, 'Money').locator('.std-gb small').textContent()).toBe(`${String(MONEY - 1)} of ${String(MONEY)} on`)
    expect(await card(page, 'Money').locator('.std-ga').isDisabled()).toBe(false)
    expect(await card(page, 'Networks').locator('.std-ga').isDisabled()).toBe(true)

    await card(page, 'Money').locator('.std-ga').click()
    expect(await waitFor(async () => (await decided(page)) === `${String(OFFICIAL)} of ${String(OFFICIAL)} on`)).toBe(true)
    expect(await card(page, 'Money').locator('.std-ga').isDisabled()).toBe(true)
    expect(await page.locator('.std-hn').textContent()).toBe('Every standard is on, so every code can be asked for.')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('filters by what is typed and by a group, sorts by the head pressed, and moves the path to the first code shown', async () => {
  const { app, chrome } = await launchShell()
  try {
    const page = await openIntegrations(app, chrome, '/type/standard')
    expect(await waitFor(async () => (await page.locator('.std-row').count()) === OFFICIAL)).toBe(true)
    expect(await shownCount(page)).toBe(`Showing ${String(OFFICIAL)} of ${String(OFFICIAL)}`)

    await page.locator('.std-input').fill('names_0_')
    expect(await waitFor(async () => (await codes(page)).join() === 'NAMES_0_1,NAMES_0_2,NAMES_0_3')).toBe(true)
    expect(await shownCount(page)).toBe(`Showing 3 of ${String(OFFICIAL)}`)
    expect(await pathWords(page)).toBe('Path of a request: A site asks for NAMES_0_1, it is on, so it can be asked for.')
    await page.locator('.std-fc').click()
    expect(await waitFor(async () => (await page.locator('.std-row').count()) === OFFICIAL)).toBe(true)
    expect(await page.locator('.std-input').inputValue()).toBe('')

    await card(page, 'Storage').locator('.std-gb').click()
    expect(await waitFor(async () => (await codes(page)).join() === 'ETHFS_0_1,IPFS_0_1,IPFS_0_2,IPFS_0_3,SWARM_0_1,SWARM_0_2,SWARM_0_3,SWARM_0_4')).toBe(true)
    expect(await card(page, 'Storage').locator('.std-gb').getAttribute('aria-pressed')).toBe('true')

    await page.locator('.std-sh', { hasText: /^Standard$/ }).click()
    await page.locator('.std-sh', { hasText: /^Standard$/ }).click()
    expect(await waitFor(async () => (await codes(page)).join() === 'SWARM_0_4,SWARM_0_3,SWARM_0_2,SWARM_0_1,IPFS_0_3,IPFS_0_2,IPFS_0_1,ETHFS_0_1')).toBe(true)
    expect(await page.locator('.std-hd[aria-sort]').evaluateAll((heads) => heads.map((head) => head.getAttribute('aria-sort')))).toEqual(['none', 'descending', 'none', 'none', 'none', 'none'])
    expect(await page.locator('.std-hint').textContent()).toBe('Sorted by Standard, descending. A group name filters the table.')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('opens a standard\'s own page from its code, and its package\'s Info page from its package', async () => {
  const { app, chrome } = await launchShell()
  try {
    const page = await openIntegrations(app, chrome, '/type/standard')
    expect(await waitFor(async () => (await page.locator('.std-row').count()) === OFFICIAL)).toBe(true)
    await page.locator('.std-pk').first().waitFor()
    expect(EXPECTED_PACKAGE, 'the build holds the first code in a package').toBeDefined()
    expect(await page.locator('.std-pk').first().textContent(), 'the cell names the package the build holds the code in').toBe(EXPECTED_PACKAGE?.title)
    await page.locator('.std-pk').first().click()
    expect(await waitFor(async () => page.url().endsWith(`/integrations/package/${EXPECTED_PACKAGE?.name ?? ''}`)), `the link goes to the Info page of ${EXPECTED_PACKAGE?.name ?? ''}`).toBe(true)
    expect(await waitFor(async () => (await page.locator('.pwo-htitle').textContent().catch(() => null)) === EXPECTED_PACKAGE?.title), 'and that page is the package\'s own').toBe(true)
    const again = await openIntegrations(app, chrome, '/type/standard')
    await again.waitForSelector('.std-row')
    await rowOf(again, 'IPFS_0_1').locator('.std-cd').click()
    expect(await waitFor(async () => again.url().includes('/integrations/entry/'))).toBe(true)
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)
