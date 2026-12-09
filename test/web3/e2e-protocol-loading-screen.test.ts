// A page of an address a protocol integration serves, while its row is still mounting the name, is covered by the loading screen, which says what
// is happening, step by step with the time each takes and the line the row reports, and goes away once the page's document is ready. The protocol is
// the fixture of test/apps/integrations/fixture-protocol/, whose name `slow` takes its time and reports a block at a time, so the load lasts long enough to
// look at and nothing leaves the machine.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/web3/e2e-protocol-loading-screen.test.ts
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { overlayShown, setScheme, waitOverlay } from '../support/auth-support.js'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, runPhase } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { QA_ROOT } from '../support/qa-evidence.mjs'
import { ABSENCE_SETTLE_MS, delay, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { NAME_A } from '../integrations/protocol-support.js'
import { withFixtureProtocol } from '../integrations/protocol-load-support.js'

/** How long the protocol takes over `slow`: four blocks, so a block's line and its share of the bar stand for 6 s each. */
const SLOW_MS = 24_000
const BLOCKS = 4
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 2 + DEFAULT_ACTION_TIMEOUT_MS * 12 + APP_CLOSE_RACE_MS + SLOW_MS * 2 + 240_000

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

it('covers the tab with the loading screen while a protocol mounts a name, and takes it away when the page is ready', async () => {
  await runPhase('protocol-loading-screen', async (check) => {
    await withFixtureProtocol(SLOW_MS, async (running, chrome) => {
      await clickAddressBarRetrying(chrome, 'fixproto://slow/')
      const screen = await waitOverlay(running, 'loading-screen')
      const title = await screen.locator('.loading-screen-title').textContent()
      const address = await screen.locator('.loading-screen-address').getAttribute('title')
      check(`the screen says what is happening (${JSON.stringify({ title, address })})`, title === 'Loading' && address === 'fixproto://slow/')

      // The host reports the load's steps: the name is spelled and the row is mounting it, so the ruler reads which stage is current, and the current step names the row and what it says.
      const ruler = async (): Promise<string[]> => await screen.locator('.loading-screen-stage').evaluateAll((items) => items.map((item) => `${item.querySelector('.loading-screen-stage-name')?.textContent ?? ''} ${(item as HTMLElement).dataset['state'] ?? ''}`))
      const by = async (): Promise<string> => (await screen.locator('.loading-screen-by').textContent()) ?? ''
      const detail = async (): Promise<string> => (await screen.locator('.loading-screen-detail').textContent()) ?? ''
      const reported = await waitFor(async () => /^Reading block [1-4] of 4$/.test(await detail()), 20_000)
      const stages = await ruler()
      check(`the ruler reads Name done, Content current and Page pending while the row mounts the name (${JSON.stringify(stages)})`, JSON.stringify(stages) === JSON.stringify(['Name done', 'Content current', 'Page pending']))
      check(`the current step names the row that mounts the name and says what it does (${JSON.stringify({ by: await by(), detail: await detail() })})`, reported && (await by()).includes(NAME_A))
      const current = stages.find((stage) => stage.endsWith(' current'))?.replace(/ current$/, '') ?? ''
      const stepAria = await screen.locator('.loading-screen-announce').textContent()
      check(`the live region names the stage and the step (${JSON.stringify(stepAria)})`, current !== '' && (stepAria ?? '').startsWith(`${current}: `) && (stepAria ?? '').includes(NAME_A))

      // Its time moves while the row works, its bar fills as far as the row says it has got (a block of four is a quarter), and the sentence a screen reader is told does not move.
      const reading = async (): Promise<{ elapsed: string, width: number, mode: string, line: string }> => await screen.evaluate(() => ({
        elapsed: document.querySelector('.loading-screen-elapsed')?.textContent ?? '',
        width: Number.parseFloat((document.querySelector('.loading-screen-fill') as HTMLElement | null)?.style.width ?? '0'),
        mode: document.querySelector('.loading-screen-bar')?.getAttribute('data-mode') ?? '',
        line: document.querySelector('.loading-screen-detail')?.textContent ?? ''
      }))
      const first = await reading()
      const ticked = await waitFor(async () => (await reading()).elapsed !== first.elapsed, 5_000)
      const second = await reading()
      const barDrawn = await screen.locator('.loading-screen-bar').isVisible()
      check(`the time moved and the bar is drawn (${JSON.stringify({ first, second, barDrawn })})`, ticked && barDrawn && second.mode !== 'none')
      const block = Number(/^Reading block (\d) of 4$/.exec(second.line)?.[1] ?? '0')
      check(`the bar stands for the share of the row's own count (${JSON.stringify(second)})`, block >= 1 && second.mode === 'fraction' && Math.abs(second.width - (block / BLOCKS) * 100) < 1)
      // The row's next block moves the bar to the next quarter, and its line with it.
      const secondBlock = await waitFor(async () => { const now = await reading(); return now.line === 'Reading block 2 of 4' && Math.abs(now.width - 50) < 1 }, 15_000)
      check(`the bar moved to a half with the row's second block (${JSON.stringify(await reading())})`, secondBlock)
      check('the live region said nothing new for a tick or a new line of the row', await screen.locator('.loading-screen-announce').textContent() === stepAria)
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
      await screen.screenshot({ path: join(evidence, 'protocol-loading-screen-light.png') })
      await setScheme(running, [chrome, screen], 'dark')
      await screen.screenshot({ path: join(evidence, 'protocol-loading-screen-dark.png') })
      await setScheme(running, [chrome, screen], 'light')

      // The page's own title is the signal that it loaded; only then is its screen's absence worth reading.
      const loaded = await waitForTab(chrome, { address: 'fixproto://slow/', title: 'hello' }, SLOW_MS * 2)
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
      expect(title).toBe('Loading')
      expect(address).toBe('fixproto://slow/')
      expect(gone && stillGone).toBe(true)
    })
  })
}, TEST_TIMEOUT_MS)
