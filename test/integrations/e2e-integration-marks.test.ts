// Every row of the Integrations section of Settings, and the page of each integration, wears the mark the Web3 Score providers
// earned it: Web3, Web2.5 or Web2 by the level the provider gave, in the provider's own look when it publishes one, and Web?
// when none has judged it. A built-in is judged like an installed integration. The mark names the provider, carries the red "!"
// of a warning, and is drawn from what the providers last settled: the list opens at once and redraws as answers land. The
// provider is a plain static server on loopback (a static build of web3-score-manager is the same), made the one provider on.
// The lists that are not the generic one wear it too: the rows of the Loading table, the cards of the Extensions type and the
// cards of the Health view. A row whose first provider has yet to answer keeps the red "!" of a warning a later provider gave.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-integration-marks.test.ts
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Locator } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors, closeElectron, mainOutput } from '../support/launch-electron.mjs'
import { describeBuiltIns, entryPath, openIntegrations, redraw, turnOff } from '../support/integrations-page-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { FRESH_ROW_IDS } from '../support/load-order-support.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { seedFixture } from '../support/extensions-fixtures.js'
import type { InstalledExtension } from '../../src/main/extensions/registry.js'
import { readRegistry } from '../../src/main/extensions/registry-runner.js'
import { selfSigned } from '../support/self-signed.js'
import { writeListing } from './preinstalled-support.js'
import { MARKS_FILE, bucketOf } from '../web3/score-provider-support.js'
import type { Closable } from './integration-marks-support.js'
import { BUILT_INS, DESK_ID, FEEDS_PATH, DESK_KEY, FIRST_OF_TWO, JUDGED_ROW, NEEDY_ID, OTHER_ID, PROVIDER_NAME, UNJUDGED_ROW, SECOND_OF_TWO, marksIn, marksOf, seedMarkedProfile, seedNeedyProfile, seedProviderProfile, healthVerdicts, loadVerdicts, seedTwoProvidersProfile, startProvider } from './integration-marks-support.js'

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

const NO_JUDGEMENT = 'No Web3 Score provider has judged this integration'
const TURNED_OFF_REASON = 'It sent addresses away.'

const close = async (server: Closable): Promise<void> => { await new Promise<void>((resolve) => { server.close(() => { resolve() }) }) }

it('draws on each row the mark its provider gave it, Web? where none did, and the red "!" of a warning, and names the provider', async () => {
  const asked: string[] = []
  const provider = await startProvider(asked)
  const { app, chrome } = await launchShell({ env: { ORIVON_DEV_ORIGINS: '1' }, seedProfile: seedMarkedProfile(provider.address) })
  try {
    await describeBuiltIns(app, BUILT_INS)
    const page = await openIntegrations(app, chrome, FEEDS_PATH)
    const wearing = async (name: string): Promise<string> => (await marksOf(page, name)).map((mark) => mark.text).join('|')

    // The list opens at once with Web? where nothing is settled yet, and the answers land without a reload.
    expect(await waitFor(async () => (await wearing('Alpha feed')) === 'Web3' && (await wearing('Beta feed')) === 'Web2.5' && (await wearing('Gamma feed')) === 'Web2' && (await wearing('Price desk')) === 'Web2.5', 15_000)).toBe(true)

    const [alpha] = await marksOf(page, 'Alpha feed')
    expect(alpha?.mark).toBe('Web3')
    expect(alpha?.name).toBe(`Integration level 4 (Web3), judged by ${PROVIDER_NAME}`)
    expect(alpha?.title).toBe(alpha?.name)
    expect(alpha?.look).toBeNull()
    expect((await marksOf(page, 'Beta feed'))[0]?.name).toBe(`Integration level 3 (Web2.5), judged by ${PROVIDER_NAME}`)
    expect((await marksOf(page, 'Gamma feed'))[0]?.name).toBe(`Integration level 1 (Web2), judged by ${PROVIDER_NAME}`)

    // A built-in nobody judged wears Web?, and says so; so does the rule for an installed integration the provider judged.
    const [quiet] = await marksOf(page, 'Quiet feed')
    expect(quiet).toMatchObject({ text: 'Web?', mark: 'Web?', name: NO_JUDGEMENT, title: NO_JUDGEMENT, warned: false })

    // The installed integration is filed under its site's pinned bundle and its declaration id, and its warning is the red "!".
    const [desk] = await marksOf(page, 'Price desk')
    expect(desk).toMatchObject({ text: 'Web2.5', warned: true })
    expect(desk?.name).toBe(`Integration level 2 (Web2.5), judged by ${PROVIDER_NAME} · Warning: malware (${PROVIDER_NAME})`)

    // The provider was asked for its description and the buckets of the integrations in view; it publishes no marks, and none was asked for twice.
    expect(asked.every((path) => /^\/score\/(provider\.json|marks\.json|integration\/[0-9a-f]{2}\.json)$/.test(path)), asked.join(', ')).toBe(true)
    expect(asked.some((path) => path.startsWith('/score/integration/'))).toBe(true)
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
    await close(provider.server)
  }
}, QA_TEST_TIMEOUT_MS * 2)

it('draws the provider\'s own look on the mark and the chip it added, on a row and on the page of the integration', async () => {
  const asked: string[] = []
  const provider = await startProvider(asked, undefined, MARKS_FILE)
  const { app, chrome } = await launchShell({ env: { ORIVON_DEV_ORIGINS: '1', ORIVON_TEST_SCORE_MARKS_DELAY_MS: '0' }, seedProfile: seedMarkedProfile(provider.address) })
  try {
    await describeBuiltIns(app, BUILT_INS)
    const page = await openIntegrations(app, chrome, FEEDS_PATH)
    // Each row's answer lands by itself, so every row read below is waited for.
    const text = async (name: string): Promise<string | undefined> => (await marksOf(page, name))[0]?.text
    expect(await waitFor(async () => (await marksOf(page, 'Alpha feed'))[0]?.look === 'web3' && (await text('Beta feed')) === 'Web2.5' && (await text('Price desk')) === 'Web2.5', 15_000)).toBe(true)

    // Web3 is restyled by this provider; the evaluation names its mark "audited", which is drawn beside it.
    const [graded, added] = await marksOf(page, 'Alpha feed')
    expect(graded).toMatchObject({ text: 'Web3', look: 'web3', tone: '#7c3aed' })
    expect(graded?.name).toBe(`Integration level 4 (Web3), judged by ${PROVIDER_NAME}, marked Audited`)
    expect(added).toMatchObject({ text: 'Audited', look: 'audited', tone: '#0369a1', name: `Audited, a mark from ${PROVIDER_NAME}: A third party read the code.` })

    // A level it has no restyle for, a warning on an installed integration and an integration it did not judge keep Orivon's own marks.
    expect(await marksOf(page, 'Beta feed')).toMatchObject([{ text: 'Web2.5', look: null, tone: '' }])
    expect((await marksOf(page, 'Price desk'))[0]).toMatchObject({ text: 'Web2.5', look: null, warned: true })
    expect(await marksOf(page, 'Quiet feed')).toMatchObject([{ text: 'Web?', look: null }])

    // The page of the integration wears the same mark beside its name, and the offering site's score is not it.
    const entry = await openIntegrations(app, chrome, entryPath('builtin:alpha-feed'))
    await entry.waitForSelector('.entry-name-line .web3-mark')
    expect(await waitFor(async () => (await marksOf(entry, null)).length === 2, 8_000)).toBe(true)
    const [headGraded, headAdded] = await marksOf(entry, null)
    expect(headGraded).toMatchObject({ text: 'Web3', look: 'web3', name: graded?.name })
    expect(headAdded).toMatchObject({ text: 'Audited', look: 'audited' })
    expect(await entry.locator('h2.type-title').textContent()).toBe('Alpha feed')
    expect((await entry.locator('.entry-chips .badge').allTextContents()).some((text) => text.includes('Web3 Score'))).toBe(false)

    const unjudged = await openIntegrations(app, chrome, entryPath(DESK_ID))
    await unjudged.waitForSelector('.entry-name-line .web3-mark')
    expect((await marksOf(unjudged, null))[0]).toMatchObject({ text: 'Web2.5', warned: true })

    expect(asked.filter((path) => path === '/score/marks.json')).toHaveLength(1)
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
    await close(provider.server)
  }
}, QA_TEST_TIMEOUT_MS * 2)

it('draws on each row of the Loading table the mark its provider gave the source, and the red "!" of a warning, and keeps it clear of the mode', async () => {
  const provider = await startProvider([], await loadVerdicts())
  const { app, chrome } = await launchShell({ env: { ORIVON_DEV_ORIGINS: '1' }, seedProfile: seedProviderProfile(provider.address) })
  try {
    const page = await openIntegrations(app, chrome, '/loading')
    await page.waitForSelector('.load-order .lo-row')
    const row = (id: string): Locator => page.locator(`.load-order .lo-row[data-id="${id}"]`)
    const wearing = async (id: string): Promise<string> => (await marksIn(row(id))).map((mark) => mark.text).join('|')

    // The table opens at once with Web? and the answers land without a reload.
    expect(await waitFor(async () => (await wearing(JUDGED_ROW)) === 'Web3' && (await wearing('https')) === 'Web2.5' && (await wearing('http')) === 'Web2', 15_000)).toBe(true)
    expect((await marksIn(row(JUDGED_ROW)))[0]?.name).toBe(`Integration level 4 (Web3), judged by ${PROVIDER_NAME}`)
    expect((await marksIn(row('http')))[0]).toMatchObject({ warned: true })
    expect((await marksIn(row('http')))[0]?.name).toBe(`Integration level 1 (Web2), judged by ${PROVIDER_NAME} · Warning: malware (${PROVIDER_NAME})`)

    // A source nobody judged says so, as every other list does; the owner's own record is a row of the table like the rest.
    // A row a package brought is asked of every provider the build lists as well as the person's, so it says so once the last of them has answered, as the rows above did.
    expect(await waitFor(async () => (await marksIn(row(UNJUDGED_ROW)))[0]?.name === NO_JUDGEMENT, 30_000)).toBe(true)
    expect((await marksIn(row(UNJUDGED_ROW)))[0]).toMatchObject({ text: 'Web?', name: NO_JUDGEMENT, warned: false })
    expect(await wearing('owner')).toBe('Web?')

    // Every source wears one, the place of a record type no source gathers wears none, and a mark never covers the mode beside it.
    const sources = await page.locator('.load-order .lo-row').count()
    expect(sources).toBe(FRESH_ROW_IDS.length)
    expect(await page.locator('.load-order .lo-row .lo-marks .web3-mark').count()).toBe(sources)
    expect(await page.locator('.load-order .lo-empty .web3-mark').count()).toBe(0)
    const clear = await page.locator('.load-order .lo-row').evaluateAll((rows) => rows.every((each) => {
      const marks = each.querySelector('.lo-marks')?.getBoundingClientRect()
      const mode = each.querySelector('.lo-switch')?.getBoundingClientRect()
      const box = each.getBoundingClientRect()
      return marks !== undefined && mode !== undefined && marks.left >= box.left && marks.right <= mode.left && marks.width > 0
    }))
    expect(clear, 'a mark stays whole and ends before the mode').toBe(true)

    // A change of mode draws the table again; the mark stays where it was.
    await row('https').locator('.lo-switch').click()
    expect(await waitFor(async () => await row('https').evaluate((each) => each.classList.contains('off')), 8_000)).toBe(true)
    expect(await wearing('https')).toBe('Web2.5')
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
    await close(provider.server)
  }
}, QA_TEST_TIMEOUT_MS * 2)

it('draws on the card of each extension the mark of its row', async () => {
  const provider = await startProvider([], {})
  let seeded: readonly InstalledExtension[] = []
  const { app, chrome } = await launchShell({
    env: { ORIVON_DEV_ORIGINS: '1' },
    sandbox: true,
    seedProfile: seedProviderProfile(provider.address, (dir) => { seedFixture(dir, 'content-marker'); seedFixture(dir, 'network-perms'); seeded = readRegistry(dir) })
  })
  try {
    const page = await openIntegrations(app, chrome, '/type/extension')
    const card = (name: string): Locator => page.locator('.ext-card', { has: page.locator('.ext-name', { hasText: name }) })
    await page.waitForSelector('.ext-card')
    expect(seeded.length).toBeGreaterThan(0)

    // The extensions installed here are no integration a provider can name, so their cards say Web?.
    for (const extension of seeded) {
      expect(await waitFor(async () => (await marksIn(card(extension.name))).map((mark) => mark.text).join('|') === 'Web?', 15_000)).toBe(true)
      expect(await marksIn(card(extension.name))).toMatchObject([{ text: 'Web?', name: NO_JUDGEMENT, warned: false }])
    }

    // The mark sits on the name's line, before the chips, and the card still reads whole.
    const order = await page.locator('.ext-card').first().locator('.ext-name-line > *').evaluateAll((parts) => parts.map((part) => part.className))
    const marked = order.findIndex((name) => name.includes('row-marks'))
    expect(marked, order.join(' | ')).toBeGreaterThan(0)
    expect(marked, order.join(' | ')).toBeLessThan(order.findIndex((name) => name.includes('ext-chips')))
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
    await close(provider.server)
  }
}, QA_TEST_TIMEOUT_MS * 2)

it('draws on the card of each integration in the Health view the mark its provider gave it, after the name, and the red "!" of a warning', async () => {
  const provider = await startProvider([], await healthVerdicts())
  const { app, chrome } = await launchShell({ env: { ORIVON_DEV_ORIGINS: '1' }, seedProfile: seedNeedyProfile(provider.address) })
  try {
    await describeBuiltIns(app, BUILT_INS)
    const page = await openIntegrations(app, chrome, '/health')
    const card = (id: string): Locator => page.locator(`.health-card[data-id="${id}"]`)
    // The second node is turned off, so its card is the card of a row that stands Off, as the first one's is the card of a row that cannot answer.
    await turnOff(app, { [OTHER_ID]: TURNED_OFF_REASON })
    await redraw(page)
    await card(NEEDY_ID).waitFor()
    await card(OTHER_ID).waitFor()
    expect(await card(OTHER_ID).getAttribute('class'), 'the second card is the card of a turned-off row').toContain('revoked')
    expect(await card(OTHER_ID).locator('.card-words').textContent()).toBe(`Turned off by Orivon: ${TURNED_OFF_REASON}`)

    // Both cards wear the grade the provider gave, and the first node its warning.
    expect(await waitFor(async () => (await marksIn(card(NEEDY_ID))).map((mark) => mark.text).join('|') === 'Web2.5' && (await marksIn(card(OTHER_ID))).map((mark) => mark.text).join('|') === 'Web3', 15_000)).toBe(true)
    const [needy] = await marksIn(card(NEEDY_ID))
    expect(needy).toMatchObject({ text: 'Web2.5', warned: true })
    expect(needy?.name).toBe(`Integration level 2 (Web2.5), judged by ${PROVIDER_NAME} · Warning: malware (${PROVIDER_NAME})`)
    expect(await marksIn(card(OTHER_ID))).toMatchObject([{ text: 'Web3', warned: false, name: `Integration level 4 (Web3), judged by ${PROVIDER_NAME}` }])

    // The mark stands between the name and the type, on the name's line.
    expect(await card(NEEDY_ID).locator('.card-title > *').evaluateAll((parts) => parts.map((part) => part.className))).toEqual(['card-name', 'row-marks', 'muted card-type'])
    expect(await card(NEEDY_ID).locator('.card-words').textContent()).toBe('Needs setup: no provider of XMR_0_1')
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
    await close(provider.server)
  }
}, QA_TEST_TIMEOUT_MS * 2)

it('keeps the red "!" of a later provider\'s warning on a row that still reads as being asked, and gives it the first provider\'s level once that answers', async () => {
  const FIRST = 'First provider'
  const SECOND = 'Second provider'
  let release = (): void => {}
  const until = new Promise<void>((resolve) => { release = resolve })
  const firstAsked: string[] = []
  const secondAsked: string[] = []
  const tls = selfSigned(mkdtempSync(join(tmpdir(), 'orivon-marks-')), ['127.0.0.1'])
  const first = await startProvider(firstAsked, FIRST_OF_TWO, undefined, { name: FIRST, tls, hold: { bucket: bucketOf(DESK_KEY), until } })
  const second = await startProvider(secondAsked, SECOND_OF_TWO, undefined, { name: SECOND, tls })
  const noPackets = writeListing([], [])
  const { app, chrome } = await launchShell({
    env: { ORIVON_DEV_ORIGINS: '1', ...noPackets.env },
    args: [`--ignore-certificate-errors-spki-list=${tls.spki}`],
    seedProfile: seedTwoProvidersProfile(first.address, second.address, [FIRST, SECOND])
  })
  try {
    await describeBuiltIns(app, BUILT_INS)
    const page = await openIntegrations(app, chrome, FEEDS_PATH)
    const asked = (log: readonly string[]): boolean => log.includes(`/score/integration/${bucketOf(DESK_KEY)}.json`)

    // The second provider answers at once and the first holds its answer. Until it gives it, no level is known, and the row says it is being asked; the second one's warning stands.
    expect(await waitFor(() => asked(secondAsked) && asked(firstAsked), 20_000)).toBe(true)
    expect(await waitFor(async () => (await marksOf(page, 'Price desk'))[0]?.warned === true, 20_000)).toBe(true)
    const [waiting] = await marksOf(page, 'Price desk')
    expect(waiting).toMatchObject({ text: 'Web?', warned: true })
    expect(waiting?.name).toBe(`${NO_JUDGEMENT} yet: the providers are still being asked · Warning: malware (${SECOND})`)

    // A row nobody warned of is only Web? while it is asked, with no "!".
    expect((await marksOf(page, 'Alpha feed'))[0]).toMatchObject({ text: 'Web?', warned: false })

    // Once the first provider answers, its level is the one shown, named, and the warning stays.
    release()
    expect(await waitFor(async () => (await marksOf(page, 'Price desk'))[0]?.text === 'Web2.5', 20_000)).toBe(true)
    const [answered] = await marksOf(page, 'Price desk')
    expect(answered).toMatchObject({ text: 'Web2.5', warned: true })
    expect(answered?.name).toBe(`Integration level 3 (Web2.5), judged by ${FIRST} · Warning: malware (${SECOND})`)
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    release()
    await closeElectron(app)
    noPackets.dispose()
    await close(first.server)
    await close(second.server)
  }
}, QA_TEST_TIMEOUT_MS * 2)
