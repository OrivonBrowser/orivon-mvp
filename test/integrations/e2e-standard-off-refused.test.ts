// A standard the person switched off (Settings > Integrations > Standards) is asked for by no site: while its row is off a site's `orivon.use` of one of its codes
// draws no question and gives no handle, a handle the site took before is refused with the words that say why, and a site that never held the code is told only what
// it was always told. The grant the site holds is kept, and serves again, with no question, when the switch is put back on. The switch is the person's own: the
// `setState` the Integrations page sends over the `integrations` domain.
//
//   node scripts/build-e2e.mjs && node scripts/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-standard-off-refused.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { openIntegrations } from '../support/integrations-page-support.js'
import { answerQuestion, noNativeDialogs, questionGone, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'
import { pageCall } from '../app-behaviours/app-behaviour-support.js'
import { askUse, askUseTracked, callCode, holdHandle, registerBareSite, startAppServer } from './use-support.js'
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

/** The person's switch on the standard, as the Integrations page sends it. */
async function switchStandard (settings: Page, state: 'on' | 'off'): Promise<void> {
  const answer = await settings.evaluate(async (body) => await (window as unknown as { orivonInternal: { request: (domain: string, command: unknown) => Promise<{ ok: boolean, reason?: string }> } }).orivonInternal.request('integrations', body), { type: 'setState', id: ROW, key: 'standard', state })
  expect(answer.ok, JSON.stringify(answer)).toBe(true)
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

it('[app:use-refused-while-standard-off] a standard turned off is refused to a site that holds it and to one that does not, keeps the grant, and serves it again, with no question, when it is turned on', async () => {
  const { site, view } = await newSite('standard-off')
  const asked = askUseTracked(site, view, [CODE])
  await waitQuestion(app)
  await answerQuestion(app, 'Allow on this site')
  expect(await asked.outcome).toMatchObject({ handles: [{ code: CODE, functions: ['supported'] }] })
  expect(await callCode(site, view, CODE, 'supported', [])).toEqual({ value: ['BTC_0_1', 'ETH_0_1', 'NOSTR_0_1'] })
  await holdHandle(site, view, CODE)

  const settings = await openIntegrations(app, chrome)
  await switchStandard(settings, 'off')

  // The handle the site took before is refused, and is told why: it holds the grant, so it hears that the standard is off and where the switch is.
  expect(await callHeldWords(site, view, 'supported')).toEqual({ code: 'unavailable', message: WORDS })
  // Asking again draws no question and gives no handle, as for a code the browser does not describe.
  expect(await askUse(site, view, [CODE])).toEqual({ handles: [null] })
  expect(await callCode(site, view, CODE, 'supported', [])).toEqual({ error: 'no-handle' })
  expect(await questionGone(app)).toBe(true)

  // A site that was never allowed the code is told nothing of the switch: it gets no handle and no question, as it did before.
  const other = await newSite('standard-off-other')
  expect(await askUse(other.site, other.view, [CODE])).toEqual({ handles: [null] })
  expect(await questionGone(app)).toBe(true)

  await switchStandard(settings, 'on')
  // The grant was kept: the handle from before works again, a new ask draws no question, and the site that never held the code is asked as any site is.
  expect(await callHeldWords(site, view, 'supported')).toBe('ok')
  expect(await askUse(site, view, [CODE])).toMatchObject({ handles: [{ code: CODE, functions: ['supported'] }] })
  expect(await callCode(site, view, CODE, 'supported', [])).toEqual({ value: ['BTC_0_1', 'ETH_0_1', 'NOSTR_0_1'] })
  expect(await questionGone(app)).toBe(true)
  const again = askUseTracked(other.site, other.view, [CODE])
  await waitQuestion(app)
  await answerQuestion(app, 'Not now')
  expect(await again.outcome).toEqual({ error: 'denied' })
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS * 2)
