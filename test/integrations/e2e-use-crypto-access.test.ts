// `CRYPTO_ACCESS_0_1` from a real page in the real shell: which cryptocurrencies a browser supports tells people apart, so a site is
// answered nothing about it before the person allows it, and the answer comes from the browser itself: the codes of the
// cryptocurrencies its own wallet answers.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-use-crypto-access.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, questionGone, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'
import { delay } from '../support/smoke-helpers.mjs'
import { askUseTracked, callCode, readRows, registerBareSite, startAppServer } from './use-support.js'
import type { AppServer } from './use-support.js'

/** How long a question that must not appear is given to appear. */
const ABSENCE_SETTLE_MS = 600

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

/** A fresh site: its own origin, so its answers never reach another test. */
async function newSite (id: string): Promise<{ site: AppServer, view: Page }> {
  const site = await startAppServer()
  servers.push(site)
  await registerBareSite(app, site.origin, id)
  return { site, view: await visit(app, chrome, `${site.origin}/`) }
}

it('[app:crypto-access-code-answers] asks before saying anything, then answers the list the browser supports, which holds the wallet\'s three codes', async () => {
  const { site, view } = await newSite('crypto-access')
  const asked = askUseTracked(site, view, ['CRYPTO_ACCESS_0_1'])
  const panel = await waitQuestion(app)
  await panel.waitForSelector('.q:not(.arming)')

  // The page has learned nothing while the person decides: not the list, and not whether the browser has one.
  await delay(ABSENCE_SETTLE_MS)
  expect(asked.settled()).toBe(false)
  const rows = await readRows(panel)
  expect(rows).toHaveLength(1)
  expect(rows[0]).toMatchObject({ words: 'See which cryptocurrencies your browser supports', tag: 'CRYPTO_ACCESS_0_1', risk: 'Low', on: true })
  expect(rows[0]?.detail).toBe('Answered by Your browser (this computer) · Integration not rated\nWhat it learns: nothing: the browser answers')
  await answerQuestion(app, 'Allow on this site')

  expect(await asked.outcome).toMatchObject({ handles: [{ code: 'CRYPTO_ACCESS_0_1', functions: ['supported'] }] })
  expect(await callCode(site, view, 'CRYPTO_ACCESS_0_1', 'supported', [])).toEqual({ value: ['BTC_0_1', 'ETH_0_1', 'NOSTR_0_1'] })
  expect(await questionGone(app)).toBe(true)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('tells a site the person turned away nothing about the list', async () => {
  const { site, view } = await newSite('crypto-access-denied')
  const asked = askUseTracked(site, view, ['CRYPTO_ACCESS_0_1'])
  await waitQuestion(app)
  await answerQuestion(app, 'Not now')
  expect(await asked.outcome).toEqual({ error: 'denied' })
  expect(await callCode(site, view, 'CRYPTO_ACCESS_0_1', 'supported', [])).toEqual({ error: 'no-handle' })
  expect(await questionGone(app)).toBe(true)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)
