// Every page finds the `window.chrome` Chromium gives it: `loadTimes()`, `csi()` and `app`, with the document's own load
// times and the plain answer that no Chrome app is installed. The top page has it before its first script; the frames below
// it, of the page's own site and of another, have it once their document has committed. The shapes and answers below were read from Chromium itself.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/page/e2e-page-chrome-object.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Frame, Page } from 'playwright'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { html, launchShell, QA_TEST_TIMEOUT_MS, startServer, visit } from '../support/qa-helpers.js'
import type { FixtureServer } from '../support/qa-helpers.js'
import { waitFor } from '../support/smoke-helpers.mjs'

interface ChromeMembers {
  loadTimes: () => Record<string, unknown>
  csi: () => Record<string, number>
  app: {
    isInstalled: boolean
    getDetails: () => unknown
    getIsInstalled: () => boolean
    installState: (callback: (state: string) => void) => void
    runningState: () => string
    InstallState: Record<string, string>
    RunningState: Record<string, string>
  }
}

const MEMBERS = ['app', 'csi', 'loadTimes']

let app: ElectronApplication
let view: Page
let own: FixtureServer
let other: FixtureServer

beforeAll(async () => {
  other = await startServer((_request, response) => { html(response, '<!doctype html><title>other site</title><p>another site') })
  own = await startServer((request, response) => {
    if (request.url === '/frame') { html(response, '<!doctype html><title>own frame</title><p>own frame'); return }
    html(response, `<!doctype html><title>chrome object</title><script>window.first = Object.keys(window.chrome || {}).sort()</script>
      <p>page</p><iframe src="/frame"></iframe><iframe src="${other.origin}/"></iframe>`)
  })
  const launched = await launchShell()
  app = launched.app
  view = await visit(app, launched.chrome, `${own.origin}/`)
  await view.waitForLoadState('load')
}, 180_000)

afterAll(async () => {
  await closeElectron(app)
  await own.close()
  await other.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** What a document's own `chrome` says, beside the times its Performance API gives. */
const read = async (where: Page | Frame): Promise<{ members: string[], times: Record<string, unknown>, csi: Record<string, number>, app: unknown, own: Record<string, unknown> }> => await where.evaluate(async () => {
  const { chrome } = window as unknown as { chrome: ChromeMembers }
  const { timing } = performance
  const [navigation] = performance.getEntriesByType('navigation') as PerformanceNavigationTiming[]
  return {
    members: Object.keys(chrome).sort(),
    times: chrome.loadTimes(),
    csi: chrome.csi(),
    app: {
      isInstalled: chrome.app.isInstalled, details: chrome.app.getDetails(), installed: chrome.app.getIsInstalled(), running: chrome.app.runningState(),
      state: await new Promise((resolve) => { chrome.app.installState(resolve) }), InstallState: chrome.app.InstallState, RunningState: chrome.app.RunningState
    },
    own: { start: timing.navigationStart, response: timing.responseStart, parsed: timing.domContentLoadedEventEnd, loaded: timing.loadEventEnd, hop: navigation?.nextHopProtocol }
  }
})

const expectChromium = (seen: Awaited<ReturnType<typeof read>>, navigationType: string, tran: number): void => {
  expect(seen.members).toEqual(MEMBERS)
  const { start, response, parsed, loaded, hop } = seen.own as { start: number, response: number, parsed: number, loaded: number, hop: string }
  expect(loaded).toBeGreaterThan(0)
  const { firstPaintTime, ...times } = seen.times
  expect(times).toEqual({
    requestTime: start / 1000,
    startLoadTime: start / 1000,
    commitLoadTime: response / 1000,
    finishDocumentLoadTime: parsed / 1000,
    finishLoadTime: loaded / 1000,
    firstPaintAfterLoadTime: 0,
    navigationType,
    wasFetchedViaSpdy: false,
    wasNpnNegotiated: false,
    npnNegotiatedProtocol: 'unknown',
    wasAlternateProtocolAvailable: false,
    connectionInfo: hop
  })
  expect(hop).toBe('http/1.1')
  // Zero until the document has painted, and never before it was asked for.
  expect(firstPaintTime === 0 || (firstPaintTime as number) >= start / 1000).toBe(true)
  expect(Object.keys(seen.csi).sort()).toEqual(['onloadT', 'pageT', 'startE', 'tran'])
  expect(seen.csi).toMatchObject({ startE: start, onloadT: parsed, tran })
  expect(seen.csi.pageT).toBeGreaterThan(0)
  expect(seen.app).toEqual({
    isInstalled: false,
    details: null,
    installed: false,
    running: 'cannot_run',
    state: 'not_installed',
    InstallState: { DISABLED: 'disabled', INSTALLED: 'installed', NOT_INSTALLED: 'not_installed' },
    RunningState: { CANNOT_RUN: 'cannot_run', READY_TO_RUN: 'ready_to_run', RUNNING: 'running' }
  })
}

it('[app:page-chrome-object-as-in-chromium] a page finds the chrome.loadTimes, chrome.csi and chrome.app of Chromium before its first script runs, answering with its own load times', async () => {
  expect(await view.evaluate(() => (window as unknown as { first: string[] }).first)).toEqual(MEMBERS)
  expectChromium(await read(view), 'Other', 15)
  await view.reload()
  await view.waitForLoadState('load')
  expectChromium(await read(view), 'Reload', 16)
}, QA_TEST_TIMEOUT_MS)

it('[app:frame-chrome-object-as-in-chromium] a frame of the page\'s own site and a frame of another site find the same members, with the frame\'s own load times', async () => {
  for (const address of [`${own.origin}/frame`, `${other.origin}/`]) {
    const frame = view.frames().find((one) => one.url() === address) as Frame
    expect(frame, address).toBeDefined()
    expect(await waitFor(async () => await frame.evaluate(() => Object.keys((window as unknown as { chrome?: object }).chrome ?? {}).length === 3)), address).toBe(true)
    expectChromium(await read(frame), 'Other', 15)
  }
}, QA_TEST_TIMEOUT_MS)
