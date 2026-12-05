// A name under a namespace whose name resolver the build lists and the profile has not added is closed, says so, and Name resolution shows the resolver. One fixture packet declares `.eth`
// and its install is refused (its site answers nothing: no rig serves the name), so the profile's record holds it as refused. Then:
//   - `https://shop.eth/` opens a page that says the resolver for .eth names is not added, why, that nothing was looked up in DNS and that Orivon tries again at the next start; it never says
//     "no usable record";
//   - orivon://settings/integrations/type/name-resolution heads a group "Names ending .eth" with the resolver's row (Not added, the reason, Try again) above Orivon's row (off, never
//     looked up in DNS), a grip on both, and no link or switch;
//   - placing Orivon above the resolver (Move to top) opens the namespace to the engine path, which the row says, and placing the resolver first again closes it;
//   - Try again runs the install again with its checks: the record still says refused and the row is still there.
// Assumption, unverified: with no rig the install ends `refused-<code>` (a try the browser stopped, or a name that did not resolve, would end otherwise): the first check names the record's outcome.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-closed-namespace-resolver-row.test.ts
import { afterAll, expect, it } from 'vitest'
import type { Locator, Page } from 'playwright'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { fixturensResolverFiles } from '../apps/integrations/fixturens-resolver/site.mjs'
import { assertNoElectronSurvivors, closeElectron, profileDirOf } from '../support/launch-electron.mjs'
import { openIntegrations } from '../support/integrations-page-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { clickAddressBarRetrying } from '../support/e2e-helpers.js'
import { waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { listFixtureSite, recordedOutcome, writeListing } from './preinstalled-support.js'

const PACKET = 'fixturens'
const SITE = 'closed-resolver.eth'
const ORIGIN = `https://${SITE}`
const OWNER = { kind: 'owner' as const, owner: `0x${'a1'.repeat(20)}` }
const HEADING = 'Names ending .eth'
const HOST = 'shop.eth'
const ROW_NAME = `Name resolver from ${SITE}`

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

const groupOf = (page: Page): Locator => page.locator('section.group', { has: page.locator('h3.group-head', { hasText: HEADING }) })

/** The words under the name of the group's row at `at`. */
const wordsAt = async (page: Page, at: number): Promise<string> => (await groupOf(page).locator('.irow').nth(at).locator('.row-pending').textContent()) ?? ''

it('[app:integration-closed-namespace-row] a resolver the build lists that is not added closes its namespace with words that say so, and Name resolution lists it with Try again and the engine row to place', async () => {
  const files = await withDeclaredTree(fixturensResolverFiles({ appId: `orivon.${PACKET}`, namespaces: ['.eth'] })) as Record<string, string>
  const listing = writeListing([], [await listFixtureSite(SITE, ['fixturens'], files, OWNER, PACKET)])
  const first = await launchShell({ env: listing.env })
  const app = first.app
  try {
    const userData = profileDirOf(app) ?? ''
    expect(await waitFor(() => (recordedOutcome(userData, ORIGIN) ?? '').startsWith('refused-'), 120_000), `the packet is refused: ${String(recordedOutcome(userData, ORIGIN))}`).toBe(true)

    // The page of a name under the closed namespace.
    await clickAddressBarRetrying(first.chrome, `https://${HOST}/`)
    const opened = await waitForTab(first.chrome, { address: `https://${HOST}/` }, 60_000)
    expect(opened.ok, JSON.stringify(opened.info)).toBe(true)
    const text = await app.evaluate(async ({ webContents }, host) => {
      const contents = webContents.getAllWebContents().find((wc) => wc.getURL().includes(host))
      return contents === undefined ? '' : await contents.executeJavaScript('document.body.innerText') as string
    }, HOST)
    expect(text).toContain('is not added (')
    expect(text).toContain('Nothing was looked up in DNS')
    expect(text).toContain('tries to add it again the next time it starts')
    expect(text).not.toContain('no usable record')

    // The group: the resolver's row above Orivon's row.
    const page = await openIntegrations(app, first.chrome, '/type/name-resolution')
    await groupOf(page).waitFor()
    const rows = groupOf(page).locator('.irow')
    expect(await rows.count()).toBe(2)
    expect(await rows.nth(0).locator('.row-name').textContent()).toBe(ROW_NAME)
    expect(await wordsAt(page, 0)).toContain('Not added: ')
    expect(await rows.nth(0).getByRole('button', { name: /^Try adding .* again/ }).count()).toBe(1)
    expect(await rows.nth(1).locator('.row-name').textContent()).toBe('Orivon')
    expect(await wordsAt(page, 1)).toContain('never looked up in DNS')
    expect(await rows.locator('a.row-name, .switch').count()).toBe(0)
    expect(await rows.locator('.drag-grip').count()).toBe(2)

    // Placing Orivon above the resolver opens the namespace, and the row says so; placing the resolver first closes it again.
    await rows.nth(1).getByLabel('More for Orivon').click()
    await page.getByText('Move to top', { exact: true }).click()
    expect(await waitFor(async () => (await wordsAt(page, 0)).includes('are looked up in DNS')), `${await wordsAt(page, 0)}`).toBe(true)
    await groupOf(page).locator('.irow').nth(1).getByLabel(`More for ${ROW_NAME}`).click()
    await page.getByText('Move to top', { exact: true }).click()
    expect(await waitFor(async () => (await wordsAt(page, 1)).includes('never looked up in DNS')), `${await wordsAt(page, 1)}`).toBe(true)

    // Try again is the ordinary install: it runs again with every check, and the refusal stands.
    await groupOf(page).locator('.irow').nth(0).getByRole('button', { name: /^Try adding .* again/ }).click()
    expect(await waitFor(() => (recordedOutcome(userData, ORIGIN) ?? '').startsWith('refused-'), 60_000), String(recordedOutcome(userData, ORIGIN))).toBe(true)
    expect(await groupOf(page).locator('.irow').count()).toBe(2)
  } finally {
    await closeElectron(app)
    listing.dispose()
  }
}, QA_TEST_TIMEOUT_MS)
