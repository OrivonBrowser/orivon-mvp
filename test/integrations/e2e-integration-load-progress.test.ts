// A website whose record an installed data source loads slowly. The source is a page (test/apps/integrations/progress-source/): while it
// mounts the site it says what it is doing, first a line no one may be shown as written (a direction override, markup, two thousand
// characters), then "1 of 5 chunks" to "3 of 5 chunks", and then it waits for an address the spec holds. The person installs it with Add
// to browser and opens a name whose only record is an `ar://` transaction.
//   - while the source works, the loading screen shows its line under the name of its row, cleaned and cut to a line that fits, as
//     text and never as markup; its fraction moves the bar;
//   - once the source answers, the page loads and the screen goes.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-integration-load-progress.test.ts
import { createServer } from 'node:http'
import type { Server, ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import type { InstallRunResult } from '../../src/main/integrations/install-runner.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { delay, findChrome, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase } from '../support/e2e-helpers.js'
import { overlayShown, waitOverlay } from '../support/auth-support.js'
import { answerQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { startArwStore } from '../support/arw-store-fixture.js'
import { devGrant, grantRequest, manifestOf } from '../support/web3sites-kept-support.js'
import { launchPhase, ownedByPublisher, profileOf, startRig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { progressSourceSiteFiles } from '../apps/integrations/progress-source/site.mjs'
import { seam } from './channel-support.js'

const SOURCE_SITE = 'chunksource.eth'
const SOURCE_ORIGIN = `https://${SOURCE_SITE}`
const SOURCE = integrationPrincipal(SOURCE_ORIGIN, 'progress-source') ?? ''
const PAGE_SITE = 'chunked.eth'
const PAGE_ID = 'C'.repeat(43)
const ROW_NAME = 'Chunk reporter'
const LOAD_TIMEOUT_MS = 90_000
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 2 + APP_CLOSE_RACE_MS * 2 + LOAD_TIMEOUT_MS * 3 + 300_000
const MAX_LINE = 100
const OVERRIDES = /[‪-‮⁦-⁩]/u

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

const enc = (text: string): Uint8Array => new TextEncoder().encode(text)

/** A loopback address whose every answer waits until `release()`; the source's mount asks it, so the spec decides how long the load lasts. */
async function startGate (): Promise<{ readonly url: string, readonly asked: () => number, release: () => void, close: () => Promise<void> }> {
  const waiting: ServerResponse[] = []
  let asked = 0
  let open = false
  const answer = (response: ServerResponse): void => { response.writeHead(200, { 'access-control-allow-origin': '*', 'content-type': 'text/plain' }).end('go') }
  const server: Server = createServer((_, response) => {
    asked++
    if (open) answer(response)
    else waiting.push(response)
  })
  await new Promise<void>((resolveListening) => { server.listen(0, '127.0.0.1', resolveListening) })
  return {
    url: `http://127.0.0.1:${String((server.address() as AddressInfo).port)}/gate`,
    asked: () => asked,
    release: () => { open = true; waiting.splice(0).forEach(answer) },
    close: async () => { await new Promise<void>((resolveClosed) => { server.close(() => { resolveClosed() }); server.closeAllConnections() }) }
  }
}

/** Adds what the site at `url` offers the way a person does: the install runs, asks, and is answered Add to browser in the panel. */
async function addFromSite (app: ElectronApplication, url: string): Promise<InstallRunResult | undefined> {
  await app.evaluate((_, address) => {
    (globalThis as unknown as { __orivonDevIntegrationInstall: { install: (url: string) => void } }).__orivonDevIntegrationInstall.install(address as string)
  }, url)
  const page = await waitQuestion(app, 90_000)
  await page.waitForSelector('.q:not(.arming)')
  await answerQuestion(app, 'Add to browser')
  const outcome = async (): Promise<InstallRunResult | undefined> =>
    await app.evaluate(() => (globalThis as unknown as { __orivonDevIntegrationInstall: { outcomes: unknown[] } }).__orivonDevIntegrationInstall.outcomes[0] as InstallRunResult | undefined)
  await waitFor(async () => (await outcome()) !== undefined, 60_000)
  return await outcome()
}

interface Reading {
  readonly by: string
  readonly detail: string
  readonly detailHtml: string
  readonly images: number
  readonly mode: string
  readonly width: number
}

/** What the loading screen says now: whose step it is, its line (as text and as markup) and the bar. */
async function read (screen: Page): Promise<Reading> {
  return await screen.evaluate(() => {
    const detail = document.querySelector('.loading-screen-detail')
    return {
      by: document.querySelector('.loading-screen-by')?.textContent ?? '',
      detail: detail?.textContent ?? '',
      detailHtml: detail?.innerHTML ?? '',
      images: document.querySelectorAll('img').length,
      mode: document.querySelector('.loading-screen-bar')?.getAttribute('data-mode') ?? '',
      width: Number.parseFloat((document.querySelector('.loading-screen-fill') as HTMLElement | null)?.style.width ?? '0')
    }
  })
}

it('[app:installed-source-says-what-it-is-doing] an installed data source says what it is doing while it loads a site, and the loading screen shows its line under its row name as plain text, cut to a line, then the page loads', async () => {
  await runPhase('integration-load-progress', async (check) => {
    const store = await startArwStore({ [PAGE_ID]: { '/index.html': enc('<!doctype html><meta charset="utf-8"><title>chunked page</title><body>chunked page</body>') } })
    const gate = await startGate()
    const rig = await startRig({ v1: await withDeclaredTree(progressSourceSiteFiles({ store: `http://127.0.0.1:${String(store.port)}`, gate: gate.url })) }, {})
    try {
      let app = await launchPhase(rig, { names: { [SOURCE_SITE]: 'v1' }, owners: ownedByPublisher(SOURCE_SITE) })
      await stubNativeDialogs(app)
      await devGrant(app, grantRequest(SOURCE_ORIGIN, manifestOf('app.orivon.integrations.chunks', 'Chunk reporter site')))
      const installed = await addFromSite(app, `${SOURCE_ORIGIN}/`)
      if (installed?.outcome !== 'installed') throw new Error(`the source was not installed: ${JSON.stringify(installed)}`)
      check(`the source is installed with Add to browser (${JSON.stringify(installed.ids)})`, installed.ids.length === 1)
      const profile = profileOf(app)
      await closeElectronApp(app, APP_CLOSE_RACE_MS, { keepProfile: true })

      app = await launchPhase(rig, { names: { [SOURCE_SITE]: 'v1', [PAGE_SITE]: { 'content.arw': `ar://${PAGE_ID}` } }, owners: ownedByPublisher(SOURCE_SITE), reuse: profile })
      const started = await seam<{ ok: boolean }>(app, 'start', SOURCE)
      if (!started.ok) throw new Error(`the source did not start: ${JSON.stringify(started)}`)

      const chrome = findChrome(app)
      await clickAddressBarRetrying(chrome, PAGE_SITE)
      const screen = await waitOverlay(app, 'loading-screen')

      // The source's first line is hostile: the screen shows it cleaned and cut, as characters, and nothing else the source said ever reaches it.
      const seen: Reading[] = []
      const sample = async (): Promise<Reading> => {
        const reading = await read(screen)
        seen.push(reading)
        return reading
      }
      const cleaned = await waitFor(async () => (await sample()).detail.startsWith('<img src=x onerror=alert(1)>'), LOAD_TIMEOUT_MS)
      const hostile = seen.at(-1)
      check(`the first line is shown cut to one line of plain text (${JSON.stringify(hostile?.detail)})`, cleaned && hostile !== undefined && hostile.detail.length <= MAX_LINE && hostile.detail.endsWith('…') && !OVERRIDES.test(hostile.detail))
      check('and as characters, never as markup', hostile !== undefined && hostile.images === 0 && hostile.detailHtml.includes('&lt;img'))

      const counted = await waitFor(async () => (await sample()).detail === '3 of 5 chunks', LOAD_TIMEOUT_MS)
      const third = seen.at(-1)
      check(`the screen says "3 of 5 chunks" (${JSON.stringify(third)})`, counted)
      check(`under its own row name, the manifest's: a source cannot put another row's name there (${JSON.stringify(third?.by)})`, third !== undefined && third.by.includes(ROW_NAME))
      check(`its fraction fills the bar to 60% (${JSON.stringify({ mode: third?.mode, width: third?.width })})`, third?.mode === 'fraction' && Math.abs((third.width) - 60) < 1)
      check(`every line the screen showed fits in ${String(MAX_LINE)} characters and holds no direction override (${String(seen.length)} readings)`, seen.every((one) => one.detail.length <= MAX_LINE && !OVERRIDES.test(one.detail) && one.images === 0))
      check('the source was asked once, and is still waiting', gate.asked() === 1 && await overlayShown(app, 'loading-screen'))

      await delay(1_200)
      check('a line keeps its place while the source says nothing', (await read(screen)).detail === '3 of 5 chunks')

      gate.release()
      const loaded = await waitForTab(chrome, { title: 'chunked page' }, LOAD_TIMEOUT_MS)
      check(`once the source answers, the page loads (${JSON.stringify(loaded.info)})`, loaded.ok)
      check('and the loading screen goes', await waitFor(async () => !await overlayShown(app, 'loading-screen'), 10_000))
    } finally {
      gate.release()
      await rig.close()
      await store.close()
      await gate.close()
    }
  })
}, TEST_TIMEOUT_MS)
