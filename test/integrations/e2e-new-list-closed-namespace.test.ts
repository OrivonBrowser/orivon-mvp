// "Start with a new list" keeps the namespace of a name resolver the build lists closed until that resolver is added again. A listed packet is added at the first start; the profile's list is then
// replaced by one another version wrote (which this build cannot use), and the person starts a new list from Health. The record of the packages this browser added goes aside with the list,
// so the next start has an empty list that can be read and no record that says the packet was added:
//   - while the list cannot be used, a name under the packet's namespace opens nowhere and is never looked up in DNS;
//   - the two presses move installed.json and the record of the packets, each to its own set-aside name, and the record is gone from its place;
//   - after the restart the packet's row is not in the registry, the packet is tried again (here the listing's files fail the tests an install of a name resolver makes, since a listed packet is added with the
//     publisher the build recorded for it and needs no name to answer for its site), `https://shop.fixturens/` shows the page of an unavailable site that says the resolver is not added, with the reason, and
//     every answer the name front was given for the host is a stop (nothing was looked up in DNS), and Name resolution lists the resolver's row above Orivon's, with Try again where it is offered.
//
// A new list of accepted declarations (grants.json) keeps the packet's row and drops what the person accepted for it: the namespace stays closed while the file cannot be used, and afterwards a name under it is
// asked of the packet's row, which cannot answer, so the tab shows the verifier's page of an unavailable site and never the engine's net error (no DNS lookup).
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-new-list-closed-namespace.test.ts
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication, Locator, Page } from 'playwright'
import { ARM_MIN_MS } from '../../src/main/integrations/new-list-desk.js'
import { fixturensResolverFiles } from '../apps/integrations/fixturens-resolver/site.mjs'
import { assertNoElectronSurvivors, closeElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { openIntegrations } from '../support/integrations-page-support.js'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying } from '../support/e2e-helpers.js'
import { evaluateRetrying, findChrome, findViewShowing, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { launchPhase, profileOf, startRig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { listFixtureSite, recordedOutcome, siteRows, writeListing } from './preinstalled-support.js'
import type { FrontEndpointsSeam } from '../../src/main/route/front-endpoints-test-seam.js'

const SITE = 'new-list-resolver.eth'
const ORIGIN = `https://${SITE}`
const PACKET = 'fixturens'
const OWNER = `0x${'a1'.repeat(20)}`
const HEADING = 'Names ending .fixturens'
const HOST = 'shop.fixturens'
const ROW_NAME = `Name resolver from ${SITE}`
const TRY_AGAIN = /^Try adding .* again/
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 6 + DEFAULT_ACTION_TIMEOUT_MS * 30 + APP_CLOSE_RACE_MS * 4 + 300_000
/** What another version of Orivon wrote: a list of a version this build does not read. */
const NEWER_INSTALLED = JSON.stringify({ version: 2, entries: [] })
const NEWER_GRANTS = JSON.stringify({ version: 2, grants: [] })

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

const groupOf = (resolution: Page): Locator => resolution.locator('section.group', { has: resolution.locator('h3.group-head', { hasText: HEADING }) })
const pageOf = (title: string): Record<string, string> => ({ 'index.html': `<!doctype html><meta charset="utf-8"><title>${title}</title><body>${title}</body>` })
const integrationsFolder = (userData: string): string => join(userData, 'integrations')

/**
 * What the name front was answered for `HOST` since this run began, in the words of the seam of the fronts. A tab's request for a name goes to the name front as a `CONNECT` to a proxy, which Chromium
 * never looks up, and the hermetic launch's host-resolver rules end every other lookup before the browser's network log records one, so the log cannot show a lookup of a name. The front can: only an
 * `engine` answer hands a name to Chromium, which looks it up in DNS, and an `address` answer is dialed; a `stop` is the verifier's page, and nothing leaves the computer.
 */
async function answeredFor (app: ElectronApplication): Promise<string[]> {
  const asked = await app.evaluate(async () => {
    const found = (globalThis as unknown as { __orivonDevFrontEndpoints?: FrontEndpointsSeam }).__orivonDevFrontEndpoints
    if (found === undefined) throw new Error('the front endpoints seam is not in this build (npm run test:e2e builds with ORIVON_ENABLE_DEV_GRANT=1)')
    return [...found.outcomes()]
  })
  return asked.filter((each) => each.host === HOST).map((each) => each.reason === undefined ? each.kind : `${each.kind}: ${each.reason}`)
}

/** The words the verifier's page for a name under the closed namespace says, once the tab has opened it. */
async function closedWords (app: ElectronApplication, because: string): Promise<string> {
  const chrome = findChrome(app)
  await clickAddressBarRetrying(chrome, `https://${HOST}/`)
  const opened = await waitForTab(chrome, { address: HOST, title: 'Cannot check this site right now' }, 60_000)
  expect(opened.ok, `${because}: ${JSON.stringify(opened.info)}`).toBe(true)
  const view = findViewShowing(app, chrome, `https://${HOST}/`)
  if (view === undefined) throw new Error('no view shows the name')
  return (await evaluateRetrying(view, () => document.body.innerText)).replace(/\s+/g, ' ')
}

it('a new list keeps the namespace of a listed resolver closed until the resolver is added again, with its row and Try again shown after the restart', async () => {
  const v1 = await withDeclaredTree(fixturensResolverFiles({ appId: `orivon.${PACKET}` })) as Record<string, string>
  const listing = writeListing([], [await listFixtureSite(SITE, ['fixturens'], v1, { kind: 'owner', owner: OWNER }, PACKET)])
  const rig = await startRig({ v1, page: pageOf('new list') }, {})
  let laxListing: ReturnType<typeof writeListing> | undefined
  let app: ElectronApplication | undefined
  try {
    // First start: the packet is added, and the record says so.
    app = await launchPhase(rig, { names: { [SITE]: 'v1' }, owners: { [SITE]: OWNER }, env: listing.env })
    const userData = profileOf(app)
    expect(await waitFor(() => recordedOutcome(userData, ORIGIN) === 'installed', 120_000), String(recordedOutcome(userData, ORIGIN))).toBe(true)
    expect(siteRows(userData, ORIGIN).length, 'the packet has its row').toBeGreaterThan(0)
    await closeElectron(app, { keepProfile: true })
    app = undefined

    // Another version's list takes the place of the one this build wrote, so the registry cannot be used at the next start.
    mkdirSync(integrationsFolder(userData), { recursive: true })
    writeFileSync(join(integrationsFolder(userData), 'installed.json'), NEWER_INSTALLED)

    // Second start: the list cannot be used. The namespace is closed, and the person starts a new list with the two presses.
    app = await launchPhase(rig, { names: { [SITE]: 'v1' }, owners: { [SITE]: OWNER }, reuse: userData, env: listing.env })
    expect(await closedWords(app, 'a list that cannot be used'), 'a list that cannot be used').toContain('Nothing was looked up in DNS')
    const health = await openIntegrations(app, findChrome(app), '/health')
    const line = health.locator('.blocked-file[data-file="installed.json"]')
    expect(await waitFor(async () => await line.isVisible())).toBe(true)
    await line.getByRole('button', { name: /^Start with a new list…/ }).click()
    const confirm = line.getByRole('button', { name: /^Start with a new list:/ })
    await confirm.waitFor()
    await health.waitForTimeout(ARM_MIN_MS + 100)
    await confirm.click()
    expect(await waitFor(async () => (await line.locator('.blocked-file-moved').count()) === 1)).toBe(true)
    const names = readdirSync(integrationsFolder(userData))
    expect(names.some((name) => /^installed\.json\.set-aside-\d{8}T\d{6}Z$/.test(name)), names.join()).toBe(true)
    expect(names.some((name) => /^preinstalled-sites\.json\.set-aside-\d{8}T\d{6}Z$/.test(name)), 'the record of the packets was set aside with the list').toBe(true)
    expect(existsSync(join(integrationsFolder(userData), 'preinstalled-sites.json')), 'and is no longer where the next start reads it').toBe(false)
    await closeElectron(app, { keepProfile: true })
    app = undefined

    // Third start: a list that can be read, with no row of the packet and no record that says it was added. The listing now carries files of the packet that fail the tests an install of a name
    // resolver makes (`setRecord` accepts a change the module's vectors call invalid), so it is not added, whatever answers for its site. The browser's network log is kept to show what was looked up.
    const lax = await withDeclaredTree(fixturensResolverFiles({ appId: `orivon.${PACKET}`, acceptsAnyChange: true })) as Record<string, string>
    laxListing = writeListing([], [await listFixtureSite(SITE, ['fixturens'], lax, { kind: 'owner', owner: OWNER }, PACKET)])
    app = await launchPhase(rig, { names: {}, reuse: userData, env: laxListing.env })
    expect(await waitFor(() => { const outcome = recordedOutcome(userData, ORIGIN); return outcome !== undefined && outcome !== 'started' }, 120_000)).toBe(true)
    const saw = String(recordedOutcome(userData, ORIGIN))
    expect(saw, `the packet was added again (${saw}), so there is nothing to close`).not.toMatch(/^(installed|present)$/)
    expect(siteRows(userData, ORIGIN), 'the new list holds no row of the packet').toEqual([])
    const text = await closedWords(app, saw)
    expect(text, saw).toContain('is not added (')
    expect(text, saw).toContain('Nothing was looked up in DNS')
    expect(text, saw).not.toContain('no usable record')

    // Name resolution lists the resolver's row above Orivon's, with Try again where the packet may be tried again.
    const resolution = await openIntegrations(app, findChrome(app), '/type/name-resolution')
    await groupOf(resolution).waitFor()
    const rows = groupOf(resolution).locator('.irow')
    expect(await rows.count(), saw).toBe(2)
    expect(await rows.nth(0).locator('.row-name').textContent()).toBe(ROW_NAME)
    const words = (await rows.nth(0).locator('.row-pending').textContent()) ?? ''
    const offersTryAgain = words.startsWith('Not added: ')
    expect(offersTryAgain || words.startsWith('Being added now'), `${saw}: ${words}`).toBe(true)
    expect(await rows.nth(0).getByRole('button', { name: TRY_AGAIN }).count(), `${saw}: ${words}`).toBe(offersTryAgain ? 1 : 0)
    expect(await rows.nth(1).locator('.row-name').textContent()).toBe('Orivon')
    expect((await rows.nth(1).locator('.row-pending').textContent()) ?? '').toContain('never looked up in DNS')

    // Nothing was looked up in DNS: the name front was asked for the host and every answer was a stop, the verifier's page; none handed it to the engine.
    const answered = await answeredFor(app)
    expect(answered.length > 0 && answered.every((each) => each.startsWith('stop')), `${HOST} was answered ${JSON.stringify(answered)}`).toBe(true)
    await closeElectron(app, { keepProfile: true })
    app = undefined
  } finally {
    if (app !== undefined) await closeElectron(app)
    await rig.close()
    listing.dispose()
    laxListing?.dispose()
  }
}, TEST_TIMEOUT_MS)

it('a new list of accepted declarations keeps the namespace of an added resolver off DNS: closed while the file cannot be used, and asked of the packet\'s row, which cannot answer, afterwards', async () => {
  const v1 = await withDeclaredTree(fixturensResolverFiles({ appId: `orivon.${PACKET}` })) as Record<string, string>
  const listing = writeListing([], [await listFixtureSite(SITE, ['fixturens'], v1, { kind: 'owner', owner: OWNER }, PACKET)])
  const rig = await startRig({ v1, page: pageOf('new list of grants') }, {})
  let app: ElectronApplication | undefined
  try {
    // First start: the packet is added, its row is in the list and the record says so.
    app = await launchPhase(rig, { names: { [SITE]: 'v1' }, owners: { [SITE]: OWNER }, env: listing.env })
    const userData = profileOf(app)
    expect(await waitFor(() => recordedOutcome(userData, ORIGIN) === 'installed', 120_000), String(recordedOutcome(userData, ORIGIN))).toBe(true)
    expect(siteRows(userData, ORIGIN).length, 'the packet has its row').toBeGreaterThan(0)
    await closeElectron(app, { keepProfile: true })
    app = undefined

    // Another version's list of accepted declarations takes the place of the one this build wrote.
    writeFileSync(join(integrationsFolder(userData), 'grants.json'), NEWER_GRANTS)

    // Second start: the file cannot be used, so the namespace is closed, and the person starts a new list with the two presses.
    app = await launchPhase(rig, { names: { [SITE]: 'v1' }, owners: { [SITE]: OWNER }, reuse: userData, env: listing.env })
    // The packet's row is in the registry, so the namespace is not closed: the name is asked of the row, which has nothing accepted to answer with, and the page says what was asked.
    expect(await closedWords(app, 'a list of accepted declarations that cannot be used'), 'a list of accepted declarations that cannot be used').toContain('could not be resolved')
    const health = await openIntegrations(app, findChrome(app), '/health')
    const line = health.locator('.blocked-file[data-file="grants.json"]')
    expect(await waitFor(async () => await line.isVisible())).toBe(true)
    await line.getByRole('button', { name: /^Start with a new list…/ }).click()
    const confirm = line.getByRole('button', { name: /^Start with a new list:/ })
    await confirm.waitFor()
    await health.waitForTimeout(ARM_MIN_MS + 100)
    await confirm.click()
    expect(await waitFor(async () => (await line.locator('.blocked-file-moved').count()) === 1)).toBe(true)
    const names = readdirSync(integrationsFolder(userData))
    expect(names.some((name) => /^grants\.json\.set-aside-\d{8}T\d{6}Z$/.test(name)), names.join()).toBe(true)
    expect(existsSync(join(integrationsFolder(userData), 'preinstalled-sites.json')), 'only the list of installed integrations takes the record of the packets with it').toBe(true)
    await closeElectron(app, { keepProfile: true })
    app = undefined

    // Third start: the file can be used and holds nothing. The packet's row is still there and the record still says it was added, so a name under its namespace is asked of the row, which has nothing accepted to answer with:
    // the tab shows the verifier's page of an unavailable site, never the engine's net error that a lookup in DNS would end in.
    app = await launchPhase(rig, { names: { [SITE]: 'v1' }, owners: { [SITE]: OWNER }, reuse: userData, env: listing.env })
    expect(siteRows(userData, ORIGIN).length, 'the packet keeps its row').toBeGreaterThan(0)
    expect(String(recordedOutcome(userData, ORIGIN)), 'and the record still says it was added').toMatch(/^(installed|present)$/)
    const text = await closedWords(app, 'the packet\'s row cannot answer')
    expect(text).not.toMatch(/ERR_NAME_NOT_RESOLVED|can.t be reached/i)
    const answered = await answeredFor(app)
    expect(answered.length > 0 && answered.every((each) => each.startsWith('stop')), `${HOST} was answered ${JSON.stringify(answered)}`).toBe(true)
    await closeElectron(app, { keepProfile: true })
    app = undefined
  } finally {
    if (app !== undefined) await closeElectron(app)
    await rig.close()
    listing.dispose()
  }
}, TEST_TIMEOUT_MS)
