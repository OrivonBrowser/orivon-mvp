// A protocol a site offers for an address scheme, added from a real site in the real shell: the browser starts the protocol's own page in a
// host of its own, runs the tests of `PROTOCOL_0_1` through it before it asks, and adds the row as the one that opens its scheme. The
// Integrations page lists it under Protocols. A second site that offers the same scheme is added idle after the question about opening the
// scheme with it, and choosing it asks again. A site that declares a scheme no integration may serve (`https`) is turned away before anyone
// is asked, and so is a page that answers where the tests have it refuse. The sites are the fixtures of test/apps/integrations/fixture-protocol/.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-protocol-install.test.ts
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { assertNoElectronSurvivors, closeElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { findChrome, waitFor } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, runPhase } from '../support/e2e-helpers.js'
import { indexCount, indexRow, openFromIndex, openIntegrations } from '../support/integrations-page-support.js'
import { answerQuestion, noNativeDialogs, questionGone, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { launchPhase, profileOf, ownedByPublisher } from '../web3/app-update-support.js'
import type { Rig } from '../web3/app-update-support.js'
import { readInstalledEntries } from '../../src/main/integrations/registry-store.js'
import { rowIds, seam, startInstall } from './install-seam-support.js'
import { addedGrants, installedOutcomes, NAME_A, NAME_B, NAME_LAX, ORIGIN_A, ORIGIN_B, ORIGIN_LAX, ORIGIN_RESERVED, PROTOCOL_NAMES, protocolRows, SITE_A, SITE_B, startProtocolSites } from './protocol-support.js'

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + DEFAULT_ACTION_TIMEOUT_MS * 40 + APP_CLOSE_RACE_MS * 4 + 600_000
const REPLACE_TITLE = 'Open fixproto:// addresses with'
/** A row a site offered is named in the question beside its site, so that a row cannot pass for another by carrying its name. */
const SHOWN_A = `${NAME_A} (${SITE_A})`
const SHOWN_B = `${NAME_B} (${SITE_B})`
const GRANT_WORDS = 'Protocol: serves the pages of fixproto:// addresses in your browser, with no check by Orivon of what it sends'

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

it('[app:protocol-install-tests-before-it-adds-and-lists-under-protocols] a protocol is tested before it is added, listed under Protocols as the one that opens its scheme, and a second for the scheme is added idle after the question about opening it', async () => {
  await runPhase('protocol-install', async (check) => {
    let rig: Rig | undefined
    let app: ElectronApplication | undefined
    try {
      rig = await startProtocolSites()
      app = await launchPhase(rig, { names: PROTOCOL_NAMES, owners: ownedByPublisher(...Object.keys(PROTOCOL_NAMES)) })
      const running = app
      const chrome = findChrome(app) as Page
      await stubNativeDialogs(app)
      const userData = profileOf(app)

      // ---- 1. a site that also declares `https` is turned away before anyone is asked, and leaves nothing ----
      await startInstall(app, ORIGIN_RESERVED)
      const reserved = (await waitFor(async () => (await installedOutcomes(running)).length === 1, 90_000)) ? (await installedOutcomes(app))[0] : undefined
      const reason = reserved?.refusals?.[0]
      check(`the install is refused for the scheme it may not serve (${JSON.stringify(reserved)})`, reserved?.outcome === 'refused' && reserved.refusals?.length === 1 && reason?.code === 'reserved-scheme')
      check(`the words say which scheme and why (${reason?.words})`, reason?.words === 'https is not an address scheme an integration can serve here: the internet or Orivon already uses it.')
      check('nobody was asked, and nothing was written', await questionGone(app) && rowIds(userData).length === 0 && addedGrants(userData).length === 0)

      // ---- 2. a page that answers where the tests have it refuse is turned away the same way ----
      await startInstall(app, ORIGIN_LAX)
      const lax = (await waitFor(async () => (await installedOutcomes(running)).length === 2, 90_000)) ? (await installedOutcomes(app))[1] : undefined
      check(`it is refused for failing a test (${JSON.stringify(lax)})`, lax?.outcome === 'refused' && lax.refusals?.[0]?.code === 'conformance-failed')
      check(`the words name the code and how many tests failed (${lax?.refusals?.[0]?.words})`, lax?.refusals?.[0]?.words === `${NAME_LAX} did not pass the tests for PROTOCOL_0_1: 1 of 6 failed.`)
      check('nobody was asked, nothing was written, and no host of it is left', await questionGone(app) && rowIds(userData).length === 0 && addedGrants(userData).length === 0 && (await seam<unknown[]>(app, 'hosts')).length === 0)

      // ---- 3. a working protocol is tested, asked about once, and added as the one that opens its scheme ----
      await startInstall(app, ORIGIN_A)
      const adding = await waitQuestion(app, 90_000)
      await adding.waitForSelector('.q:not(.arming)')
      const asked = await readQuestion(adding)
      check(`the question names the protocol (${asked.title})`, asked.title === `Add ${NAME_A} to your browser?`)
      check(`it says all six tests passed (${JSON.stringify(asked.facts)})`, asked.facts.includes('Checked: 6 tests passed'))
      check(`and what it would be allowed to do, in the words of the grant (${JSON.stringify([asked.choices, asked.detail])})`, JSON.stringify([asked.choices, asked.message, asked.detail]).includes(GRANT_WORDS))
      check('nothing is added while the question is open, and the host that ran the tests is gone', rowIds(userData).length === 0 && (await seam<unknown[]>(app, 'hosts')).length === 0)
      await answerQuestion(app, 'Add to browser')
      expect(await waitFor(async () => (await installedOutcomes(running)).length === 3, 90_000)).toBe(true)
      const first = (await installedOutcomes(app))[2]
      check(`it is added (${JSON.stringify(first)})`, first?.outcome === 'installed' && first.ids?.length === 1)
      check(`its row is the one that opens fixproto, active (${JSON.stringify(protocolRows(userData))})`, JSON.stringify(protocolRows(userData)) === JSON.stringify([[NAME_A, 'fixproto', 'on']]))
      const record = addedGrants(userData).find((candidate) => candidate.declarationId === 'fix')
      check(`its record holds the tests that passed (${JSON.stringify(record?.conformance)})`, record?.conformance?.passed === 6 && record.conformance.ran === 6 && record.conformance.failed.length === 0)
      check(`and the one grant of its type (${JSON.stringify(record?.grants)})`, record?.grants.length === 1 && record.grants[0]?.id === 'protocol' && record.grants[0].risk === 6 && record.grants[0].on)

      // ---- 4. the Integrations page lists it under Protocols, with the scheme it opens ----
      const page = await openIntegrations(app, chrome)
      check('the index has a row for Protocols', await indexRow(page, 'Protocols').count() === 1)
      // The protocols the build lists are rows of the list besides this one, so the count is read from the profile's rows. The index counts integrations, one for each id however many
      // keys it answers (`countOf`, src/renderer/pages/integrations/model.ts): a protocol that serves two schemes holds two entries and is one integration.
      const protocolCount = String(new Set(readInstalledEntries(userData).filter((entry) => entry.type === 'protocol').map((entry) => entry.id)).size)
      check(`which counts them all (${protocolCount})`, await waitFor(async () => (await indexCount(page, 'Protocols').catch(() => '')) === protocolCount, 20_000))
      await openFromIndex(page, 'Protocols')
      check('the list names the scheme the row opens', await waitFor(async () => await page.locator('h3.group-head', { hasText: 'fixproto:// addresses' }).isVisible().catch(() => false), 20_000))
      check('and shows the protocol as the one in use', await waitFor(async () => await page.locator('.irow', { hasText: NAME_A }).locator('.default-badge').isVisible().catch(() => false), 20_000))

      // ---- 5. a second site for the same scheme: added after the question about opening it, which Keep answers, and idle ----
      await startInstall(app, ORIGIN_B)
      const second = await waitQuestion(app, 90_000)
      await second.waitForSelector('.q:not(.arming)')
      await answerQuestion(app, 'Add to browser')
      const replacing = await waitQuestion(app, 90_000)
      await replacing.waitForSelector('.q:not(.arming)')
      const keep = await readQuestion(replacing)
      check(`the question asks to open the scheme with the new one, naming both (${JSON.stringify([keep.title, keep.message])})`,
        keep.title === `${REPLACE_TITLE} ${SHOWN_B}?` && keep.message.includes(SHOWN_A) && keep.warning)
      check(`its first button keeps the one in use and the second takes two presses (${JSON.stringify(keep.buttons)})`, keep.buttons.join() === `Keep ${SHOWN_A},Open with ${SHOWN_B}` && keep.doubleNote !== '')
      await answerQuestion(app, `Keep ${SHOWN_A}`)
      expect(await waitFor(async () => (await installedOutcomes(running)).length === 4, 60_000)).toBe(true)
      check(`the second is added idle and the first stays in use (${JSON.stringify(protocolRows(userData))})`, await waitFor(() => JSON.stringify(protocolRows(userData)) === JSON.stringify([[NAME_A, 'fixproto', 'on'], [NAME_B, 'fixproto', 'idle']]), 20_000))
      check('the list shows the second with Make default and the first as the default', await waitFor(async () => {
        const row = page.locator('.irow', { hasText: NAME_B })
        return await row.getByRole('button', { name: `Make ${NAME_B} the default` }).isVisible().catch(() => false) && await row.locator('.default-badge').count() === 0 &&
          await page.locator('.irow', { hasText: NAME_A }).locator('.default-badge').isVisible().catch(() => false)
      }, 20_000))

      // ---- 6. choosing it asks again; Keep changes nothing, and the second press of the other button swaps them ----
      const choose = page.getByRole('button', { name: `Make ${NAME_B} the default` })
      await choose.click()
      const again = await waitQuestion(app)
      await again.waitForSelector('.q:not(.arming)')
      check('the same question is asked when the person chooses it on the page', (await readQuestion(again)).title === `${REPLACE_TITLE} ${SHOWN_B}?`)
      await answerQuestion(app, `Keep ${SHOWN_A}`)
      check('the page says the protocol stays as it was', await waitFor(async () => await page.getByText('stays as it was').isVisible().catch(() => false), 20_000))
      check('and nothing changed', JSON.stringify(protocolRows(userData)) === JSON.stringify([[NAME_A, 'fixproto', 'on'], [NAME_B, 'fixproto', 'idle']]))
      await choose.click()
      await waitQuestion(app)
      await answerQuestion(app, `Open with ${SHOWN_B}`)
      // The one chosen takes the scheme's place in the person's order, so choosing another never moves the scheme behind a claim of its identity.
      check(`the second opens the scheme in the first's place and the first is idle (${JSON.stringify(protocolRows(userData))})`, await waitFor(() => JSON.stringify(protocolRows(userData)) === JSON.stringify([[NAME_B, 'fixproto', 'on'], [NAME_A, 'fixproto', 'idle']]), 20_000))
      check('the page shows the second as the default and offers Make default on the first', await waitFor(async () =>
        await page.locator('.irow', { hasText: NAME_B }).locator('.default-badge').isVisible().catch(() => false) &&
        await page.locator('.irow', { hasText: NAME_A }).getByRole('button', { name: `Make ${NAME_A} the default` }).isVisible().catch(() => false), 20_000))

      check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
    } finally {
      if (app !== undefined) await closeElectron(app)
      await rig?.close()
    }
  })
}, TEST_TIMEOUT_MS)
