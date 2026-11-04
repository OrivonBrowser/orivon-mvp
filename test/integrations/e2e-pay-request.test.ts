// `orivon.pay` from a real page in the real shell: a request is taken only from a page whose script the person's own click started, the
// site's right to ask for payments is asked once through the question every standard code draws, and a payment that the person did not
// confirm ends one way, `denied`, whatever the reason. The payment sheet itself is not built in this version, so what the person sees
// where it will be is a notice that says nothing was sent. A page that is not secure (plain http to a name that is not this computer) is
// answered `unavailable` before any of that.
//
//   node scripts/build-e2e.mjs && node scripts/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-pay-request.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { pageCall } from '../app-behaviours/app-behaviour-support.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, questionGone, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'
import { delay, waitFor } from '../support/smoke-helpers.mjs'
import { armButton, click, DENIED_MESSAGE, forgeUserActivation, NO_SHEET_WORDS, payOutcome, seen, settled, statusOf, waitNotice } from './pay-support.js'
import type { PaySeen } from './pay-support.js'
import { NAMED_HOST_RULES, readRows, registerBareSite, startAppServer, underName } from './use-support.js'
import type { AppServer } from './use-support.js'

/** How long a question that must not appear is given to appear. */
const ABSENCE_SETTLE_MS = 600

let app: ElectronApplication
let chrome: Page
const servers: AppServer[] = []

beforeAll(async () => {
  const launched = await launchShell({ args: [NAMED_HOST_RULES] })
  app = launched.app
  chrome = launched.chrome
  await stubNativeDialogs(app)
}, 120_000)

afterAll(async () => {
  await app.close().catch(() => {})
  await Promise.all(servers.map(async (server) => { await server.close() }))
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** A fresh site: its own origin, so the answer about its right to ask never reaches another test. */
async function newSite (id: string): Promise<{ site: AppServer, view: Page }> {
  const site = await startAppServer()
  servers.push(site)
  await registerBareSite(app, site.origin, id)
  return { site, view: await visit(app, chrome, `${site.origin}/`) }
}

it('[app:pay-needs-user-activation] answers denied, with no question and no sheet, to a call the person\'s own click did not start', async () => {
  const { site, view } = await newSite('pay-activation')
  // A call from a script that no click started.
  expect(await payOutcome(site, view)).toBe('denied')

  // A script's own click is not the person's: the browser's record of input holds none.
  await armButton(site, view)
  expect(await pageCall(site, view, () => { document.getElementById('pay')?.click() })).toBeUndefined()
  expect(await waitFor(async () => (await seen(site, view))[0]?.error !== undefined)).toBe(true)
  expect((await seen(site, view))[0]).toMatchObject({ error: 'denied' })

  // A page that makes its own `navigator.userActivation` read active: the page owns that object, the browser does not read it from there.
  await forgeUserActivation(site, view)
  expect(await payOutcome(site, view)).toBe('denied')

  await delay(ABSENCE_SETTLE_MS)
  expect(await questionGone(app)).toBe(true)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:pay-asks-the-pay-grant-once] asks the site\'s right to ask for payments once, before any sheet, and a payment the person closes ends denied', async () => {
  const { site, view } = await newSite('pay-grant')
  await armButton(site, view, 2)
  await click(view)

  // The page has learned nothing while the person decides: not whether payments work, and not whether it may ask.
  const panel = await waitQuestion(app)
  await panel.waitForSelector('.q:not(.arming)')
  await delay(ABSENCE_SETTLE_MS)
  const rows = await readRows(panel)
  expect(rows).toHaveLength(1)
  expect(rows[0]).toMatchObject({ words: 'Ask you for payments', tag: 'PAY_0_1', on: true })
  expect(rows[0]?.detail).toContain('What it learns: nothing: the browser answers')
  expect((await readQuestion(panel)).origin).toContain(new URL(site.origin).host)
  expect((await seen(site, view)).map((record) => record.id)).toEqual([undefined, undefined])

  // A second payment while the tab has one open is refused as too many at once; it did not draw a second question.
  expect(await waitFor(async () => (await seen(site, view))[1]?.error === 'limit')).toBe(true)
  expect((await seen(site, view))[0]).toMatchObject({ closed: false })
  await answerQuestion(app, 'Allow on this site')

  // Where the sheet will be, the person is told there is none, and no sheet follows the Allow asking for a provider of a code the browser answers itself.
  const { said } = await waitNotice(app)
  expect(said.message).toBe(NO_SHEET_WORDS)
  expect(said.buttons).toEqual(['Close'])
  expect(await waitFor(async () => (await seen(site, view))[0]?.id !== undefined)).toBe(true)
  const during = (await seen(site, view))[0] as PaySeen
  expect(during.id).toMatch(/^pay_[0-9a-f]{32}$/)
  expect(during.frozen).toBe(true)
  expect(during.ended).toBeUndefined()
  expect(await statusOf(site, view)).toBe('asking')

  await answerQuestion(app, 'Close')
  const ended = await settled(site, view, 0)
  expect(ended.ended).toEqual({ error: 'denied', message: DENIED_MESSAGE })
  expect(await waitFor(async () => (await seen(site, view))[0]?.closed === true)).toBe(true)
  expect(await statusOf(site, view)).toBe('denied')
  expect(await questionGone(app)).toBe(true)

  // The right is held now: the next click goes straight to the sheet, and ends the same way.
  await armButton(site, view)
  await click(view)
  const again = await waitNotice(app)
  expect(again.said.message).toBe(NO_SHEET_WORDS)
  await answerQuestion(app, 'Close')
  expect((await settled(site, view, 0)).ended).toEqual({ error: 'denied', message: DENIED_MESSAGE })
  expect(await questionGone(app)).toBe(true)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:pay-asks-the-pay-grant-once] answers a site the person turned away denied, and shows no sheet', async () => {
  const { site, view } = await newSite('pay-declined')
  await armButton(site, view)
  await click(view)
  await waitQuestion(app)
  await answerQuestion(app, 'Not now')
  expect(await settled(site, view, 0)).toMatchObject({ error: 'denied' })
  await delay(ABSENCE_SETTLE_MS)
  expect(await questionGone(app)).toBe(true)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:pay-needs-a-secure-page] answers unavailable, with no question and no sheet, to a call the person\'s click started on a plain-http page that is not on this computer', async () => {
  const served = await startAppServer()
  servers.push(served)
  const site = underName(served)
  expect(new URL(site.origin).protocol).toBe('http:')
  await registerBareSite(app, site.origin, 'pay-plain-http')
  const view = await visit(app, chrome, `${site.origin}/`)
  await armButton(site, view)
  await click(view)
  expect(await settled(site, view, 0)).toMatchObject({ error: 'unavailable' })
  await delay(ABSENCE_SETTLE_MS)
  expect(await questionGone(app)).toBe(true)
  expect(await noNativeDialogs(app)).toEqual([])

  // The same server under the name of this computer is a secure page, and the same click asks the person.
  const here = served
  await registerBareSite(app, here.origin, 'pay-loopback')
  const local = await visit(app, chrome, `${here.origin}/`)
  await armButton(here, local)
  await click(local)
  await waitQuestion(app)
  await answerQuestion(app, 'Not now')
  expect(await settled(here, local, 0)).toMatchObject({ error: 'denied' })
}, QA_TEST_TIMEOUT_MS)
