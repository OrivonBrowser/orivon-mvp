// The app served by a PLAIN STATIC SERVER, granted at its own origin, with no
// install of any kind: no bundle fetch, no hash pin, no cached serving.
//
// WHAT THIS TESTS, AND WHY IT IS A DIFFERENT CLAIM FROM
// e2e-freetube-app.test.ts. That file installs the app the way ADR-0007's
// serve-from-cache path does, and proves an INSTALLED app works. This one
// proves the thing installation was never supposed to be a precondition for:
// capabilities attach to a URL, the page keeps being served by whoever hosts
// it, and `test/apps/freetube/serve.mjs` stays a file server that executes no
// logic of its own.
//
// The grant is issued through `__orivonDevGrant` rather than the consent
// prompt, so this file isolates what a granted live origin can DO from how it
// gets granted. The real prompt-to-app-tab path is e2e-loopback-grant.test.ts.
//
// THE PAGE'S POLICY IS THE INSTALLED ONE. The server hosts the page, and Orivon
// adds the Content-Security-Policy an installed copy is served to that response
// (src/main/install/granted-origin-csp.ts), so a port is tried against what it
// ships into. The media checks below hold the live origin to the media-src an
// installed copy has: blob: admitted, a CDN host the manifest cannot name refused.
//
// NO HERMETIC_RESOLVER: the app has to reach real YouTube for this to mean
// anything, so this is not hermetic and must not gate CI. SKIPPED UNDER CI
// (`CI=true`, set by GitHub Actions) unless `ORIVON_E2E_LIVE=1`: YouTube
// resolving a stream from a CI runner within the playback deadline is not
// something this repository controls, and a timeout there says nothing
// about the change under review. A local run still runs it by default.
//
// RUN THIS WITH:
//   node scripts/build/build-e2e.mjs && npx vitest run --config test/vitest.e2e.config.ts test/ported-apps/e2e-freetube-live-origin.test.ts
import { afterAll, expect, it } from 'vitest'
import type { ChildProcess } from 'node:child_process'
import { join } from 'node:path'
import { assertNoElectronSurvivors, launchElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { evaluateRetrying, findChrome, findViewShowing, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, asPage, clickAddressBarRetrying, closeElectronApp, killChild, runPhase, waitForAddressBarStable, shellWindowCount } from '../support/e2e-helpers.js'
import { AS_PAGE_SCRIPT_URL, PORT_APP_FREETUBE, clearFreetubeAsPageScript, grantOriginOnly, readAppManifest, setFreetubeAsPageScript, startOwnServer } from '../support/freetube-fixture.js'

const LIVE = process.env['CI'] !== 'true' || process.env['ORIVON_E2E_LIVE'] === '1'

const HOST = '127.0.0.1'
const PORT = PORT_APP_FREETUBE
const ORIGIN = `http://${HOST}:${PORT}`

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const TEST_TIMEOUT_MS =
  ADDRESS_BAR_STABLE_TIMEOUT_MS + DEFAULT_ACTION_TIMEOUT_MS * 3 +
  8_000 * 6 + 60_000 + APP_CLOSE_RACE_MS + 30_000

it.skipIf(!LIVE)(
  'the app works from a plain static server at its own URL, granted per-origin, with nothing installed',
  async () => {
    await runPhase('freetube-live-origin', async (check) => {
      let app: Awaited<ReturnType<typeof launchElectron>> | undefined
      let server: ChildProcess | undefined
      try {
        server = await startOwnServer('freetube-server', join(process.cwd(), 'test', 'apps', 'freetube', 'serve.mjs'), ['--port', String(PORT)])
        check('a plain static file server is up, serving test/apps/freetube/ and nothing else', true)

        app = await launchElectron({ appPath: '.' })

        const manifest = await readAppManifest()
        const granted = await grantOriginOnly(app.evaluate.bind(app), manifest, ORIGIN)
        check('the origin is registered and granted -- no pin, no cached bundle, no serve registration', granted.hooksPresent)
        if (!granted.hooksPresent) throw new Error('dev grant hook missing -- build with node scripts/build/build-e2e.mjs')

        await waitFor(async () => await shellWindowCount(app as NonNullable<typeof app>) === 2)
        const chrome = findChrome(app)
        await waitForAddressBarStable(chrome)
        await clickAddressBarRetrying(chrome, `${ORIGIN}/`)
        const navigated = await waitForTab(chrome, { address: `${ORIGIN}/`, title: 'FreeTube for Orivon' })
        check('the page loads from the static server, over plain http', navigated.ok, navigated.ok ? undefined : JSON.stringify(navigated.info))
        if (!navigated.ok) throw new Error('navigation to the live origin failed')

        const view = findViewShowing(app, chrome, `${ORIGIN}/`)
        if (view === undefined) throw new Error('no view found showing the live origin')

        // window.orivon.app.grants() must run as a script the page itself
        // loaded, not through Playwright's page.evaluate() (ADR-0045;
        // main-world-socket.ts's README.md Design notes) -- asPage
        // (e2e-helpers.ts) does that via a real <script src>, served here
        // by writing straight into serve.mjs's own static root
        // (freetube-fixture.ts's setFreetubeAsPageScript).
        const detected = await asPage(view, setFreetubeAsPageScript, `${ORIGIN}/${AS_PAGE_SCRIPT_URL}`, async () => {
          const grants = await (globalThis as unknown as { orivon: { app: { grants: () => Promise<unknown[]> } } }).orivon.app.grants()
          return {
            // The tell: the routed fetch is an ordinary JS function, while
            // a native one reports [native code]. That is all it claims --
            // the routed binding carries the platform's own descriptor.
            notNativeFetch: !/\[native code\]/.test(String(globalThis.fetch)),
            grantKinds: (grants as Array<{ capability: string }>).map((g) => g.capability)
          }
        })
        clearFreetubeAsPageScript()
        check(
          'GRANTING THE URL ALONE MAKES IT AN APP TAB: window.fetch is not the platform\'s own, so the routed fetch is installed, with nothing installed to disk',
          detected.notNativeFetch,
          JSON.stringify(detected)
        )
        check('the origin holds the grants its manifest declared', detected.grantKinds.includes('https.connect'), JSON.stringify(detected.grantKinds))

        const searched = await evaluateRetrying(view, async () => {
          globalThis.location.hash = '#/search/lofi%20hip%20hop'
          const deadline = Date.now() + 45_000
          while (Date.now() < deadline) {
            const cards = document.querySelectorAll('.card')
            const problem = document.querySelector('.notice-warn, .notice-error')
            if (cards.length > 0) return { cards: cards.length, first: document.querySelector('.card-title')?.textContent ?? '', problem: undefined }
            if (problem !== null) return { cards: 0, first: '', problem: problem.textContent?.slice(0, 200) }
            await new Promise((resolve) => setTimeout(resolve, 400))
          }
          return { cards: 0, first: '', problem: 'timed out' }
        }, 60_000)

        check(
          'a real YouTube search works from the plain-http origin, through the broker',
          searched.cards > 0,
          JSON.stringify(searched)
        )

        // The policy is measured on a live <video>, not read: MSE playback hands
        // the element a blob: URL, which media-src must admit, and a CDN host
        // outside the manifest's hosts must be refused.
        const mediaProbe = await evaluateRetrying(view, async () => {
          const violations: string[] = []
          document.addEventListener('securitypolicyviolation', (event) => { violations.push(`${event.violatedDirective} <- ${event.blockedURI}`) })
          const tryLoad = async (src: string): Promise<string> => {
            const video = document.createElement('video')
            return await new Promise((resolve) => {
              const timer = setTimeout(() => resolve('timeout'), 6_000)
              video.addEventListener('loadedmetadata', () => { clearTimeout(timer); resolve('loaded') })
              video.addEventListener('error', () => { clearTimeout(timer); resolve(`error code ${video.error?.code ?? '?'}`) })
              video.src = src
              video.load()
            })
          }
          const blob = URL.createObjectURL(new Blob([new Uint8Array([0, 0, 0, 0])], { type: 'video/mp4' }))
          const blobOutcome = await tryLoad(blob)
          const blobViolations = violations.filter((entry) => entry.startsWith('media-src') && entry.includes('blob')).length
          const remoteOutcome = await tryLoad('https://rr1---sn-4g5ednsk.googlevideo.com/videoplayback?probe=1')
          return { blobOutcome, remoteOutcome, blobViolations, violations }
        }, 30_000)

        check(
          "on a LIVE origin, the served media-src admits a blob: URL (MSE playback), as an installed copy's does",
          mediaProbe.blobViolations === 0,
          JSON.stringify(mediaProbe)
        )
        check(
          "on a LIVE origin, the served media-src refuses a CDN host the manifest cannot name, as an installed copy's does",
          (mediaProbe.violations as string[]).some((entry: string) => entry.startsWith('media-src') && entry.includes('googlevideo.com')),
          JSON.stringify(mediaProbe)
        )

        // With that policy, a stream from a host the manifest cannot name is
        // blocked, and the player has to say so: it reports the wall it hit
        // rather than going blank. A stream from a host the manifest names would play (unmeasured).
        const playback = await evaluateRetrying(view, async () => {
          globalThis.location.hash = '#/watch/dQw4w9WgXcQ'
          const deadline = Date.now() + 60_000
          while (Date.now() < deadline) {
            const status = document.querySelector('.player-status')
            const video = document.querySelector('video')
            if (status !== null && !(status.textContent ?? '').startsWith('Resolving')) {
              return {
                status: status.textContent ?? '',
                readyState: (video as HTMLVideoElement | null)?.readyState ?? -1,
                duration: (video as HTMLVideoElement | null)?.duration ?? 0
              }
            }
            await new Promise((resolve) => setTimeout(resolve, 500))
          }
          return { status: 'timed out', readyState: -1, duration: 0 }
        }, 75_000)

        const playing = playback.readyState > 0
        const namesTheWall = playback.status.includes('Content-Security-Policy (media-src)')
        check(
          `PLAYBACK on a live origin plays, or names the media-src wall that stops it: "${playback.status}" (readyState ${String(playback.readyState)}, duration ${String(Math.round(playback.duration))}s)`,
          playing || namesTheWall,
          JSON.stringify(playback)
        )

        await closeElectronApp(app)
        app = undefined
      } finally {
        if (app !== undefined) await closeElectronApp(app)
        if (server !== undefined) await killChild(server)
        clearFreetubeAsPageScript()
      }
    })
  },
  TEST_TIMEOUT_MS
)
