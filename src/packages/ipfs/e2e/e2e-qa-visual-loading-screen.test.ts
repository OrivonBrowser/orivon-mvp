// Visual QA of the loading screen over an ipfs:// page that is still loading, in light and in dark: the page being fetched from a source, the
// stage ruler with a source that failed first and the next one tried, with its time and its limit bar, the line of what was tried before, and
// the step "Showing the page" waiting for some of the files its page asked for after its document (a long path cut, the count whole), and the five marks a stage can wear. Audited, compared with a machine-local pixel baseline and written to qa-artifacts/latest/states/ for a
// reader (npm run qa:report lists them).
//
// The first state is a real load: the node row of the test seam serves the address's root, which its reader reads before the content step is done, and holds the page's file back, so its fetch of the page is the step going. The others tell
// main the steps of a load that no fixture can hold still (a source that gave up while the next is tried), through the test build's seam, and
// go the whole way from main's store to the page. The clock of the cover page is held at 3 s so the time reads the same on every run; what
// moves with the real time (the sliding hairline) is masked.
//
// The cover follows a real load only while it goes, and a load of an address an integration serves ends at the deadline of the integration's call (30 s) with the page's file held back: the cover
// is taken away then, and a message told to main after that reaches no screen. Capturing a state takes ten seconds or more, so each state is drawn over a real load of its own: the load of a group
// starts in a fresh tab (a tab that closes aborts its load, and a tab that failed would show its error page's title and address above the cover), and a group has one capture.
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.

import type { ElectronApplication, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { clickAddressBarRetrying, runPhase, waitForAddressBarStable } from '../../../../test/support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron } from '../../../../test/support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { windowGeometry } from '../../../../test/support/qa-evidence.mjs'
import { captureState, checkState, prepareWindow, type Check, type Rect, type StateSpec } from '../../../../test/support/qa-visual.js'
import { waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { overlayShown, runCommand, waitOverlay } from '../../../../test/support/auth-support.js'
import { ipfsGatewayEnv, startNamedGateway } from '../../../../test/support/ipfs-gateway-names.js'
import type { LoadStep, LoadSteps, PageFiles } from '../../../protocols/resolution/progress.js'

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

/** Opens a new tab and closes the one before it: the window then holds one tab as it did at its start, and the load the old tab began, if it still goes, is aborted. */
async function freshTab (app: ElectronApplication, chrome: Page): Promise<void> {
  const tabs = chrome.getByRole('tab')
  await runCommand(chrome, 'tab.new')
  expect(await waitFor(async () => await tabs.count() === 2, 10_000)).toBe(true)
  await runCommand(chrome, 'tab.previous')
  expect(await waitFor(async () => await tabs.first().getAttribute('aria-selected') === 'true', 10_000)).toBe(true)
  await runCommand(chrome, 'tab.close')
  expect(await waitFor(async () => await tabs.count() === 1 && await tabs.first().getAttribute('aria-selected') === 'true', 10_000)).toBe(true)
  expect(await waitFor(async () => !(await overlayShown(app, 'loading-screen')), 10_000)).toBe(true)
  await waitForAddressBarStable(chrome)
}

/** The marks a stage can wear, drawn by the page's own stylesheet: the list is cloned and each copy is given a state, since a real load cannot be held in each. */
async function drawMarks (cover: Page): Promise<void> {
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
}

/** The cover page keeps the clock it was given before its first override, so a cover shown again for another load starts from the real time. */
async function releaseClock (cover: Page): Promise<void> {
  await cover.evaluate(() => {
    const kept = (globalThis as { __realNow?: () => number }).__realNow
    if (kept !== undefined) Date.now = kept
  })
}

/** Makes the cover page's clock read `seconds` for the step it shows, and stand still. */
async function holdClock (cover: Page, seconds: number): Promise<void> {
  await cover.evaluate((wanted) => {
    const clock = globalThis as { __realNow?: () => number }
    clock.__realNow ??= Date.now
    const shown = Number.parseInt(document.querySelector('.loading-screen-elapsed')?.textContent ?? '0', 10)
    const held = Date.now() + (wanted - shown) * 1000
    Date.now = () => held
  }, seconds)
  expect(await waitFor(async () => await cover.locator('.loading-screen-elapsed').textContent() === `${String(seconds)} s`, 5_000)).toBe(true)
}

/** Moves the cover page's clock forward and stands it still, so a step that began a while ahead of the page's own clock reads a time. */
async function skewClock (cover: Page, ms: number): Promise<void> {
  await cover.evaluate((by) => {
    const clock = globalThis as { __realNow?: () => number }
    clock.__realNow ??= Date.now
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

/** A path cut to the 80 characters the host keeps of one, which is more than the line has room for beside the count it follows. */
const LONG_PATH = `${'/assets/chunks/vendor-markdown-renderer-syntax-highlighting-languages-bundle-5f3a9c.js'.slice(0, 79)}\u2026`

/** The load of `stepsAfterNode(.., true)` once the document was sent and the load ended well, with the counts of the files its page asked for after it. */
function endedWithFiles (startedAt: number, files: PageFiles | undefined): LoadSteps {
  const listed = stepsAfterNode(startedAt, true)
  const steps = listed.steps.map((step) => step.state === 'running' ? { ...step, state: 'done' as const, endedMs: step.startedMs + 400 } : step)
  return { ...listed, steps, ended: 'loaded', ...(files !== undefined && { files }) }
}

for (const scheme of SCHEMES) {
  it(`the loading screen shows the ruler, the step being tried and what failed before (${scheme})`, async () => {
    const site = { 'index.html': '<!doctype html><meta charset="utf-8"><title>loading screen fixture</title><body>the page</body>' }
    const node = await startNamedGateway({ site })
    const releasePage = node.hold('site', 'index.html')
    const gateway = await startNamedGateway({ site })
    const root = gateway.roots['site']!
    const host = `${root}.ipfs.orivon`
    const { app, chrome } = await launchShell({
      scheme,
      env: { ORIVON_TEST_ETH_FIXTURES: '{}', ORIVON_TEST_IPFS_NODE: node.url, ...ipfsGatewayEnv(gateway), ORIVON_TEST_DOH: `${gateway.url}/dns-query` }
    })
    try {
      await runPhase('visual states of the loading screen', async (check) => {
        await waitForAddressBarStable(chrome)
        const address = `ipfs://${root}`
        /** When the click that started the real load of the group was made. */
        let began = Date.now()
        /** Types the address, which starts a real load, and gives the cover that follows it, its clock the real one. */
        const openLoad = async (): Promise<Page> => {
          began = Date.now()
          await clickAddressBarRetrying(chrome, address)
          const shown = await waitOverlay(app, 'loading-screen')
          await releaseClock(shown)
          return shown
        }
        let cover = await openLoad()
        /** The start of the load whose steps the group tells main. */
        let startedAt = 0
        const ruler = async (): Promise<string> => (await cover.locator('.loading-screen-stage').evaluateAll((items) => items.map((item) => (item as HTMLElement).dataset['state']))).join()
        const by = async (): Promise<string | null> => await cover.locator('.loading-screen-by').textContent()
        const elapsedSeconds = async (): Promise<number> => Number.parseInt((await cover.locator('.loading-screen-elapsed').textContent()) ?? '', 10)
        /**
         * Ends the group `previous`, which had one real load still going (so its state was drawn over a load that was going), and starts the group `next` in a fresh tab with a real load of its own:
         * the node row is fetching the page, the time it has taken is only the seconds since the click, and the steps the group tells main begin now, the cover page clock ahead of them.
         */
        const nextGroup = async (previous: string, next: string): Promise<void> => {
          check(`${previous}: the real load it started still covered the tab at its last state`, await overlayShown(app, 'loading-screen'), `${String(Date.now() - began)} ms after its click`)
          await freshTab(app, chrome)
          cover = await openLoad()
          const own = await waitFor(async () => (await ruler()).endsWith('current') && await by() === NODE && await elapsedSeconds() <= 10, 10_000)
          check(`${next}: its real load is its own, the node row is fetching the page`, own, JSON.stringify([await ruler(), await by(), await elapsedSeconds()]))
          if (!own) throw new Error(`the screen never reached the node row of the load of ${next}: ${JSON.stringify(await cover.locator('.loading-screen').innerText())}`)
          startedAt = Date.now()
          await skewClock(cover, 60_000)
        }
        /** Tells main the load of the group ended well with every file its page asked for, and waits for the screen to say so, its clock held. */
        const showFetched = async (group: string): Promise<void> => {
          await tellSteps(app, host, `https://${host}`, endedWithFiles(startedAt, { asked: 7, served: 7, failed: 0, bytes: 120_000, lastEndedMs: 33_000 }))
          const complete = await waitFor(async () => await cover.locator('.loading-screen-detail').textContent() === 'All 7 files fetched (117 KB); the page is starting up' && await by() === 'Orivon', 10_000)
          check(`${group}: the screen says every file has come, by Orivon`, complete, JSON.stringify([await cover.locator('.loading-screen-detail').textContent(), await by()]))
          if (!complete) throw new Error(`the screen never said every file has come: ${JSON.stringify(await cover.locator('.loading-screen').innerText())}`)
          check(`${group}: the source that gave up is still told as tried before`, await cover.locator('.loading-screen-tried').textContent() === `1 source tried before: ${NODE} (did not answer within 22.6 s)`)
          await holdClock(cover, HELD_SECONDS)
        }

        // A real load: the node row serves the root and holds the page's file back, so its fetch of the page is the step going.
        const fetching = await waitFor(async () => await ruler() === 'done,done,current' && await by() === NODE, 30_000)
        check('the node row is fetching the page: Name done, Content done, Page current', fetching, JSON.stringify([await ruler(), await by()]))
        if (!fetching) throw new Error(`the screen never reached the node row: ${JSON.stringify(await cover.locator('.loading-screen').innerText())}`)
        await holdClock(cover, HELD_SECONDS)
        const hairline = await windowRects(app, cover, ['.loading-screen-bar'])
        await state(check, app, `loading-screen-page-${scheme}`, {
          expected: `${COLUMN}: a green disc with a white check and the word "Name" dim, a second green disc with a white check and the word "Content" dim, a filled indigo disc with a soft halo and the word "Page" in bold; both lines between the marks are green. Under the ruler the current step: the bold words "Orivon's IPFS node" and, after a gap, the dim time "3 s" on the same line; under it the dim line "Fetching the page"; under that a thin bar of 160px with a short indigo segment sliding on a faint track (masked: it follows the real time). No line of what was tried before. ${SAME_FRAME}`,
          action: 'Typed ipfs://<root> with the node row holding the page\'s file back; read the screen while the node row fetched the page, with the cover page clock held at 3 s.',
          ignore: hairline,
          audit: { pages: [cover], verticalScroll: 'forbid' }
        })

        // A load told to main as the host would: the node gave up after its limit and the gateways row is asked for the content.
        await nextGroup('the page', 'the content')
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

        await nextGroup('the content', 'the source that gave up')
        // The content step is told first, as it is when the gateways row takes the content: the line of detail is then redrawn with new words, and a line told the same words again is drawn a pixel higher.
        await tellSteps(app, host, `https://${host}`, stepsAfterNode(startedAt, false))
        const asking = await waitFor(async () => await ruler() === 'done,current,pending' && await by() === GATEWAYS, 10_000)
        check('the gateways row is asked for the content before it takes it: Name done, Content current, Page not yet', asking, JSON.stringify([await ruler(), await by()]))
        if (!asking) throw new Error(`the screen never showed the gateways row asked for the content: ${JSON.stringify(await cover.locator('.loading-screen').innerText())}`)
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

        await nextGroup('the source that gave up', 'the files')
        // The document was sent and the load ended well: the screen goes on with "Showing the page", and the files the page then asks for reach it after the end.
        await tellSteps(app, host, `https://${host}`, endedWithFiles(startedAt, undefined))
        const showing = await waitFor(async () => await cover.locator('.loading-screen-detail').textContent() === 'Showing the page', 10_000)
        check('the screen goes on with the step "Showing the page" once the load ended, with no more than its name while no file is asked, by Orivon', showing && await by() === 'Orivon', JSON.stringify([await ruler(), await by()]))
        if (!showing) throw new Error(`the screen never showed the page being shown: ${JSON.stringify(await cover.locator('.loading-screen').innerText())}`)
        check('the long path fits the 80 characters the host keeps', LONG_PATH.length === 80, String(LONG_PATH.length))
        await tellSteps(app, host, `https://${host}`, endedWithFiles(startedAt, { asked: 7, served: 5, failed: 0, bytes: 120_000, waiting: LONG_PATH, lastEndedMs: 31_000 }))
        const waiting = await waitFor(async () => (await cover.locator('.loading-screen-detail').textContent())?.startsWith('Waiting for 2 of 7 files: /assets/chunks/') ?? false, 10_000)
        check('the step says how many files it waits for, and the path comes last', waiting, JSON.stringify(await cover.locator('.loading-screen-detail').textContent()))
        if (!waiting) throw new Error(`the screen never said which files it waits for: ${JSON.stringify(await cover.locator('.loading-screen').innerText())}`)
        const detail = (await cover.locator('.loading-screen-detail').textContent()) ?? ''
        check('a line over the limit is cut at its end with an ellipsis, so the count stays whole', detail.length === 100 && detail.endsWith('\u2026'), JSON.stringify(detail))
        check('the row that serves the files is the one named', await by() === GATEWAYS)
        await holdClock(cover, HELD_SECONDS)
        const waitingBar = await windowRects(app, cover, ['.loading-screen-bar'])
        await state(check, app, `loading-screen-files-${scheme}`, {
          expected: `${COLUMN}: a green disc with a white check and the word "Name" dim, a second green disc with a white check and the word "Content" dim, a filled indigo disc with a soft halo and the word "Page" in bold (the step shown is still of the page stage); both lines between the marks are green. Under the ruler the current step: the bold words "IPFS Public gateways" and, after a gap, the dim time "3 s" on the same line; under it the dim detail on one line, "Waiting for 2 of 7 files: /assets/chunks/vendor-markd" and an ellipsis: the line is cut at the column's width, so the count at its start is whole and the path is what is cut (the whole line is its tooltip); under that a thin bar of 160px with a short indigo segment sliding on a faint track (masked: it follows the real time); under it, dim and wrapped onto two lines, "1 source tried before: Orivon's IPFS node (did not answer within 22.6 s)". ${SAME_FRAME}`,
          action: 'Told main the steps of the load once it ended well, then the counts of the files the page asked for after it (7 asked, 5 served, one with an 80 character path still being sent); held the cover page clock at 3 s.',
          ignore: waitingBar,
          audit: { pages: [cover], verticalScroll: 'forbid' }
        })
        await tellSteps(app, host, `https://${host}`, endedWithFiles(startedAt, { asked: 7, served: 7, failed: 0, bytes: 120_000, lastEndedMs: 33_000 }))
        const fetched = await waitFor(async () => await cover.locator('.loading-screen-detail').textContent() === 'All 7 files fetched (117 KB); the page is starting up', 10_000)
        check('when every file has come it says so, with the bytes, and that the page is starting up', fetched, JSON.stringify(await cover.locator('.loading-screen-detail').textContent()))
        check('and the row that serves them is no longer named, Orivon is', await by() === 'Orivon', JSON.stringify(await by()))
        await tellSteps(app, host, `https://${host}`, endedWithFiles(startedAt, { asked: 6, served: 5, failed: 1, bytes: 90_000, lastEndedMs: 30_000 }))
        await new Promise((resolve) => setTimeout(resolve, 300))
        check('a message in which a count went down changes nothing: the screen never goes back', await cover.locator('.loading-screen-detail').textContent() === 'All 7 files fetched (117 KB); the page is starting up')

        await nextGroup('the files', 'the marks')
        await showFetched('the marks')
        const fetchedBar = await windowRects(app, cover, ['.loading-screen-bar'])
        await drawMarks(cover)
        await state(check, app, `loading-screen-marks-${scheme}`, {
          expected: `The same column with the ruler changed to five marks of one kind each, left to right: "Done" (a green disc with a white check, the word dim), "Current" (a filled indigo disc with a soft halo, the word bold), "Asking" (an orange disc with a thin gap of the surface colour inside its edge, so it reads as a ring around a dot, soft orange halo, the word bold), "Failed" (a red disc with a white cross, the word red and bold), "Not yet" (an empty ring in a faint grey, the word faint). The lines between them: green behind the Done mark, a mid grey (3:1 or more against the page in both schemes) elsewhere, never drawn over a mark. Everything else is as in the previous state, but for what the step says: by "Orivon", with the dim time "3 s", and the detail "All 7 files fetched (117 KB); the page is starting up".`,
          action: 'Gave the five copies of the ruler\'s first stage each one of the states, by the page\'s own data attribute.',
          ignore: fetchedBar,
          audit: { pages: [cover], verticalScroll: 'forbid' }
        })

        await nextGroup('the marks', 'the long byline')
        await showFetched('the long byline')
        const longBar = await windowRects(app, cover, ['.loading-screen-bar'])
        await drawMarks(cover)
        // The line under the address names an integration a site offered with that site, whose name can be as long as a host can: written by hand, since a real load of a protocol shows it only before its first report.
        await cover.evaluate((label) => {
          const byline = document.querySelector('.loading-screen-byline') as HTMLElement
          byline.hidden = false
          byline.textContent = `by ${label}`
        }, `Protocol of a long name from ${'a'.repeat(63)}.${'b'.repeat(63)}.eth`)
        const wrapped = await cover.evaluate(() => {
          const byline = document.querySelector('.loading-screen-byline') as HTMLElement
          const column = document.querySelector('.loading-screen') as HTMLElement
          return { wide: Math.round(byline.getBoundingClientRect().width), limit: parseFloat(getComputedStyle(column).maxWidth) }
        })
        check('a byline longer than the column wraps inside it, whatever its longest word', wrapped.wide <= wrapped.limit, JSON.stringify(wrapped))
        await state(check, app, `loading-screen-long-by-${scheme}`, {
          expected: `The same column, with the line under the address now reading "by Protocol of a long name from" and a host of two long runs of letters joined by a dot and ".eth": dim, 12px, wrapped onto as many lines as the column's width needs, the long runs broken where the column ends and none cut or running past the column's edge.`,
          action: 'Wrote the byline by hand, the way a long site name reads in it.',
          ignore: longBar,
          audit: { pages: [cover], verticalScroll: 'forbid' }
        })
        check('the long byline: the real load it started still covered the tab at its last state', await overlayShown(app, 'loading-screen'), `${String(Date.now() - began)} ms after its click`)
      })
    } finally {
      releasePage()
      await closeElectron(app)
      await node.close()
      await gateway.close()
    }
  }, QA_TEST_TIMEOUT_MS * 3)
}
