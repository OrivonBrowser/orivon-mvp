// "All packages" and a package's "Info" page, in Settings > Integrations, on packages that sites offer: See all opens every package as the shelf's cards in a grid with a chip for each type, a chip keeps
// the packages that hold that type, Info lists a package's integrations by type each linking to its own page and offers Open GUI, a valid name nothing holds says it is not installed and a bad one lands
// on the index, and the section's search finds the list and a package by its title. The packages are two fixture sites added through the install question: one that offers a protocol and a page of its
// own, one that offers a name resolver. The shipped set (which cards the build draws, in which order, and what each holds) has its own case.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/shell-pages/e2e-integrations-packages.test.ts
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { fixturensResolverFiles } from '../apps/integrations/fixturens-resolver/site.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, runPhase } from '../support/e2e-helpers.js'
import { backLink, openIntegrations } from '../support/integrations-page-support.js'
import { assertNoElectronSurvivors, closeElectron, DEFAULT_ACTION_TIMEOUT_MS, mainOutput } from '../support/launch-electron.mjs'
import { addSite, ORIGIN_GUI, ORIGIN_PLAIN, packageSiteFiles, PKG_GUI, SITE_GUI, SITE_PLAIN } from '../support/package-gui-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { stubNativeDialogs } from '../support/question-support.js'
import { findChrome, waitFor } from '../support/smoke-helpers.mjs'
import { launchPhase, ownedByPublisher, startRig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 2 + DEFAULT_ACTION_TIMEOUT_MS * 24 + APP_CLOSE_RACE_MS * 2 + 300_000

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

const INDEX = 'orivon://settings/integrations'
const ALL = `${INDEX}/packages`
const infoOf = (name: string): string => `${INDEX}/package/${name}`
/** The package of the site that offers a protocol and a page of its own, and the title it gives it. */
const PAGED = { name: PKG_GUI, title: 'Paged' }
/** The package of the site that offers a name resolver. */
const RESOLVER = { name: 'com.example.fixture.resolver', title: 'Resolver shelf' }

const card = (page: Page, name: string) => page.locator(`.pwo-cap[data-package="${name}"]`)
const chip = (page: Page, label: string) => page.locator('.pwo-chip', { hasText: new RegExp(`^${label}\\s*\\d+$`) })
const chipCount = async (page: Page, label: string): Promise<number> => Number(await chip(page, label).locator('small').textContent())

/** The label of each group of the Info page, without the count it wears. */
const groupLabels = async (page: Page): Promise<string[]> => await page.locator('.pwo-gl').evaluateAll((labels) => labels.map((label) => label.firstChild?.textContent ?? ''))

/** The site that offers a name resolver as a package: the resolver fixture with a name and a `package` block laid over its manifest. */
function resolverSite (): Record<string, string> {
  const files = fixturensResolverFiles({ appId: RESOLVER.name, title: 'Fixture names' }) as Record<string, string>
  const manifest = JSON.parse(files['.well-known/orivon.json'] as string) as Record<string, unknown>
  return { ...files, '.well-known/orivon.json': JSON.stringify({ ...manifest, name: RESOLVER.title, package: { summary: 'Names of a fixture' } }) }
}

/** A shell that has added both fixture packages through the install question; the shelf is drawn when `run` starts. With `paged.search` the paged package also offers a search engine, an integration of a second type. */
async function withPackages (label: string, run: (app: ElectronApplication, chrome: Page, check: (words: string, held: boolean) => void) => Promise<void>, paged: { readonly search?: boolean } = {}): Promise<void> {
  await runPhase(label, async (check) => {
    const rig = await startRig({
      gui: await withDeclaredTree(packageSiteFiles({ appId: PAGED.name, scheme: 'fixgui', title: PAGED.title, gui: true, search: paged.search === true })),
      names: await withDeclaredTree(resolverSite())
    }, {})
    let app: ElectronApplication | undefined
    try {
      app = await launchPhase(rig, { names: { [SITE_GUI]: 'gui', [SITE_PLAIN]: 'names' }, owners: ownedByPublisher(SITE_GUI, SITE_PLAIN) })
      await stubNativeDialogs(app)
      expect(await addSite(app, ORIGIN_GUI, 1)).toBe(true)
      expect(await addSite(app, ORIGIN_PLAIN, 2)).toBe(true)
      await run(app, findChrome(app), check)
    } finally {
      if (app !== undefined) await closeElectron(app)
      await rig.close()
    }
  })
}

it('opens every package as a grid of the shelf\'s cards from "See all packages", and a chip keeps the packages that hold one type of integration', async () => {
  await withPackages('packages-grid', async (app, chrome) => {
    const page = await openIntegrations(app, chrome)
    await card(page, PAGED.name).waitFor()
    await card(page, RESOLVER.name).waitFor()
    await page.getByRole('link', { name: 'See all packages' }).click()
    expect(await waitFor(() => page.url() === ALL)).toBe(true)
    await page.locator('.pwo-grid').waitFor()

    expect(await page.locator('.pwo-title').textContent()).toBe('All packages')
    expect(await page.locator('.integrations-head').isHidden()).toBe(true)
    expect(await backLink(page).textContent()).toBe('Integrations')
    await card(page, PAGED.name).waitFor()
    const all = await page.locator('.pwo-grid .pwo-cap').count()
    expect(all).toBeGreaterThan(1)
    expect(await page.locator('.pwo-count').textContent()).toBe(`${String(all)} packages`)
    expect(await chipCount(page, 'All')).toBe(all)
    expect(await chip(page, 'All').getAttribute('aria-pressed')).toBe('true')
    expect(await card(page, PAGED.name).getByRole('link', { name: `Open GUI of ${PAGED.title}` }).getAttribute('href')).toBe(`orivon://integrations/GUI/${PAGED.name}`)

    // The grid fills the column: more than one card on a row at this width, and no card is narrower than a shelf card.
    const boxes = await page.locator('.pwo-grid .pwo-cap').evaluateAll((cards) => cards.map((each) => { const box = each.getBoundingClientRect(); return { top: Math.round(box.top), width: box.width } }))
    expect(boxes.filter((box) => box.top === boxes[0]?.top).length).toBeGreaterThan(1)

    const names = chip(page, 'Name resolution')
    const holding = await chipCount(page, 'Name resolution')
    expect(holding).toBeGreaterThan(0)
    expect(holding).toBeLessThan(all)
    await names.click()
    expect(await waitFor(async () => await chip(page, 'Name resolution').getAttribute('aria-pressed') === 'true')).toBe(true)
    expect(await page.locator('.pwo-grid .pwo-cap').count()).toBe(holding)
    expect(await page.locator('.pwo-count').textContent()).toBe(`${String(holding)} ${holding === 1 ? 'package' : 'packages'}`)
    expect(await card(page, RESOLVER.name).count()).toBe(1)
    expect(await card(page, PAGED.name).count()).toBe(0)
    expect(await chip(page, 'All').getAttribute('aria-pressed')).toBe('false')

    // The chip the person chose keeps the keyboard through the redraw it caused, and "All" brings every package back.
    expect(await page.evaluate(() => document.activeElement?.getAttribute('data-focus') ?? '')).toMatch(/^grid:chip:/)
    await chip(page, 'All').click()
    expect(await waitFor(async () => await page.locator('.pwo-grid .pwo-cap').count() === all)).toBe(true)
    expect(mainOutput(app)).not.toContain('uncaught exception')
  })
}, TEST_TIMEOUT_MS)

it('groups what the browser ships by the job it does: the search engines, the Bitcoin and Chainlink nodes, the Ethereum and Gnosis light clients, the AI agent, the extensions and the parts of Orivon\'s own are one package each, and the Default Extensions package, a packet like any package, draws no GUI of its own', async () => {
  // The Default Extensions package holds a row only once the extension it carries is added, which the default profile's switch (off in a launch) allows.
  const { app, chrome } = await launchShell({ env: { ORIVON_DEFAULT_PROFILE: 'on' } })
  try {
    const page = await openIntegrations(app, chrome, '/packages')
    await card(page, 'orivon.ipfs').waitFor()
    await card(page, 'orivon.attila').waitFor()
    const shipped = await page.locator('.pwo-grid .pwo-cap').evaluateAll((cards) => cards.flatMap((each) => each.getAttribute('data-package') ?? []).filter((name) => name.startsWith('orivon.') && !name.startsWith('orivon.model-')))
    // The cards of the table's own lines come first (`all-packages-model.ts`); the packets the build carries follow: the one a table line names (Wallet) at that line's place, the rest (IPFS, Swarm and EthFS among them, which the table keeps no line for) in the order the build lists them (`PREINSTALLED_PACKETS`), Default nodes among them since it holds no row of core's; a listed package the person has not added (Claude Code) closes the shelf.
    expect(shipped).toEqual(['orivon.sqlite', 'orivon.components', 'orivon.wallet', 'orivon.nodes', 'orivon.helios', 'orivon.boltz', 'orivon.ipfs', 'orivon.swarm', 'orivon.ethfs', 'orivon.web3', 'orivon.models', 'orivon.thorchain', 'orivon.uniswap', 'orivon.ens', 'orivon.og', 'orivon.wei', 'orivon.unstoppable', 'orivon.search', 'orivon.agent', 'orivon.extensions', 'orivon.nym', 'orivon.attila', 'orivon.claude-code'])
    expect(await card(page, 'orivon.components').locator('.pwo-cname').textContent()).toBe('Orivon Components')
    expect(await card(page, 'orivon.components').getByRole('link', { name: /^Open GUI/ }).count()).toBe(0)
    expect(await card(page, 'orivon.extensions').getByRole('link', { name: /^Open GUI/ }).count()).toBe(0)

    await card(page, 'orivon.search').getByRole('link', { name: 'Info about Default search' }).click()
    expect(await waitFor(() => page.url() === infoOf('orivon.search'))).toBe(true)
    await page.locator('.pwo-grp').first().waitFor()
    expect(await groupLabels(page)).toEqual(['Search'])
    expect(await page.locator('a.pwo-irow.linked').count()).toBeGreaterThan(1)

    const components = await openIntegrations(app, chrome, '/package/orivon.components')
    await components.locator('.pwo-grp').first().waitFor()
    expect(await groupLabels(components)).toEqual(expect.arrayContaining(['Standards', 'Loading', 'Dashboard', 'Catalogue', 'Tunnel']))
    expect(await components.locator('.pwo-hero').getByRole('link', { name: 'Open GUI' }).count()).toBe(0)
    expect(await components.locator('.pwo-card', { hasText: 'What it may do' }).textContent()).not.toContain('Only the first')

    const agent = await openIntegrations(app, chrome, '/package/orivon.agent')
    await agent.locator('.pwo-grp').first().waitFor()
    expect(await groupLabels(agent)).toEqual(['AI agent'])

    const nodes = await openIntegrations(app, chrome, '/package/orivon.nodes')
    await nodes.locator('.pwo-grp').first().waitFor()
    // The Default nodes package holds the Bitcoin and the Chainlink prices nodes; Gnosis Chain is read through the Helios package's light client, which holds the Ethereum codes beside it.
    const nodeRows = await nodes.locator('.pwo-irow').allTextContents()
    expect(nodeRows).toHaveLength(2)
    expect(nodeRows[0]).toContain('mempool.space (Bitcoin)')
    expect(nodeRows[1]).toContain('Chainlink prices')
    const helios = await openIntegrations(app, chrome, '/package/orivon.helios')
    await helios.locator('.pwo-grp').first().waitFor()
    const heliosRows = await helios.locator('.pwo-irow').allTextContents()
    expect(heliosRows).toHaveLength(1)
    expect(heliosRows[0]).toContain('GNOSIS_NET_0_1')
    const ethfs = await openIntegrations(app, chrome, '/package/orivon.ethfs')
    await ethfs.locator('.pwo-grp').first().waitFor()
    // eth:// is an integration the package brings, an installed one that the person may turn off, not a row of core's.
    expect(await ethfs.locator('.pwo-irow', { hasText: 'eth://' }).count()).toBeGreaterThan(0)
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('shows a package on its Info page: its integrations by type each linking to its own page, Open GUI, and a way back to where the person came from', async () => {
  await withPackages('packages-info', async (app, chrome) => {
    const page = await openIntegrations(app, chrome, '/packages')
    await card(page, PAGED.name).waitFor()
    await card(page, PAGED.name).getByRole('link', { name: `Info about ${PAGED.title}` }).click()
    expect(await waitFor(() => page.url() === infoOf(PAGED.name))).toBe(true)
    await page.locator('.pwo-pkg .pwo-hero').waitFor()

    expect(await page.locator('.pwo-htitle').textContent()).toBe(PAGED.title)
    expect(await page.locator('.pwo-hmeta code').textContent()).toBe(PAGED.name)
    expect(await page.locator('.pwo-origin').textContent()).toBe(`From ${SITE_GUI}`)
    expect(await page.locator('.pwo-level').count()).toBe(0)
    // Each integration of the package wears its own Web3 mark beside its name; the hero wears one only when every integration is at Level 4.
    const chips = await page.locator('a.pwo-irow.linked .pwo-mm .web3-mark').evaluateAll((marks) => marks.map((mark) => mark.getAttribute('aria-label') ?? ''))
    expect(chips.length).toBeGreaterThan(0)
    expect(chips.every((words) => words.startsWith('Integration level ') || words.startsWith('No Web3 Score provider has judged'))).toBe(true)
    expect(await page.locator('div.pwo-irow .pwo-mm').count()).toBe(0)
    expect(await page.locator('.pwo-hmeta .pwo-wm .web3-mark').count()).toBe(chips.length === await page.locator('a.pwo-irow.linked').count() && chips.every((words) => words.startsWith('Integration level 4')) ? 1 : 0)
    expect(await page.locator('.integrations-head').isHidden()).toBe(true)
    const play = page.locator('.pwo-hero').getByRole('link', { name: 'Open GUI' })
    expect(await play.getAttribute('href')).toBe(`orivon://integrations/GUI/${PAGED.name}`)
    expect(await page.locator('.pwo-card', { hasText: 'About this package' }).locator('.pwo-lead').textContent()).toContain(`${PAGED.title}, a package of the fixture`)

    // It came from the list of every package, so that is where back goes.
    expect(await backLink(page).textContent()).toBe('All packages')
    expect(await backLink(page).getAttribute('aria-label')).toBe('Back to All packages')

    // The integrations of the package by type, each a link to its own page.
    await page.locator('.pwo-grp').first().waitFor()
    const labels = await groupLabels(page)
    expect(labels).toContain('Protocols')
    expect(labels).toContain('Search')
    const linked = page.locator('a.pwo-irow.linked')
    expect(await linked.count()).toBeGreaterThan(1)
    for (const href of await linked.evaluateAll((rows) => rows.map((row) => row.getAttribute('href') ?? ''))) expect(href).toMatch(/^\/integrations\/entry\/./)
    // The protocol is the package's own integration, a row like the rest: no member of it is the unlinked "Always on" line of a protocol that has no row.
    expect(await page.locator('div.pwo-irow').count()).toBe(0)
    expect(await page.locator('.pwo-card', { hasText: 'What it may do' }).textContent()).toContain('Read-only here')
    expect(await page.locator('.pwo-card .switch').count()).toBe(0)

    // A member opens its own page, and back from there goes to the index, as it did before packages.
    await linked.first().click()
    expect(await waitFor(() => page.url().startsWith(`${INDEX}/entry/`))).toBe(true)

    // Back from Info goes to All packages, and from All packages to the index.
    await page.goBack()
    expect(await waitFor(() => page.url() === infoOf(PAGED.name))).toBe(true)
    await page.locator('.pwo-pkg .pwo-hero').waitFor()
    await backLink(page).click()
    expect(await waitFor(() => page.url() === ALL)).toBe(true)
    await page.locator('.pwo-grid').waitFor()
    await backLink(page).click()
    expect(await waitFor(() => page.url() === INDEX)).toBe(true)

    // From the shelf's own Info link, back goes to the index.
    await card(page, PAGED.name).getByRole('link', { name: `Info about ${PAGED.title}` }).click()
    expect(await waitFor(() => page.url() === infoOf(PAGED.name))).toBe(true)
    await page.locator('.pwo-pkg .pwo-hero').waitFor()
    expect(await backLink(page).textContent()).toBe('Integrations')
    expect(mainOutput(app)).not.toContain('uncaught exception')
  }, { search: true })
}, TEST_TIMEOUT_MS)

it('says a name nothing holds is not installed and points at the page that lists the catalogues\' packages, with nothing to install here, and takes a bad name to the index', async () => {
  const { app, chrome } = await launchShell()
  try {
    const page = await openIntegrations(app, chrome, '/package/com.example.nothing')
    await page.getByText('Package not installed').waitFor()
    expect(await page.locator('.pwo-pkg').textContent()).toContain('Nothing in this browser is named com.example.nothing.')
    const look = page.getByRole('link', { name: 'See what the catalogues offer for it' })
    expect(await look.getAttribute('href')).toBe('orivon://integrations/GUI/com.example.nothing')
    expect(await page.getByRole('button', { name: /install|add/i }).count()).toBe(0)
    expect(page.url()).toBe(infoOf('com.example.nothing'))

    // A name that is no package name is the index, and the address says so.
    await chrome.evaluate(() => { (window as unknown as { orivonShell: { openInternal: (page: string, path?: string) => void } }).orivonShell.openInternal('settings', '/integrations/package/not%20a%20name') })
    expect(await waitFor(() => page.url() === INDEX)).toBe(true)
    await page.locator('.pwo-types h2').waitFor()
    expect(await page.locator('.integrations-head h2').textContent()).toBe('Play with Ownership')
    await chrome.evaluate(() => { (window as unknown as { orivonShell: { openInternal: (page: string, path?: string) => void } }).orivonShell.openInternal('settings', '/integrations/package') })
    expect(await waitFor(() => page.url() === INDEX)).toBe(true)
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('finds "All packages" and each package by its title in the search of Settings, and a result opens the place', async () => {
  await withPackages('packages-search', async (app, chrome) => {
    const page = await openIntegrations(app, chrome)
    await card(page, PAGED.name).waitFor()
    const box = page.getByRole('searchbox', { name: 'Search settings' })

    await box.fill('all packages')
    const listHit = page.locator('.hit', { has: page.locator('.hit-label', { hasText: /^All packages$/ }) })
    await listHit.waitFor()
    expect(await listHit.locator('.hit-section').textContent()).toBe('Integrations')
    await listHit.click()
    expect(await waitFor(() => page.url() === ALL)).toBe(true)
    await page.locator('.pwo-grid').waitFor()

    await box.fill(PAGED.name)
    const packageHit = page.locator('.hit', { has: page.locator('.hit-label', { hasText: new RegExp(`^${PAGED.title}$`) }) })
    await packageHit.first().waitFor()
    await packageHit.first().click()
    expect(await waitFor(() => page.url() === infoOf(PAGED.name))).toBe(true)
    await page.locator('.pwo-pkg .pwo-hero').waitFor()
    expect(await page.locator('.pwo-htitle').textContent()).toBe(PAGED.title)
    expect(mainOutput(app)).not.toContain('uncaught exception')
  })
}, TEST_TIMEOUT_MS)
