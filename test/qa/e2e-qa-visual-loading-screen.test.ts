// Visual QA of the loading screen over an ipfs:// page that is still loading, in light and in dark: the page being fetched from a source, the
// stage ruler with a source that failed first and the next one tried, with its time and its limit bar, the line of what was tried before, and
// the five marks a stage can wear. Audited, compared with a machine-local pixel baseline and written to qa-artifacts/latest/states/ for a
// reader (npm run qa:report lists them).
//
// The first state is a real load: the node row of the test seam never answers, so its fetch of the page is the step going. The next two tell
// main the steps of a load that no fixture can hold still (a source that gave up while the next is tried), through the test build's seam, and
// go the whole way from main's store to the page. The clock of the cover page is held at 3 s so the time reads the same on every run; what
// moves with the real time (the sliding hairline) is masked.
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.

import type { ElectronApplication, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { clickAddressBarRetrying, runPhase, waitForAddressBarStable } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { windowGeometry } from '../support/qa-evidence.mjs'
import { captureState, checkState, prepareWindow, type Check, type Rect, type StateSpec } from '../support/qa-visual.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { waitOverlay } from '../support/auth-support.js'
import { startFixtureGateway } from '../apps/ipfs-gateway/gateway.mjs'
import type { LoadStep, LoadSteps } from '../../src/protocols/resolution/progress.js'

const requested = (process.env['ORIVON_QA_SCHEMES'] ?? 'light,dark').split(',').map((s) => s.trim())
const SCHEMES = requested.filter((s): s is 'light' | 'dark' => s === 'light' || s === 'dark')
if (SCHEMES.length === 0 || SCHEMES.length !== requested.length) {
  throw new Error(`ORIVON_QA_SCHEMES must list "light" and/or "dark", comma-separated; got "${process.env['ORIVON_QA_SCHEMES'] ?? ''}"`)
}

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

/** The time the cover page reads for the step it shows. */
const HELD_SECONDS = 3
/** The limit the node row was given, as the screen words it. */
const LIMIT_MS = 22_600

async function state (check: Check, app: ElectronApplication, name: string, spec: StateSpec): Promise<void> {
  await prepareWindow(app)
  checkState(check, await captureState(app, name, spec))
}

/** Rectangles of the cover's elements in the window, padded a little, for the pixels that follow the real time. */
async function windowRects (app: ElectronApplication, cover: Page, selectors: string[]): Promise<Rect[]> {
  const geometry = (await windowGeometry(app))[0]
  const view = geometry?.views.find((candidate) => candidate.url.includes('overlay=loading-screen') && candidate.visible)
  if (view === undefined) throw new Error('the loading screen is not in the window')
  const inner = await cover.evaluate((list) => list.map((selector) => {
    const box = (document.querySelector(selector) as Element).getBoundingClientRect()
    return { x: box.x, y: box.y, width: box.width, height: box.height }
  }), selectors)
  return inner.map((box) => ({ x: Math.floor(view.bounds.x + box.x) - 3, y: Math.floor(view.bounds.y + box.y) - 3, width: Math.ceil(box.width) + 6, height: Math.ceil(box.height) + 6 }))
}

/** The line of what was tried before shows all of its text on at most two lines: nothing is clamped away. */
async function triedIsWhole (cover: Page): Promise<boolean> {
  return await cover.locator('.loading-screen-tried').evaluate((node) => {
    const line = Number.parseFloat(getComputedStyle(node).lineHeight) || (Number.parseFloat(getComputedStyle(node).fontSize) * 1.2)
    return node.scrollHeight <= node.clientHeight + 1 && node.clientHeight <= line * 2 + 1
  })
}

/** The contrast of the ruler's line before the third stage (grey while the second is not done) against the page, from the colours the screen is drawn with: a graphic that carries meaning asks 3:1 (WCAG 1.4.11). */
async function rulerLineContrast (cover: Page): Promise<number> {
  return await cover.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 1
    canvas.height = 1
    const context = canvas.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D
    const luminance = (css: string): number => {
      context.clearRect(0, 0, 1, 1)
      context.fillStyle = css
      context.fillRect(0, 0, 1, 1)
      const [red = 0, green = 0, blue = 0] = context.getImageData(0, 0, 1, 1).data
      const linear = (channel: number): number => { const unit = channel / 255; return unit <= 0.03928 ? unit / 12.92 : ((unit + 0.055) / 1.055) ** 2.4 }
      return 0.2126 * linear(red) + 0.7152 * linear(green) + 0.0722 * linear(blue)
    }
    const line = luminance(getComputedStyle(document.querySelectorAll('.loading-screen-stage')[2] as Element, '::before').backgroundColor)
    const page = luminance(getComputedStyle(document.body).backgroundColor)
    return (Math.max(line, page) + 0.05) / (Math.min(line, page) + 0.05)
  })
}

/** Makes the cover page's clock read `seconds` for the step it shows, and stand still. */
async function holdClock (cover: Page, seconds: number): Promise<void> {
  await cover.evaluate((wanted) => {
    const shown = Number.parseInt(document.querySelector('.loading-screen-elapsed')?.textContent ?? '0', 10)
    const held = Date.now() + (wanted - shown) * 1000
    Date.now = () => held
  }, seconds)
  expect(await waitFor(async () => await cover.locator('.loading-screen-elapsed').textContent() === `${String(seconds)} s`, 5_000)).toBe(true)
}

/** Moves the cover page's clock forward and stands it still, so a step that began a while ahead of the page's own clock reads a time. */
async function skewClock (cover: Page, ms: number): Promise<void> {
  await cover.evaluate((by) => {
    const base = Date.now() + by
    Date.now = () => base
  }, ms)
}

/** Tells main the steps of the load of `host` in `partition` over the direct route, as the verifier host does, through the test build's seam. */
async function tellSteps (app: ElectronApplication, host: string, partition: string, steps: LoadSteps): Promise<void> {
  await app.evaluate((_electron, arg) => {
    const seam = (globalThis as { __orivonDevEthFixtures?: { loadProgress?: (host: string, partition: string, route: string, steps: unknown) => void } }).__orivonDevEthFixtures
    if (seam?.loadProgress === undefined) throw new Error('the test build has no way to tell main the steps of a load')
    seam.loadProgress(arg.host, arg.partition, 'direct', arg.steps)
  }, { host, partition, steps })
}

const COLUMN = 'The whole page area is covered by one centred column on the page surface, 360px wide at most. From the top: the bold title "Loading from IPFS"; under it, smaller and dim, the address "ipfs://" followed by a long hash cut in the middle with an ellipsis; then the stage ruler, three marks joined by a line'
const SAME_FRAME = 'Nothing wraps or overlaps, no button, no scrollbar, and the browser\'s tab strip and toolbar are visible above the cover.'
const NODE = "Orivon's IPFS node"
const GATEWAYS = 'IPFS Public gateways'

/** The steps of a load whose node row gave up after `LIMIT_MS` and whose gateways row then took the content and fetches the page. */
function stepsAfterNode (startedAt: number, fetching: boolean): LoadSteps {
  const name: LoadStep = { stage: 'name', by: 'IPFS', label: 'Reading the address', state: 'done', detail: 'Found 1 record: IPFS', startedMs: 1, endedMs: 2 }
  const node: LoadStep = { stage: 'content', by: NODE, label: 'Loading the content', state: 'failed', detail: 'did not answer within 22.6 s', startedMs: 5, endedMs: 5 + LIMIT_MS, limitMs: LIMIT_MS }
  const next: LoadStep = fetching
    ? { stage: 'content', by: GATEWAYS, label: 'Loading the content', state: 'done', detail: 'verified', startedMs: 5 + LIMIT_MS, endedMs: 6 + LIMIT_MS, limitMs: LIMIT_MS }
    : { stage: 'content', by: GATEWAYS, label: 'Loading the content', state: 'running', startedMs: 5 + LIMIT_MS, limitMs: LIMIT_MS }
  const page: LoadStep = { stage: 'page', by: GATEWAYS, label: 'Fetching the page', state: 'running', startedMs: 6 + LIMIT_MS }
  return { startedAt, steps: fetching ? [name, node, next, page] : [name, node, next] }
}

for (const scheme of SCHEMES) {
  it(`the loading screen shows the ruler, the step being tried and what failed before (${scheme})`, async () => {
    const site = { 'index.html': '<!doctype html><meta charset="utf-8"><title>loading screen fixture</title><body>the page</body>' }
    const node = await startFixtureGateway({ site }, { hang: true })
    const gateway = await startFixtureGateway({ site })
    const root = gateway.roots['site']!
    const host = `${root}.ipfs.orivon`
    const { app, chrome } = await launchShell({
      scheme,
      env: { ORIVON_TEST_ETH_FIXTURES: '{}', ORIVON_TEST_IPFS_NODE: node.url, ORIVON_TEST_IPFS_GATEWAYS: gateway.url, ORIVON_TEST_DOH: `${gateway.url}/dns-query` }
    })
    try {
      await runPhase('visual states of the loading screen', async (check) => {
        await waitForAddressBarStable(chrome)
        await clickAddressBarRetrying(chrome, `ipfs://${root}`)
        const cover = await waitOverlay(app, 'loading-screen')
        const ruler = async (): Promise<string> => (await cover.locator('.loading-screen-stage').evaluateAll((items) => items.map((item) => (item as HTMLElement).dataset['state']))).join()
        const by = async (): Promise<string | null> => await cover.locator('.loading-screen-by').textContent()

        // A real load: the node row never answers, so its fetch of the page is the step going.
        const fetching = await waitFor(async () => await ruler() === 'done,done,current' && await by() === NODE, 30_000)
        check('the node row is fetching the page: Name done, Content done, Page current', fetching, JSON.stringify([await ruler(), await by()]))
        if (!fetching) throw new Error(`the screen never reached the node row: ${JSON.stringify(await cover.locator('.loading-screen').innerText())}`)
        await holdClock(cover, HELD_SECONDS)
        const hairline = await windowRects(app, cover, ['.loading-screen-bar'])
        await state(check, app, `loading-screen-page-${scheme}`, {
          expected: `${COLUMN}: a green disc with a white check and the word "Name" dim, a second green disc with a white check and the word "Content" dim, a filled indigo disc with a soft halo and the word "Page" in bold; both lines between the marks are green. Under the ruler the current step: the bold words "Orivon's IPFS node" and, after a gap, the dim time "3 s" on the same line; under it the dim line "Fetching the page"; under that a thin bar of 160px with a short indigo segment sliding on a faint track (masked: it follows the real time). No line of what was tried before. ${SAME_FRAME}`,
          action: 'Typed ipfs://<root> with the node row never answering; read the screen while the node row fetched the page, with the cover page clock held at 3 s.',
          ignore: hairline,
          audit: { pages: [cover], verticalScroll: 'forbid' }
        })

        // A load told to main as the host would: the node gave up after its limit and the gateways row is asked for the content.
        const startedAt = Date.now()
        await skewClock(cover, 60_000)
        await tellSteps(app, host, `https://${host}`, stepsAfterNode(startedAt, false))
        const trying = await waitFor(async () => await ruler() === 'done,current,pending' && await by() === GATEWAYS, 10_000)
        check('the gateways row is the step going after the node gave up: Name done, Content current, Page not yet', trying, JSON.stringify([await ruler(), await by()]))
        if (!trying) throw new Error(`the screen never showed the gateways row: ${JSON.stringify(await cover.locator('.loading-screen').innerText())}`)
        await holdClock(cover, HELD_SECONDS)
        check('its bar fills toward the limit of the row', await cover.locator('.loading-screen-bar').getAttribute('data-mode') === 'limit')
        check('the node that gave up is told as tried before', await cover.locator('.loading-screen-tried').textContent() === `1 source tried before: ${NODE} (did not answer within 22.6 s)`)
        check('the line of what was tried before is wrapped whole onto two lines, never cut', await triedIsWhole(cover), JSON.stringify(await cover.locator('.loading-screen-tried').boundingBox()))
        await cover.evaluate(async () => { await Promise.all(document.getAnimations().filter((animation) => animation instanceof CSSTransition).map(async (animation) => await animation.finished)) })
        const lineContrast = await rulerLineContrast(cover)
        check('the line between Content and Page, which is not behind a done stage, is 3:1 or more against the page', lineContrast >= 3, lineContrast.toFixed(2))
        await state(check, app, `loading-screen-content-${scheme}`, {
          expected: `${COLUMN}: a green disc with a white check and the word "Name" dim, a filled indigo disc with a soft halo and the word "Content" in bold, an empty ring with a faint "Page"; the line between Name and Content is green, the one between Content and Page is a mid grey (3:1 or more against the page in both schemes). Under the ruler the current step: the bold words "IPFS Public gateways" and, after a gap, the dim time "3 s" on the same line; under it the dim line "Loading the content"; under that a thin bar of 160px whose indigo fill covers about a seventh of the faint track from its left end; under it, dim and wrapped onto two lines, "1 source tried before: Orivon's IPFS node (did not answer within 22.6 s)", whole, with no ellipsis. ${SAME_FRAME}`,
          action: 'Told main the steps of a load whose node row gave up after its limit and whose gateways row was then asked for the content; held the cover page clock at 3 s.',
          audit: { pages: [cover], verticalScroll: 'forbid' }
        })

        // The gateways row took the content, and the page is being fetched: the source that gave up is still told.
        await tellSteps(app, host, `https://${host}`, stepsAfterNode(startedAt, true))
        const paging = await waitFor(async () => await ruler() === 'done,done,current' && await cover.locator('.loading-screen-detail').textContent() === 'Fetching the page', 10_000)
        check('the page is being fetched: Name done, Content done, Page current', paging, JSON.stringify([await ruler(), await by()]))
        if (!paging) throw new Error(`the screen never showed the fetch of the page: ${JSON.stringify(await cover.locator('.loading-screen').innerText())}`)
        check('the source that gave up is still told as tried before', await cover.locator('.loading-screen-tried').textContent() === `1 source tried before: ${NODE} (did not answer within 22.6 s)`)
        await holdClock(cover, HELD_SECONDS)
        const sliding = await windowRects(app, cover, ['.loading-screen-bar'])
        await state(check, app, `loading-screen-tried-${scheme}`, {
          expected: `${COLUMN}: a green disc with a white check and the word "Name" dim, a second green disc with a white check and the word "Content" dim, a filled indigo disc with a soft halo and the word "Page" in bold; both lines between the marks are green. Under the ruler the current step: the bold words "IPFS Public gateways" and, after a gap, the dim time "3 s" on the same line; under it the dim line "Fetching the page"; under that a thin bar of 160px with a short indigo segment sliding on a faint track (masked: it follows the real time); under it, dim and wrapped onto two lines, "1 source tried before: Orivon's IPFS node (did not answer within 22.6 s)", whole, with no ellipsis. ${SAME_FRAME}`,
          action: 'Told main the steps of the same load once the gateways row had the content and was fetching the page; held the cover page clock at 3 s.',
          ignore: sliding,
          audit: { pages: [cover], verticalScroll: 'forbid' }
        })

        // The marks a stage can wear, drawn by the page's own stylesheet: the list is cloned and each copy is given a state, since a real load cannot be held in each.
        await cover.evaluate(() => {
          const list = document.querySelector('.loading-screen-ruler') as HTMLElement
          const template = list.firstElementChild as HTMLElement
          const kinds: Array<[string, string]> = [['done', 'Done'], ['current', 'Current'], ['asking', 'Asking'], ['failed', 'Failed'], ['pending', 'Not yet']]
          list.replaceChildren(...kinds.map(([kind, name]) => {
            const item = template.cloneNode(true) as HTMLElement
            item.dataset['state'] = kind
            const word = item.querySelector('.loading-screen-stage-name') as HTMLElement
            word.textContent = name
            return item
          }))
        })
        await state(check, app, `loading-screen-marks-${scheme}`, {
          expected: `The same column with the ruler changed to five marks of one kind each, left to right: "Done" (a green disc with a white check, the word dim), "Current" (a filled indigo disc with a soft halo, the word bold), "Asking" (an orange disc with a thin gap of the surface colour inside its edge, so it reads as a ring around a dot, soft orange halo, the word bold), "Failed" (a red disc with a white cross, the word red and bold), "Not yet" (an empty ring in a faint grey, the word faint). The lines between them: green behind the Done mark, a mid grey (3:1 or more against the page in both schemes) elsewhere, never drawn over a mark. Everything else is as in the previous state.`,
          action: 'Gave the five copies of the ruler\'s first stage each one of the states, by the page\'s own data attribute.',
          ignore: sliding,
          audit: { pages: [cover], verticalScroll: 'forbid' }
        })
      })
    } finally {
      await closeElectron(app)
      await node.close()
      await gateway.close()
    }
  }, QA_TEST_TIMEOUT_MS * 3)
}
