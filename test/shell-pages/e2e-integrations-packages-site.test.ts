// A package a site offers, on "All packages" and its own Info page in Settings > Integrations: the grid holds the shipped packages and this one, a chip keeps the
// packages that hold its types, and Info says where it comes from, shows the description as text only (markup a site wrote stays words), its grants read-only
// (a state, never a switch: a protocol that declares an `https.connect` pattern shows it as a required row in the words the install question used), its integrations
// by type each linking to the integration's own page, and the section's search opens it by its title. The site is the fixture of
// test/apps/integrations/fixture-protocol/, with a search engine, a `package` block and a server pattern laid over its manifest.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/shell-pages/e2e-integrations-packages-site.test.ts
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { offerCapability } from '../../src/main/consent/capability-row.js'
import { principalManifest } from '../../src/main/integrations/principal-manifest.js'
import type { Integration } from '../../src/contracts/index.js'
import { fixtureProtocolSiteFiles } from '../apps/integrations/fixture-protocol/site.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, runPhase } from '../support/e2e-helpers.js'
import { backLink, openIntegrations } from '../support/integrations-page-support.js'
import { assertNoElectronSurvivors, closeElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { answerQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { findChrome, waitFor } from '../support/smoke-helpers.mjs'
import { launchPhase, ownedByPublisher, startRig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { outcome, startInstall } from '../integrations/install-seam-support.js'
import { ORIGIN_A, SITE_A } from '../integrations/protocol-support.js'

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 2 + DEFAULT_ACTION_TIMEOUT_MS * 20 + APP_CLOSE_RACE_MS * 2 + 240_000
const PACKAGE_NAME = 'com.example.fixture.pricing'
const TITLE = 'Pricing shelf'
const INDEX = 'orivon://settings/integrations'
const SERVER = 'alpha.fixserver.example:443'
const CAPABILITIES = { net: { https: { connect: [SERVER] } } }
const MARKUP = 'Reads <b>prices</b> from public feeds.'
const SCRIPT = 'Nothing <script>window.pricingRan = true</script> leaves the browser.'

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

/** The words of the row a site's prompt draws for the server pattern: what the package's page must read for the protocol's grant. */
const SERVER_WORDS = offerCapability(principalManifest({ type: 'protocol', id: 'priced', name: 'Priced protocol', schemes: ['fixpriced'], capabilities: CAPABILITIES } as unknown as Integration, '1.0.0'), 'https.connect')?.message ?? ''

/** The fixture site that offers a protocol that reaches one server by an `https.connect` pattern and a search engine, named `PACKAGE_NAME` and described by a `package` block. */
function pricingSite (): Record<string, string> {
  const files = fixtureProtocolSiteFiles({
    appId: PACKAGE_NAME,
    protocolId: 'priced',
    protocolName: 'Priced protocol',
    scheme: 'fixpriced',
    capabilities: CAPABILITIES
  })
  const manifest = JSON.parse(files['.well-known/orivon.json'] as string) as { integrations: unknown[] }
  return {
    ...files,
    '.well-known/orivon.json': JSON.stringify({
      ...manifest,
      name: TITLE,
      package: { summary: 'Prices from two feeds', description: `${MARKUP}\n${SCRIPT}`, homepage: 'https://example.com/pricing' },
      integrations: [...manifest.integrations, { type: 'search', id: 'pricefinder', name: 'Price finder', url: 'https://finder.example/?q=%s' }]
    })
  }
}

const card = (page: Page, name: string) => page.locator(`.pwo-cap[data-package="${name}"]`)
const chip = (page: Page, label: string) => page.locator('.pwo-chip', { hasText: new RegExp(`^${label}\\s*\\d+$`) })

it('lists the package a site offers beside the shipped ones, keeps it under the chips of the types it holds, and draws its Info page with its origin, its description as text, its grants read-only and each integration linking to its own page', async () => {
  await runPhase('packages-site', async (check) => {
    const rig = await startRig({ a: await withDeclaredTree(pricingSite()) }, {})
    let app: ElectronApplication | undefined
    try {
      app = await launchPhase(rig, { names: { [SITE_A]: 'a' }, owners: ownedByPublisher(SITE_A) })
      const running = app
      await stubNativeDialogs(running)
      await startInstall(running, ORIGIN_A)
      await waitQuestion(running, 90_000)
      await answerQuestion(running, 'Add to browser')
      const added = await outcome(running, 1)
      check(`the site is added with both of its integrations (${JSON.stringify(added)})`, added.outcome === 'installed' && added.ids?.length === 2)

      const page = await openIntegrations(running, findChrome(running), '/packages')
      await page.locator('.pwo-grid').waitFor()
      await card(page, PACKAGE_NAME).waitFor()
      check('All packages holds a shipped package and the one the site offers', await card(page, 'orivon.ipfs').count() === 1 && await card(page, PACKAGE_NAME).count() === 1)
      check('the offered package\'s card is the shelf\'s card: its title and its origin', await card(page, PACKAGE_NAME).locator('.pwo-cname').textContent() === TITLE && (await card(page, PACKAGE_NAME).locator('.pwo-orig').textContent())?.startsWith(`From ${SITE_A}`) === true)

      await chip(page, 'Protocols').click()
      check('the chip of the protocols keeps the package, which holds one', await waitFor(async () => await chip(page, 'Protocols').getAttribute('aria-pressed') === 'true') && await card(page, PACKAGE_NAME).count() === 1)
      await chip(page, 'Name resolution').click()
      check('the chip of the name resolvers drops it, which holds none', await waitFor(async () => await card(page, PACKAGE_NAME).count() === 0))
      await chip(page, 'Search').click()
      check('the chip of the search engines keeps it', await waitFor(async () => await card(page, PACKAGE_NAME).count() === 1))

      await card(page, PACKAGE_NAME).getByRole('link', { name: `Info about ${TITLE}` }).click()
      check('Info of the package opens at its own address', await waitFor(() => page.url() === `${INDEX}/package/${PACKAGE_NAME}`))
      await page.locator('.pwo-pkg .pwo-hero').waitFor()
      check('the page is headed by the package\'s title and its name in mono', await page.locator('.pwo-htitle').textContent() === TITLE && await page.locator('.pwo-hmeta code').textContent() === PACKAGE_NAME)
      check('back goes to All packages, where the person came from', await backLink(page).textContent() === 'All packages')

      const origin = page.locator('.pwo-origin')
      check(`the origin names the site that offers it and links to it (${await origin.textContent() ?? ''})`, (await origin.textContent())?.startsWith(`From ${SITE_A}`) === true && await origin.locator('a').getAttribute('href') === `${ORIGIN_A}/`)
      check('the site\'s homepage is a plain link', await page.locator('.pwo-dl a', { hasText: 'example.com' }).getAttribute('href') === 'https://example.com/pricing')
      check('no Open GUI: the package has no page of its own', await page.getByRole('link', { name: 'Open GUI' }).count() === 0)

      const about = page.locator('.pwo-card', { has: page.locator('.pwo-sh', { hasText: 'About this package' }) })
      check('the summary leads the description', await about.locator('.pwo-lead').textContent() === 'Prices from two feeds')
      check(`the description is text: the markup it holds is read as words (${await about.locator('.pwo-txt').allTextContents()})`, JSON.stringify(await about.locator('.pwo-txt').allTextContents()) === JSON.stringify([MARKUP, SCRIPT]))
      check('and made no element and ran nothing', await about.locator('.pwo-txt b, .pwo-txt script').count() === 0 && await page.evaluate(() => (window as unknown as { pricingRan?: boolean }).pricingRan === undefined))

      const grants = page.locator('.pwo-card', { has: page.locator('.pwo-sh', { hasText: 'What it may do' }) })
      await grants.locator('.grant-state').first().waitFor()
      const stateOf = async (words: string): Promise<string> => (await grants.locator('li', { hasText: words }).locator('.grant-state').allTextContents()).join()
      check(`the server its declaration names is listed in the install question's words and reads "Required" (${SERVER_WORDS}: ${await stateOf(SERVER_WORDS)})`, SERVER_WORDS !== '' && await grants.locator('li', { hasText: SERVER_WORDS }).count() === 1 && await stateOf(SERVER_WORDS) === 'Required')
      check('every grant is a state, with no switch to press here', await grants.locator('li').count() === await grants.locator('.grant-state').count() && await grants.locator('.switch, button, input').count() === 0)

      const hrefs = await page.locator('a.pwo-irow.linked').evaluateAll((rows) => rows.map((row) => row.getAttribute('href') ?? ''))
      const expected = (added.ids ?? []).map((id) => `/integrations/entry/${encodeURIComponent(id)}`)
      check(`each of its two integrations is a row linking to its own page (${hrefs.join(', ')})`, hrefs.length === 2 && expected.every((href) => hrefs.includes(href)))
      const labels = await page.locator('.pwo-gl').evaluateAll((all) => all.map((label) => label.firstChild?.textContent ?? ''))
      check(`they are grouped by type (${labels.join(', ')})`, labels.length === 2 && labels.includes('Protocols') && labels.includes('Search'))
      check('none reads "Always on": both have rows', await page.locator('div.pwo-irow', { hasText: 'Always on' }).count() === 0)

      await page.locator('a.pwo-irow.linked', { hasText: 'Price finder' }).click()
      check('a row opens the integration\'s own page', await waitFor(() => page.url().startsWith(`${INDEX}/entry/`)) && await waitFor(async () => (await page.locator('.integrations-body').textContent())?.includes('Price finder') === true))

      // The search of Settings finds the package by its title and opens its Info.
      const box = page.getByRole('searchbox', { name: 'Search settings' })
      await box.fill('pricing shelf')
      const hit = page.locator('.hit', { has: page.locator('.hit-label', { hasText: new RegExp(`^${TITLE}$`) }) })
      await hit.first().waitFor()
      await hit.first().click()
      check('a search result opens the package\'s Info', await waitFor(() => page.url() === `${INDEX}/package/${PACKAGE_NAME}`) && await page.locator('.pwo-htitle').textContent() === TITLE)
    } finally {
      if (app !== undefined) await closeElectron(app)
      await rig.close()
    }
  })
}, TEST_TIMEOUT_MS)
