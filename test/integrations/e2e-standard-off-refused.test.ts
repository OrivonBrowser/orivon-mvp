// A standard the person switched off (Settings > Integrations > Standards) is asked for by no site: while its row is off a site's `orivon.use` of one of its codes
// draws no question and gives no handle, a handle the site took before is refused with the words that say why, and a site that never held the code is told only what
// it was always told. The grant the site holds is kept, and serves again, with no question, when the switch is put back on. The switch is the person's own: the
// `setState` the Integrations page sends over the `integrations` domain. The site info popup lists the grant while the switch is off as a row that serves
// nothing, "Off in Standards", and counts it for nothing on its main page. Settings says the same: the page of an integration that holds the grant draws its row
// dim with those words, its switch still on to take the grant back and refused when it would give one, and the Standards list says under the row of the standard
// how many sites and integrations the switch stopped. The score a site reads with `orivon.trust` is the same standard's function: while Web3 Score is off a site that holds
// `trust.score` is refused with the same words, and a site that holds nothing is denied as it always is.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-standard-off-refused.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Locator, Page } from 'playwright'
import { nodeCodeGrantStorage } from '../../src/broker/grants/node-code-grant-storage.js'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import type { Integration } from '../../src/contracts/index.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { CODE as FEED, SITE as DESK_SITE, entryPath, installedRow, openIntegrations, seedGrant, seedInstalled } from '../support/integrations-page-support.js'
import { answerQuestion, noNativeDialogs, questionGone, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { appManifest, grantApp, pageCall } from '../app-behaviours/app-behaviour-support.js'
import { askUse, askUseTracked, callCode, closeSiteInfo, holdHandle, openSiteInfo, readUses, registerBareSite, startAppServer } from './use-support.js'
import type { AppServer } from './use-support.js'

const CODE = 'CRYPTO_ACCESS_0_1'
const ROW = `builtin:std-${CODE}`
const SCORE_ROW = 'builtin:std-WEB3_SCORE_0_1'
/** What a holder of the grant is told while the switch is off: the standard is unavailable, and where the person turns it on. */
const WORDS = 'this standard is turned off in Settings > Integrations > Standards'

/** An installed network node that may use the standard, and holds its one group from the start: the holder whose page and count Settings draws. */
const DESK: Integration = { type: 'network-node', id: 'desk', name: 'Support desk', codes: [FEED], uses: [{ code: CODE, optional: true, why: 'Tells which coins it may offer' }] }
const DESK_ID = `${DESK_SITE}#${DESK.id}`

function seedDesk (dir: string): void {
  seedInstalled(dir, [installedRow(DESK, FEED)], [], [])
  seedGrant(dir, DESK, { grants: [{ id: 'network-node', risk: 5, optional: false, on: true }], uses: [{ code: CODE, groups: ['read'] }] })
  nodeCodeGrantStorage(dir).write(integrationPrincipal(DESK_SITE, DESK.id) ?? '', [{ code: CODE, group: 'read', grantedAt: Date.UTC(2026, 9, 3), askedAtInstall: true }])
}

let app: ElectronApplication
let chrome: Page
const servers: AppServer[] = []
/** How many sites hold the code when the Settings step runs: the Standards list counts them with the desk. */
let sitesHolding = 0

beforeAll(async () => {
  const launched = await launchShell({ seedProfile: seedDesk })
  app = launched.app
  chrome = launched.chrome
  await stubNativeDialogs(app)
}, 120_000)

afterAll(async () => {
  await app.close().catch(() => {})
  await Promise.all(servers.map(async (server) => { await server.close() }))
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** A fresh site: its own origin, so what it was allowed never reaches another test. */
async function newSite (id: string): Promise<{ site: AppServer, view: Page }> {
  const site = await startAppServer()
  servers.push(site)
  await registerBareSite(app, site.origin, id)
  return { site, view: await visit(app, chrome, `${site.origin}/`) }
}

/** The person's switch on the standard, as the Integrations page sends it: the page is opened for each press, as the person opens it. */
async function switchStandard (state: 'on' | 'off'): Promise<void> {
  const settings = await openIntegrations(app, chrome)
  const answer = await settings.evaluate(async (body) => await (window as unknown as { orivonInternal: { request: (domain: string, command: unknown) => Promise<{ ok: boolean, reason?: string }> } }).orivonInternal.request('integrations', body), { type: 'setState', id: ROW, key: 'standard', state })
  expect(answer.ok, JSON.stringify(answer)).toBe(true)
}

/** The same switch through the developer hook, which edits the row as the person's switch does, for a spec that must keep its tab in front. */
async function switchStandardInPlace (state: 'on' | 'off', id = ROW): Promise<void> {
  const done = await app.evaluate((_electron, request) => {
    const hook = (globalThis as unknown as { __orivonDevIntegrations?: { switchOff: (id: string, key: string) => boolean, switchOn: (id: string, key: string) => boolean } }).__orivonDevIntegrations
    return request.state === 'off' ? hook?.switchOff(request.id, 'standard') : hook?.switchOn(request.id, 'standard')
  }, { id, state })
  expect(done, 'run this against the e2e build (node scripts/build/build-e2e.mjs)').toBe(true)
}

/** What a call of the handle the page took earlier came to: the code and the words of the error it rejected with, or `ok`. */
async function callHeldWords (server: AppServer, view: Page, fn: string): Promise<{ code: string, message: string } | 'ok'> {
  return await pageCall(server, view, async (name: string) => {
    const held = (window as unknown as { __held?: Record<string, (...rest: unknown[]) => Promise<unknown>> }).__held
    try {
      await held?.[name]?.()
      return 'ok' as const
    } catch (error) {
      return { code: (error as { code?: string }).code ?? '', message: (error as { message?: string }).message ?? String(error) }
    }
  }, fn)
}

it('[app:use-refused-while-standard-off] a standard turned off refuses a site that holds it, whatever it takes, keeps its grant, and serves it again, with no question, when it is turned on', async () => {
  const { site, view } = await newSite('standard-off')
  const asked = askUseTracked(site, view, [CODE])
  await waitQuestion(app)
  await answerQuestion(app, 'Allow on this site')
  expect(await asked.outcome).toMatchObject({ handles: [{ code: CODE, functions: ['supported'] }] })
  sitesHolding += 1
  expect(await callCode(site, view, CODE, 'supported', [])).toEqual({ value: ['BTC_0_1', 'ETH_0_1', 'NOSTR_0_1'] })
  await holdHandle(site, view, CODE)

  await switchStandard('off')
  // The handle the site took before is refused, and it is told why: it holds the grant, so it hears that the standard is off and where the switch is.
  expect(await callHeldWords(site, view, 'supported')).toEqual({ code: 'unavailable', message: WORDS })
  // Asking again draws no question and gives no handle, as for a code the browser does not describe.
  expect(await askUse(site, view, [CODE])).toEqual({ handles: [null] })
  expect(await callCode(site, view, CODE, 'supported', [])).toEqual({ error: 'no-handle' })
  expect(await questionGone(app)).toBe(true)

  // The grant was kept: switched on again, the handle from before works, and asking draws no question and gives the handle.
  await switchStandard('on')
  expect(await callHeldWords(site, view, 'supported')).toBe('ok')
  expect(await askUse(site, view, [CODE])).toMatchObject({ handles: [{ code: CODE, functions: ['supported'] }] })
  expect(await callCode(site, view, CODE, 'supported', [])).toEqual({ value: ['BTC_0_1', 'ETH_0_1', 'NOSTR_0_1'] })
  expect(await questionGone(app)).toBe(true)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS * 2)

it('[app:use-refused-while-standard-off] a site that never held the code is asked nothing while the standard is off, is told nothing of the switch, and is asked as any site once it is on', async () => {
  await switchStandardInPlace('off')
  const { site, view } = await newSite('standard-off-other')
  expect(await askUse(site, view, [CODE])).toEqual({ handles: [null] })
  expect(await callCode(site, view, CODE, 'supported', [])).toEqual({ error: 'no-handle' })
  expect(await questionGone(app)).toBe(true)

  await switchStandardInPlace('on')
  const asked = askUseTracked(site, view, [CODE])
  await waitQuestion(app)
  await answerQuestion(app, 'Not now')
  expect(await asked.outcome).toEqual({ error: 'denied' })
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

/** What `orivon.trust.websiteScore` and `orivon.trust.mark` came to for a subject that names nothing: the lookup answers at once with no level, so no network is asked. */
async function trustOutcomes (server: AppServer, view: Page): Promise<Array<{ ok: true } | { ok: false, code: string, message: string }>> {
  return await pageCall(server, view, async () => {
    const trust = (window as unknown as { orivon: { trust: { websiteScore: (address: string) => Promise<unknown>, mark: (of: string) => Promise<unknown> } } }).orivon.trust
    const outcomes: Array<{ ok: true } | { ok: false, code: string, message: string }> = []
    for (const ask of [async () => await trust.websiteScore('nothing here'), async () => await trust.mark('nothing here')]) {
      try {
        await ask()
        outcomes.push({ ok: true })
      } catch (error) {
        outcomes.push({ ok: false, code: (error as { code?: string }).code ?? '', message: (error as { message?: string }).message ?? String(error) })
      }
    }
    return outcomes
  })
}

it('[app:use-refused-while-standard-off] orivon.trust.websiteScore and orivon.trust.mark of a site that holds trust.score are refused with the words while Web3 Score is off, a site that holds none is denied as always, and the grant serves again when the switch is on', async () => {
  const holder = await startAppServer()
  servers.push(holder)
  const bare = await startAppServer()
  servers.push(bare)
  await registerBareSite(app, bare.origin, 'standard-off-score-bare')
  // The tab shows one site at a time, so the read of another site's outcomes opens it first, and the site in front is read where it is.
  let front: { site: AppServer, view: Page } | undefined
  const outcomes = async (site: AppServer): Promise<Array<{ ok: true } | { ok: false, code: string, message: string }>> => {
    if (front?.site !== site) front = { site, view: await visit(app, chrome, `${site.origin}/`) }
    return await trustOutcomes(site, front.view)
  }
  // The manifest is registered with a capability the dev hook can grant, and `trust.score` itself is asked of the person from the page and allowed, as a site gets it.
  await grantApp(app, holder.origin, appManifest('standard-off-score', { secrets: {}, trust: { score: true } }), [{ capability: 'secrets', patterns: [] }])
  const holderView = await visit(app, chrome, `${holder.origin}/`)
  front = { site: holder, view: holderView }
  const asking = pageCall(holder, holderView, async () => await (window as unknown as { orivon: { app: { requestGrant: (request: { capability: string }) => Promise<boolean> } } }).orivon.app.requestGrant({ capability: 'trust.score' }))
  await waitQuestion(app)
  await answerQuestion(app, 'Allow')
  expect(await asking).toBe(true)
  const answered = [{ ok: true }, { ok: true }]
  const denied = [{ ok: false, code: 'denied', message: expect.any(String) }, { ok: false, code: 'denied', message: expect.any(String) }]
  expect(await outcomes(holder)).toEqual(answered)
  expect(await outcomes(bare)).toEqual(denied)

  await switchStandardInPlace('off', SCORE_ROW)
  // The holder hears that the standard is off and where the switch is; the site that never held trust.score is refused as it was with the switch on.
  expect(await outcomes(holder)).toEqual([{ ok: false, code: 'unavailable', message: WORDS }, { ok: false, code: 'unavailable', message: WORDS }])
  expect(await outcomes(bare)).toEqual(denied)

  await switchStandardInPlace('on', SCORE_ROW)
  expect(await outcomes(holder)).toEqual(answered)
  expect(await questionGone(app)).toBe(true)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

/** What the desk's page draws for each group it uses: the words, whether the row is dim, the notes under it, and its switch (whether there is one, whether it is on, what it is called). */
async function deskRows (page: Page): Promise<Array<{ words: string, dim: boolean, notes: string[], switch: boolean, on: boolean | null, label: string | null }>> {
  return await page.locator('#section-uses .use-row').evaluateAll((items) => items.map((item) => {
    const toggle = item.querySelector('.switch')
    return {
      words: item.querySelector('.use-words')?.textContent ?? '',
      dim: item.classList.contains('off'),
      notes: [...item.querySelectorAll('.use-note')].map((note) => note.textContent ?? ''),
      switch: toggle !== null,
      on: toggle === null ? null : toggle.getAttribute('aria-checked') === 'true',
      label: toggle?.getAttribute('aria-label') ?? null
    }
  }))
}

const standardRow = (page: Page): Locator => page.locator('.std-row').filter({ has: page.locator('.std-cd', { hasText: new RegExp(`^${CODE}$`) }) })

/** The line under the standard's row in the Standards list, or null when it has none. */
async function heldLine (page: Page): Promise<string | null> {
  const line = standardRow(page).locator('.std-c-held')
  return await line.count() === 0 ? null : await line.textContent()
}

/** The Standards list with the standard's row drawn; the person's own switch there is what the rest of this test presses. */
async function openStandards (): Promise<Page> {
  const page = await openIntegrations(app, chrome, '/type/standard')
  await standardRow(page).waitFor()
  return page
}

/** Waits for the line under the standard's row to be `words` (null for none), and reads it once more so a failure names what it was. */
async function expectHeldLine (page: Page, words: string | null): Promise<void> {
  await waitFor(async () => (await heldLine(page)) === words)
  expect(await heldLine(page)).toBe(words)
}

const pressStandard = async (page: Page, on: boolean): Promise<void> => {
  await standardRow(page).locator('.switch input').evaluate((input) => { (input as HTMLInputElement).click() })
  expect(await waitFor(async () => (await standardRow(page).locator('.std-hl').textContent()) === (on ? 'On' : 'Off'))).toBe(true)
}

it('[app:use-refused-while-standard-off] Settings draws a grant of a standard that is off as not serving: the holder\'s page dims its row and keeps its switch, the Standards list counts who was stopped, and no grant is given while it is off', async () => {
  const { site, view } = await newSite('standard-off-settings')
  const asked = askUseTracked(site, view, [CODE])
  await waitQuestion(app)
  await answerQuestion(app, 'Allow on this site')
  expect(await asked.outcome).toMatchObject({ handles: [{ code: CODE }] })
  sitesHolding += 1
  const holders = (integrations: number): string => `Stopped for ${String(sitesHolding)} site${sitesHolding === 1 ? '' : 's'}${integrations === 0 ? '' : ` and ${String(integrations)} integration${integrations === 1 ? '' : 's'}`} holding a grant of it.`

  // On: the page draws the row as the popup draws a serving row, and the list says nothing under the standard.
  const entry = await openIntegrations(app, chrome, entryPath(DESK_ID))
  await entry.waitForSelector('#section-uses .use-row')
  expect(await deskRows(entry)).toEqual([{ words: 'Cryptocurrency support (read)', dim: false, notes: ['Tells which coins it may offer'], switch: true, on: true, label: `Cryptocurrency support (read), ${CODE}` }])
  const list = await openStandards()
  expect(await heldLine(list)).toBeNull()

  // Off, by the person's switch in the list: the line says who the switch stopped, the desk and each site that holds the code.
  await pressStandard(list, false)
  await expectHeldLine(list, holders(1))
  expect(await standardRow(list).locator('.std-cd').textContent()).toBe(CODE)

  // The desk's page: its grant is kept, so its switch is on and can take it back, but the row is dim and says why, under the reason it uses the code.
  const off = await openIntegrations(app, chrome, entryPath(DESK_ID))
  await off.waitForSelector('#section-uses .use-row')
  expect(await deskRows(off)).toEqual([{ words: 'Cryptocurrency support (read)', dim: true, notes: ['Tells which coins it may offer', 'Off in Standards'], switch: true, on: true, label: `Cryptocurrency support (read), ${CODE}, off in standards` }])

  // Taking the grant back is the person's, and the list counts one holder fewer at its next read.
  await off.locator('#section-uses .use-row .switch').click()
  expect(await waitFor(async () => (await deskRows(off))[0]?.on === false)).toBe(true)
  expect((await deskRows(off))[0]).toMatchObject({ dim: true, notes: ['Tells which coins it may offer'] })
  await expectHeldLine(await openStandards(), holders(0))

  // Giving it again while the standard is off is refused, in words, and the switch goes back off: nothing is given that serves nothing.
  const again = await openIntegrations(app, chrome, entryPath(DESK_ID))
  await again.waitForSelector('#section-uses .use-row')
  await again.locator('#section-uses .use-row .switch').click()
  const notice = again.locator('.banner.error[role="alert"]:not([hidden])')
  await notice.waitFor()
  expect(await notice.textContent()).toBe('The standard of this code is off in Standards. Turn it on there first: nothing is given while it is off.')
  expect(await waitFor(async () => (await deskRows(again))[0]?.on === false)).toBe(true)
  await expectHeldLine(await openStandards(), holders(0))

  // On again: the list's line goes, and the desk may be given the grant, which is then drawn as any serving row.
  const back = await openStandards()
  await pressStandard(back, true)
  await expectHeldLine(back, null)
  const last = await openIntegrations(app, chrome, entryPath(DESK_ID))
  await last.waitForSelector('#section-uses .use-row')
  await last.locator('#section-uses .use-row .switch').click()
  expect(await waitFor(async () => (await deskRows(last))[0]?.on === true)).toBe(true)
  expect((await deskRows(last))[0]).toMatchObject({ dim: false, notes: ['Tells which coins it may offer'] })
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS * 2)

/** What the popup says of the site's one row and of its count on the main page, with the Uses page opened. */
async function usesAsShown (): Promise<{ summary: string, rows: Awaited<ReturnType<typeof readUses>>, notes: string[], dim: boolean[] }> {
  const popup = await openSiteInfo(app, chrome)
  const summary = (await popup.textContent('#uses-summary'))?.trim() ?? ''
  await popup.click('#uses-summary')
  await popup.waitForSelector('#uses-list .use-row')
  const rows = await readUses(popup)
  const notes = await popup.locator('#uses-list .use-row').evaluateAll((list) => list.map((row) => row.querySelector('.use-note')?.textContent ?? ''))
  const dim = await popup.locator('#uses-list .use-row').evaluateAll((list) => list.map((row) => row.classList.contains('off')))
  await closeSiteInfo(app, popup)
  return { summary, rows, notes, dim }
}

it('[app:use-refused-while-standard-off] the site popup lists a grant of a standard that is off as not serving, and as it was once the switch is on', async () => {
  const { site, view } = await newSite('standard-off-popup')
  const asked = askUseTracked(site, view, [CODE])
  await waitQuestion(app)
  await answerQuestion(app, 'Allow on this site')
  expect(await asked.outcome).toMatchObject({ handles: [{ code: CODE, functions: ['supported'] }] })

  const serving = await usesAsShown()
  expect(serving.summary).toContain('Uses 1 thing')
  expect(serving.notes).toEqual([''])
  expect(serving.dim).toEqual([false])

  await switchStandardInPlace('off')
  const off = await usesAsShown()
  // The grant is still listed, with its switch on so the person can take it back, but it is drawn as serving nothing and is not counted.
  expect(off.rows.map((row) => [row.tag, row.on])).toEqual([[CODE, true]])
  expect(off.notes).toEqual(['Off in Standards'])
  expect(off.dim).toEqual([true])
  expect(off.summary).toContain('Uses nothing from your browser')

  await switchStandardInPlace('on')
  const back = await usesAsShown()
  expect(back.notes).toEqual([''])
  expect(back.dim).toEqual([false])
  expect(back.summary).toContain('Uses 1 thing')
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)
