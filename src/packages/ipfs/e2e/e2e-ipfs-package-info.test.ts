// The Info page of the IPFS package in Settings > Integrations, `orivon://settings/integrations/package/orivon.ipfs`: the package is one the build carries, so its Info page names the site it updates from, offers
// Open GUI, lists its integrations by type each linking to its own page (the IPFS protocol and the nodes among them), and goes back to where the person came from.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/ipfs/e2e/e2e-ipfs-package-info.test.ts
import type { Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { backLink, openIntegrations } from '../../../../test/support/integrations-page-support.js'
import { assertNoElectronSurvivors, closeElectron, mainOutput } from '../../../../test/support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { waitFor } from '../../../../test/support/smoke-helpers.mjs'

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

const INDEX = 'orivon://settings/integrations'
const ALL = `${INDEX}/packages`
const infoOf = (name: string): string => `${INDEX}/package/${name}`

const card = (page: Page, name: string) => page.locator(`.pwo-cap[data-package="${name}"]`)

/** The label of each group of the Info page, without the count it wears. */
const groupLabels = async (page: Page): Promise<string[]> => await page.locator('.pwo-gl').evaluateAll((labels) => labels.map((label) => label.firstChild?.textContent ?? ''))

it('shows IPFS on its Info page: its integrations by type each linking to its own page, Open GUI, and a way back to where the person came from', async () => {
  const { app, chrome } = await launchShell()
  try {
    const page = await openIntegrations(app, chrome, '/packages')
    await card(page, 'orivon.ipfs').waitFor()
    await card(page, 'orivon.ipfs').getByRole('link', { name: 'Info about IPFS' }).click()
    expect(await waitFor(() => page.url() === infoOf('orivon.ipfs'))).toBe(true)
    await page.locator('.pwo-pkg .pwo-hero').waitFor()

    expect(await page.locator('.pwo-htitle').textContent()).toBe('IPFS')
    expect(await page.locator('.pwo-hmeta code').textContent()).toBe('orivon.ipfs')
    // The package the build carries is offered from the site its name is, so its origin wears the verified mark beside it.
    expect(await page.locator('.pwo-origin').textContent()).toBe('From ipfs.orivon.eth Verified name')
    expect(await page.locator('.pwo-origin .pwo-verified').count()).toBe(1)
    expect(await page.locator('.pwo-level').count()).toBe(0)
    // Each integration of the package wears its own Web3 mark beside its name; the hero wears one only when every integration is at Level 4.
    const chips = await page.locator('a.pwo-irow.linked .pwo-mm .web3-mark').evaluateAll((marks) => marks.map((mark) => mark.getAttribute('aria-label') ?? ''))
    expect(chips.length).toBeGreaterThan(0)
    expect(chips.every((words) => words.startsWith('Integration level ') || words.startsWith('No Web3 Score provider has judged'))).toBe(true)
    expect(await page.locator('div.pwo-irow .pwo-mm').count()).toBe(0)
    expect(await page.locator('.pwo-hmeta .pwo-wm .web3-mark').count()).toBe(chips.length === await page.locator('a.pwo-irow.linked').count() && chips.every((words) => words.startsWith('Integration level 4')) ? 1 : 0)
    expect(await page.locator('.integrations-head').isHidden()).toBe(true)
    const play = page.locator('.pwo-hero').getByRole('link', { name: 'Open GUI' })
    expect(await play.getAttribute('href')).toBe('orivon://integrations/GUI/orivon.ipfs')
    expect(await page.locator('.pwo-card', { hasText: 'About this package' }).locator('.pwo-lead').textContent()).toContain('content')

    // It came from the list of every package, so that is where back goes.
    expect(await backLink(page).textContent()).toBe('All packages')
    expect(await backLink(page).getAttribute('aria-label')).toBe('Back to All packages')

    // The integrations of the package by type, each a link to its own page.
    await page.locator('.pwo-grp').first().waitFor()
    const labels = await groupLabels(page)
    expect(labels).toContain('Nodes')
    expect(labels).toContain('Protocols')
    const linked = page.locator('a.pwo-irow.linked')
    expect(await linked.count()).toBeGreaterThan(1)
    for (const href of await linked.evaluateAll((rows) => rows.map((row) => row.getAttribute('href') ?? ''))) expect(href).toMatch(/^\/integrations\/entry\/./)
    // The IPFS protocol is the package's own integration, a row like the rest: no member of it is the unlinked "Always on" line of a protocol that has no row.
    expect(await page.locator('div.pwo-irow').count()).toBe(0)
    expect(await page.locator('.pwo-card', { hasText: 'What it may do' }).textContent()).toContain('Read-only here')
    expect(await page.locator('.pwo-card .switch').count()).toBe(0)

    // A member opens its own page, and back from there goes to the index, as it did before packages.
    await linked.first().click()
    expect(await waitFor(() => page.url().startsWith(`${INDEX}/entry/`))).toBe(true)

    // Back from Info goes to All packages, and from All packages to the index.
    await page.goBack()
    expect(await waitFor(() => page.url() === infoOf('orivon.ipfs'))).toBe(true)
    await page.locator('.pwo-pkg .pwo-hero').waitFor()
    await backLink(page).click()
    expect(await waitFor(() => page.url() === ALL)).toBe(true)
    await page.locator('.pwo-grid').waitFor()
    await backLink(page).click()
    expect(await waitFor(() => page.url() === INDEX)).toBe(true)

    // From the shelf's own Info link, back goes to the index.
    await card(page, 'orivon.ipfs').getByRole('link', { name: 'Info about IPFS' }).click()
    expect(await waitFor(() => page.url() === infoOf('orivon.ipfs'))).toBe(true)
    await page.locator('.pwo-pkg .pwo-hero').waitFor()
    expect(await backLink(page).textContent()).toBe('Integrations')
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)
