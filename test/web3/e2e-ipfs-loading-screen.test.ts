// An `ipfs://` page the verifier is still gathering is covered by the protocol's loading screen, which says
// what is happening, step by step with the time each takes, and goes away once the page's document is ready. Driven through the test
// seam's gateway with a delay on every block, so nothing leaves the machine and the load lasts long enough to look at.
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors, launchElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { ABSENCE_SETTLE_MS, delay, findChrome, HERMETIC_RESOLVER, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase, waitForAddressBarStable, shellWindowCount } from '../support/e2e-helpers.js'
import { overlayShown, setScheme, waitOverlay } from '../support/auth-support.js'
import { QA_ROOT } from '../support/qa-evidence.mjs'
import { ipfsGatewayEnv, startNamedGateway } from '../support/ipfs-gateway-names.js'

/** Each block answers this late, so the fetch of the page's bytes lasts long enough to read, to tick through and to photograph. */
const BLOCK_DELAY_MS = 5_000
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 2 + DEFAULT_ACTION_TIMEOUT_MS * 6 + APP_CLOSE_RACE_MS + 90_000

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

it('covers the tab with the IPFS loading screen while the page loads, and takes it away when the page is ready', async () => {
  await runPhase('ipfs-loading-screen', async (check) => {
    const gateway = await startNamedGateway({
      site: { 'index.html': '<!doctype html><meta charset="utf-8"><title>loading screen fixture</title><body>the page</body>' }
    }, { blockDelayMs: BLOCK_DELAY_MS })
    const site = gateway.roots['site']!
    let app: Awaited<ReturnType<typeof launchElectron>> | undefined
    try {
      app = await launchElectron({
        appPath: '.',
        args: [HERMETIC_RESOLVER],
        env: { ORIVON_TEST_ETH_FIXTURES: JSON.stringify({}), ...ipfsGatewayEnv(gateway), ORIVON_TEST_DOH: `${gateway.url}/dns-query` }
      })
      const running = app
      const listening = await waitFor(async () => await running.evaluate(() => { const seam = (globalThis as { __orivonDevEthFixtures?: { listening: boolean, start?: () => void } }).__orivonDevEthFixtures; seam?.start?.(); return seam?.listening === true }), 20_000)
      if (!listening) throw new Error('the verifier host never reported listening')
      await waitFor(async () => await shellWindowCount(running) === 2)
      const chrome = findChrome(app)
      await waitForAddressBarStable(chrome)

      await clickAddressBarRetrying(chrome, `ipfs://${site}`)
      const screen = await waitOverlay(running, 'loading-screen')
      const title = await screen.locator('.loading-screen-title').textContent()
      const address = await screen.locator('.loading-screen-address').getAttribute('title')
      check(`the screen says what is happening (${JSON.stringify({ title, address })})`, title === 'Loading from IPFS' && address === `ipfs://${site}/`)

      // The verifier host reports the load's steps: the address is verified at once, so the ruler reads Name done, Content done and Page current while the row fetches the page's bytes, and the current step names that row.
      const ruler = async (): Promise<string[]> => await screen.locator('.loading-screen-stage').evaluateAll((items) => items.map((item) => `${item.querySelector('.loading-screen-stage-name')?.textContent ?? ''} ${(item as HTMLElement).dataset['state'] ?? ''}`))
      const ruled = await waitFor(async () => (await ruler()).join() === 'Name done,Content done,Page current', 10_000)
      check(`the ruler reads Name done, Content done and Page current (${JSON.stringify(await ruler())})`, ruled)
      const by = await screen.locator('.loading-screen-by').textContent()
      const detail = await screen.locator('.loading-screen-detail').textContent()
      check(`the current step names the IPFS row and says what it does (${JSON.stringify({ by, detail })})`, /^IPFS /.test(by ?? '') && (detail ?? '') !== '')
      const stepAria = await screen.locator('.loading-screen-announce').textContent()
      check(`the live region names the stage and the step (${JSON.stringify(stepAria)})`, (stepAria ?? '').startsWith('Page: IPFS '))

      // Its time moves while the row works, its bar is drawn (and fills when the step reports a limit or a fraction), and the sentence a screen reader is told does not move.
      const reading = async (): Promise<{ elapsed: string, width: number, mode: string }> => await screen.evaluate(() => ({
        elapsed: document.querySelector('.loading-screen-elapsed')?.textContent ?? '',
        width: Number.parseFloat((document.querySelector('.loading-screen-fill') as HTMLElement | null)?.style.width ?? '0'),
        mode: document.querySelector('.loading-screen-bar')?.getAttribute('data-mode') ?? ''
      }))
      const first = await reading()
      const ticked = await waitFor(async () => (await reading()).elapsed !== first.elapsed, 5_000)
      const second = await reading()
      const barDrawn = await screen.locator('.loading-screen-bar').isVisible()
      check(`the time moved and the bar is drawn (${JSON.stringify({ first, second, barDrawn })})`, ticked && barDrawn && second.mode === first.mode && (second.mode === 'indeterminate' || (second.mode !== 'none' && second.width > first.width)))
      check('the live region said nothing new for a tick', await screen.locator('.loading-screen-announce').textContent() === stepAria)
      check('the column is the width of the screen, whatever the step says', await screen.locator('.loading-screen').evaluate((column) => column.scrollWidth <= column.clientWidth))

      const size = await screen.evaluate(() => ({ width: innerWidth, height: innerHeight }))
      const window = await running.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows()[0]?.getContentBounds())
      // The last pixel column of the window stays uncovered (src/main/overlays/README.md section An overlay exactly as wide as the window).
      check(`it fills the page area but for the window's last pixel column (${JSON.stringify({ size, window })})`, window !== undefined && size.width === window.width - 1 && size.height > 300)
      expect(await screen.locator('.loading-screen').getAttribute('aria-busy')).toBe('true')

      // Reduced motion: the hairline pulses where it slid, and the bar fills without a transition.
      await screen.emulateMedia({ reducedMotion: 'reduce' })
      const reduced = await screen.evaluate(() => ({
        slide: getComputedStyle(document.querySelector('.loading-screen-slide') as Element).animationName,
        fill: getComputedStyle(document.querySelector('.loading-screen-fill') as Element).transitionDuration
      }))
      await screen.emulateMedia({ reducedMotion: 'no-preference' })
      const plain = await screen.evaluate(() => ({
        slide: getComputedStyle(document.querySelector('.loading-screen-slide') as Element).animationName,
        fill: getComputedStyle(document.querySelector('.loading-screen-fill') as Element).transitionDuration
      }))
      check(`reduced motion pulses the hairline and fills without a transition (${JSON.stringify({ reduced, plain })})`, reduced.slide === 'loading-screen-pulse' && reduced.fill === '0s' && plain.slide === 'loading-screen-slide' && plain.fill !== '0s')

      const evidence = join(QA_ROOT, 'latest')
      mkdirSync(evidence, { recursive: true })
      await setScheme(running, [chrome, screen], 'light')
      await screen.screenshot({ path: join(evidence, 'ipfs-loading-screen-light.png') })
      await setScheme(running, [chrome, screen], 'dark')
      await screen.screenshot({ path: join(evidence, 'ipfs-loading-screen-dark.png') })
      await setScheme(running, [chrome, screen], 'light')

      // The page's own title is the signal that it loaded; only then is its screen's absence worth reading.
      const loaded = await waitForTab(chrome, { address: `ipfs://${site}/`, title: 'loading screen fixture' }, 60_000)
      check(`the page loaded (${JSON.stringify(loaded.info)})`, loaded.ok)
      const gone = await waitFor(async () => !await overlayShown(running, 'loading-screen'), 10_000)
      await delay(ABSENCE_SETTLE_MS)
      const stillGone = !await overlayShown(running, 'loading-screen')
      check('the screen is gone once the page is ready, and stays gone', gone && stillGone)
      // The cover stays warm in its hidden view for the next load; main tells its page it stopped, so it does not go on counting for nobody.
      const quiet = await screen.locator('.loading-screen-elapsed').textContent()
      await delay(2_500)
      const later = await screen.locator('.loading-screen-elapsed').textContent()
      check(`the warm cover's clock stands still once it is hidden (${JSON.stringify({ quiet, later })})`, quiet === later)
      expect(title).toBe('Loading from IPFS')
      expect(address).toBe(`ipfs://${site}/`)
      expect(gone && stillGone).toBe(true)
    } finally {
      if (app !== undefined) await closeElectronApp(app)
      await gateway.close()
    }
  })
}, TEST_TIMEOUT_MS)
