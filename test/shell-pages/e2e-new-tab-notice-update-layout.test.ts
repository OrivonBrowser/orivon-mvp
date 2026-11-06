// The new tab when its dashboard notice bar and its "Update Orivon" button both show (a chosen dashboard that could not load, and a release on
// offer): at the narrowest window the browser allows and at wider ones, the bar's words and its Try again and Change buttons are readable and
// can be pressed, the update button can be pressed too, neither covers the other, and the button stays at the page's top left, 16px in,
// as it is with no bar (sitting just under the bar when there is one).
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { OFFERED_RELEASE, seedFailedDashboard, showNoticeAndUpdate } from '../support/new-tab-notice-support.js'
import { waitFor } from '../support/smoke-helpers.mjs'

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

interface Box { left: number, top: number, right: number, bottom: number }

/** A window as narrow as the browser lets it be made when `wanted` is below that, and the page's width once it has followed. */
async function resizeTo (app: ElectronApplication, page: Page, wanted: number): Promise<number> {
  const width = await app.evaluate(({ BaseWindow }, asked) => {
    const [window] = BaseWindow.getAllWindows()
    window?.setContentSize(asked, 700)
    return window?.getContentSize()[0] ?? asked
  }, wanted)
  expect(await waitFor(async () => await page.evaluate(() => window.innerWidth) === width)).toBe(true)
  return width
}

const overlap = (a: Box, b: Box): boolean => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom

async function boxes (page: Page): Promise<Record<'bar' | 'words' | 'again' | 'change' | 'pill', Box>> {
  return await page.evaluate(() => {
    const box = (selector: string): Box => {
      const r = (document.querySelector(selector) as HTMLElement).getBoundingClientRect()
      return { left: r.left, top: r.top, right: r.right, bottom: r.bottom }
    }
    return { bar: box('#dashboard-notice'), words: box('#dashboard-notice-text'), again: box('#dashboard-notice-again'), change: box('#dashboard-notice-change'), pill: box('#update-pill') }
  })
}

/** Whether the element a pointer would reach at the middle of `selector` is that element itself. */
const reachedAtCentre = async (page: Page, selector: string): Promise<boolean> => await page.evaluate((each) => {
  const element = document.querySelector(each) as HTMLElement
  const r = element.getBoundingClientRect()
  const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
  return hit !== null && element.contains(hit)
}, selector)

it('the update button and the dashboard notice bar never cover each other, in a narrow window or a wide one', async () => {
  const { app, chrome } = await launchShell({ seedProfile: seedFailedDashboard, env: { ORIVON_TEST_UPDATE_RELEASE: OFFERED_RELEASE } })
  try {
    const page = await showNoticeAndUpdate(app, chrome)
    for (const wanted of [1, 640, 1280]) {
      const width = await resizeTo(app, page, wanted)
      const at = `at ${String(width)}px`
      const b = await boxes(page)
      expect(overlap(b.pill, b.words), `the button covers the bar's words ${at}`).toBe(false)
      expect(overlap(b.pill, b.again), `the button covers Try again ${at}`).toBe(false)
      expect(overlap(b.pill, b.change), `the button covers Change ${at}`).toBe(false)
      for (const [name, box] of Object.entries(b)) expect(box.left >= 0 && box.right <= width, `${name} is cut at a side ${at}`).toBe(true)
      for (const selector of ['#dashboard-notice-text', '#dashboard-notice-again', '#dashboard-notice-change', '#update-pill']) {
        expect(await reachedAtCentre(page, selector), `${selector} is not what a pointer reaches at its middle ${at}`).toBe(true)
      }
      await page.locator('#dashboard-notice-again').click({ trial: true, timeout: 5_000 })
      await page.locator('#dashboard-notice-change').click({ trial: true, timeout: 5_000 })
      await page.locator('#update-pill').click({ trial: true, timeout: 5_000 })
      // Where the button sits: at the left edge, 16px in, and 16px under the bar that is above it.
      expect(b.pill.left, `the button's left ${at}`).toBe(16)
      expect(b.pill.top, `the button's top ${at}`).toBe(b.bar.bottom + 16)
    }
    // With no bar the button is where it has always been, 16px in from the top left corner.
    await page.evaluate(() => { (document.querySelector('#dashboard-notice') as HTMLElement).hidden = true })
    const bare = await page.evaluate(() => { const r = (document.querySelector('#update-pill') as HTMLElement).getBoundingClientRect(); return { left: r.left, top: r.top } })
    expect(bare).toEqual({ left: 16, top: 16 })
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)
