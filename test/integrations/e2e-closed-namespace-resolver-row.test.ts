// A name under a namespace whose name resolver the build lists and the profile has not added is closed, says so, and Name resolution shows the resolver. One fixture packet declares `.fixturens`
// (a namespace no built-in resolver holds: `.eth` has one, which answers for itself) and asks for a code this build does not define, which no resolver may do, so its install is refused at every start and the packet is never added.
// Its files are the ones the listing records, so the namespace it declares is read from them and stays closed. Whatever way its install ends short of added (refused for any reason, cut short, given up, still being added), the spec names the
// outcome it saw and holds every state to the same words:
//   - `https://shop.fixturens/` opens the verifier's page for an unavailable site (the tab is titled "Cannot check this site right now") that says the resolver for .fixturens names is not added, with the
//     reason, that nothing was looked up in DNS and that Orivon tries again at the next start; never "no usable record";
//   - orivon://settings/integrations/type/name-resolution heads a group "Names ending .fixturens" with the resolver's row ("Not added: <reason>" with Try again, or "Being added now" with none)
//     above Orivon's row (off, never looked up in DNS), a grip on both, and no link or switch;
//   - placing Orivon above the resolver (Move to top) opens the namespace to the engine path, which the row says, and placing the resolver first again closes it;
//   - Try again, where the row offers it, runs the install again with its checks and the row stays, the packet still not added unless that try added it (then the group goes).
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
import { evaluateRetrying, findViewShowing, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { listFixtureSite, recordedOutcome, writeListing } from './preinstalled-support.js'

const PACKET = 'fixturens'
const SITE = 'closed-resolver.eth'
const ORIGIN = `https://${SITE}`
const OWNER = { kind: 'owner' as const, owner: `0x${'a1'.repeat(20)}` }
const HEADING = 'Names ending .fixturens'
const HOST = 'shop.fixturens'
const ROW_NAME = `Name resolver from ${SITE}`
const TRY_AGAIN = /^Try adding .* again/
/** A code no definition of this build holds: a name resolver that uses it is refused at install, since what it would reach is unknown. */
const UNDEFINED_CODE = 'FIXTURE_TABLE_0_1'

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

const groupOf = (page: Page): Locator => page.locator('section.group', { has: page.locator('h3.group-head', { hasText: HEADING }) })

/** The words under the name of the group's row at `at`. */
const wordsAt = async (page: Page, at: number): Promise<string> => (await groupOf(page).locator('.irow').nth(at).locator('.row-pending').textContent()) ?? ''

it('[app:integration-closed-namespace-row] a resolver the build lists that is not added closes its namespace with words that say so, and Name resolution lists it with Try again and the engine row to place', async () => {
  const files = await withDeclaredTree(fixturensResolverFiles({ appId: `orivon.${PACKET}`, namespaces: ['.fixturens'], uses: [{ code: UNDEFINED_CODE, why: 'To look names up in a table this build does not define.' }] })) as Record<string, string>
  const listing = writeListing([], [await listFixtureSite(SITE, ['fixturens'], files, OWNER, PACKET)])
  const first = await launchShell({ env: listing.env })
  const app = first.app
  try {
    const userData = profileDirOf(app) ?? ''
    // The first try has ended, however it ended: its outcome is named in every message below, and a packet that was added leaves no namespace to close.
    await waitFor(() => { const outcome = recordedOutcome(userData, ORIGIN); return outcome !== undefined && outcome !== 'started' }, 120_000)
    const saw = String(recordedOutcome(userData, ORIGIN))
    expect(saw, `the packet was added (${saw}), so its namespace is open and there is nothing to close`).not.toMatch(/^(installed|present)$/)

    // The page of a name under the closed namespace.
    await clickAddressBarRetrying(first.chrome, `https://${HOST}/`)
    const opened = await waitForTab(first.chrome, { address: HOST, title: 'Cannot check this site right now' }, 60_000)
    expect(opened.ok, `${saw}: ${JSON.stringify(opened.info)}`).toBe(true)
    const view = findViewShowing(app, first.chrome, `https://${HOST}/`)
    if (view === undefined) throw new Error('no view shows the name')
    const text = (await evaluateRetrying(view, () => document.body.innerText)).replace(/\s+/g, ' ')
    expect(text, saw).toContain('is not added (')
    expect(text, saw).toContain('Nothing was looked up in DNS')
    expect(text, saw).toContain('tries to add it again the next time it starts')
    expect(text, saw).not.toContain('no usable record')

    // The group: the resolver's row above Orivon's row.
    const page = await openIntegrations(app, first.chrome, '/type/name-resolution')
    await groupOf(page).waitFor()
    const rows = groupOf(page).locator('.irow')
    expect(await rows.count(), saw).toBe(2)
    expect(await rows.nth(0).locator('.row-name').textContent()).toBe(ROW_NAME)
    const resolverWords = await wordsAt(page, 0)
    const offersTryAgain = resolverWords.startsWith('Not added: ')
    expect(offersTryAgain || resolverWords.startsWith('Being added now'), `${saw}: ${resolverWords}`).toBe(true)
    expect(await rows.nth(0).getByRole('button', { name: TRY_AGAIN }).count(), `${saw}: ${resolverWords}`).toBe(offersTryAgain ? 1 : 0)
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

    // Try again is the ordinary install: it runs again with every check, and the packet is still not added unless this try added it.
    if (offersTryAgain) {
      await groupOf(page).locator('.irow').nth(0).getByRole('button', { name: TRY_AGAIN }).click()
      const ended = await waitFor(() => { const outcome = recordedOutcome(userData, ORIGIN); return outcome !== undefined && outcome !== 'started' }, 60_000)
      const after = String(recordedOutcome(userData, ORIGIN))
      expect(ended, `the try did not end: ${after}`).toBe(true)
      if (!/^(installed|present)$/.test(after)) expect(await groupOf(page).locator('.irow').count(), `${saw} then ${after}`).toBe(2)
    }
  } finally {
    await closeElectron(app)
    listing.dispose()
  }
}, QA_TEST_TIMEOUT_MS)
