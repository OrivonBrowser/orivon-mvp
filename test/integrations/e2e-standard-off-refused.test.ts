// A standard the person switched off (Settings > Integrations > Standards) is asked for by no site: while its row is off a site's `orivon.use` of one of its codes
// draws no question and gives no handle, a handle the site took before is refused with the words that say why, and a site that never held the code is told only what
// it was always told. The grant the site holds is kept, and serves again, with no question, when the switch is put back on. The switch is the person's own: the
// `setState` the Integrations page sends over the `integrations` domain. The site info popup lists the grant while the switch is off as a row that serves
// nothing, "Off in Standards", and counts it for nothing on its main page.
//
//   node scripts/build-e2e.mjs && node scripts/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-standard-off-refused.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { openIntegrations } from '../support/integrations-page-support.js'
import { answerQuestion, noNativeDialogs, questionGone, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'
import { pageCall } from '../app-behaviours/app-behaviour-support.js'
import { askUse, askUseTracked, callCode, closeSiteInfo, holdHandle, openSiteInfo, readUses, registerBareSite, startAppServer } from './use-support.js'
import type { AppServer } from './use-support.js'

const CODE = 'CRYPTO_ACCESS_0_1'
const ROW = `builtin:std-${CODE}`
/** What a holder of the grant is told while the switch is off: the standard is unavailable, and where the person turns it on. */
const WORDS = 'this standard is turned off in Settings > Integrations > Standards'

let app: ElectronApplication
let chrome: Page
const servers: AppServer[] = []

beforeAll(async () => {
  const launched = await launchShell()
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
async function switchStandardInPlace (state: 'on' | 'off'): Promise<void> {
  const done = await app.evaluate((_electron, request) => {
    const hook = (globalThis as unknown as { __orivonDevIntegrations?: { switchOff: (id: string, key: string) => boolean, switchOn: (id: string, key: string) => boolean } }).__orivonDevIntegrations
    return request.state === 'off' ? hook?.switchOff(request.id, 'standard') : hook?.switchOn(request.id, 'standard')
  }, { id: ROW, state })
  expect(done, 'run this against the e2e build (node scripts/build-e2e.mjs)').toBe(true)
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
