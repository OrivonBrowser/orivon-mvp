// What an end-to-end spec uses to drive the confirmation sheet and the wash behind it (src/main/shell/confirm-sheet/).
// The wash is proven with the display's own pointer and keyboard: a debugger's input is injected into the page and so
// never meets the view stack the wash lies in.
import { execFileSync } from 'node:child_process'
import type { ElectronApplication, Page } from 'playwright'
import { expect } from 'vitest'
import type { ConfirmAnswer, ConfirmSpec } from '../../src/main/shell/confirm-sheet/confirm-spec.js'
import type { AnchorCaller, AnchoredAnswer } from '../../src/main/shell/confirm-sheet/confirm-anchor.js'
import { pressPointer } from './native-pointer.js'
import { delay, popoverShown, waitFor } from './smoke-helpers.mjs'

type App = ElectronApplication

/** The longest the sheet's own gap between the two presses of a pair can be (confirm-gate.ts MIN_SECOND_PRESS_MS) with room for the clock. */
const BETWEEN_PRESSES_MS = 700

/** How long a sheet may take to show that it took a first press, from the click having returned. */
const FIRST_PRESS_WAIT_MS = 5_000

/** The wheel buttons of the display: 4 turns it up, 5 down. */
export const WHEEL_DOWN = 5
export const MIDDLE_BUTTON = 2

/** The centre of the tab in front, in screen pixels: the window's content plus the view's place in it. */
export async function tabCentre (app: App): Promise<{ x: number, y: number }> {
  const at = await app.evaluate(({ BaseWindow }) => {
    const win = BaseWindow.getAllWindows()[0]
    if (win === undefined) return null
    const content = win.getContentBounds()
    const tabs = win.contentView.children.filter((child) => {
      const url = (child as unknown as { webContents?: { getURL: () => string } }).webContents?.getURL() ?? ''
      return url.startsWith('http') && child.getVisible()
    })
    const bounds = tabs.at(-1)?.getBounds()
    return bounds === undefined ? null : { x: content.x + bounds.x + bounds.width / 2, y: content.y + bounds.y + bounds.height / 2 }
  })
  if (at === null) throw new Error('no web tab is showing')
  return at
}

/** A key press by the display, with the pointer at (x, y): the display sends the key to the window under it. `keysym` is an X name such as `a`, `Return` or `Tab`. */
export function pressDisplayKey (x: number, y: number, keysym: string): void {
  const script = [
    'import ctypes, sys, time',
    "x11 = ctypes.CDLL('libX11.so.6'); xtst = ctypes.CDLL('libXtst.so.6')",
    'x11.XOpenDisplay.restype = ctypes.c_void_p',
    'x11.XStringToKeysym.restype = ctypes.c_ulong',
    'x11.XKeysymToKeycode.restype = ctypes.c_ubyte',
    'x11.XKeysymToKeycode.argtypes = [ctypes.c_void_p, ctypes.c_ulong]',
    'display = ctypes.c_void_p(x11.XOpenDisplay(None))',
    'x, y = int(sys.argv[1]), int(sys.argv[2])',
    'code = x11.XKeysymToKeycode(display, x11.XStringToKeysym(sys.argv[3].encode()))',
    'xtst.XTestFakeMotionEvent(display, -1, x, y, 0); x11.XFlush(display); time.sleep(0.15)',
    'xtst.XTestFakeKeyEvent(display, code, 1, 0); x11.XFlush(display); time.sleep(0.08)',
    'xtst.XTestFakeKeyEvent(display, code, 0, 0); x11.XFlush(display); time.sleep(0.1)',
    'x11.XCloseDisplay(display)'
  ].join('\n')
  execFileSync('python3', ['-c', script, String(Math.round(x)), String(Math.round(y)), keysym], { timeout: 15_000 })
}

/** Everything the display can say to a page without opening a menu: a left and a middle press, a wheel turn and a key. */
export function useDisplayInputOn (at: { x: number, y: number }): void {
  pressPointer(at.x, at.y, 1)
  pressPointer(at.x, at.y, MIDDLE_BUTTON)
  pressPointer(at.x, at.y, WHEEL_DOWN)
  pressDisplayKey(at.x, at.y, 'a')
}

/** Puts the wash alone over the tab in front, or takes it away (the e2e build's test hook). */
export async function setCover (app: App, on: boolean): Promise<void> {
  await app.evaluate((_electron, wanted) => {
    (globalThis as unknown as { __orivonDevAskConfirmation?: { cover: (on: boolean) => void } }).__orivonDevAskConfirmation?.cover(wanted)
  }, on)
}

/** How many listeners the tab in front has for the two events the wash drops. */
export async function inputListeners (app: App, urlPart: string): Promise<{ keys: number, mouse: number }> {
  return await app.evaluate(({ webContents }, part) => {
    const target = webContents.getAllWebContents().find((wc) => wc.getURL().includes(part))
    return { keys: target?.listenerCount('before-input-event') ?? -1, mouse: target?.listenerCount('before-mouse-event') ?? -1 }
  }, urlPart)
}

/** What `app.evaluate` code sees of the test hook (src/main/shell/confirm-sheet/dev-confirm-hook.ts); each evaluate body repeats the cast because only its own text travels to the main process. */
type Hook = {
  loading: (on: boolean) => void
  ask: (spec: ConfirmSpec, tabId?: string) => number
  askAnchored: (spec: ConfirmSpec, caller: AnchorCaller) => void
  fail: (n: number, reason: string) => void
  finish: (n: number) => void
  holdGuard: (held: boolean) => boolean
  advanceGuard: (ms: number) => void
  results: ConfirmAnswer[]
  anchoredResults: AnchoredAnswer[]
}

/** Another cover (the loading screen's) asked of the tab in front, or withdrawn. */
export async function setLoadingCover (app: App, on: boolean): Promise<void> {
  await app.evaluate((_electron, wanted) => {
    (globalThis as unknown as { __orivonDevAskConfirmation: Hook }).__orivonDevAskConfirmation.loading(wanted)
  }, on)
}

/** Puts `spec` to the tab in front (or the tab with this id); returns the confirmation's number. */
export async function askConfirm (app: App, spec: ConfirmSpec, tabId?: string): Promise<number> {
  return await app.evaluate((_electron, args) => {
    return (globalThis as unknown as { __orivonDevAskConfirmation: Hook }).__orivonDevAskConfirmation.ask(args.spec, args.tabId)
  }, { spec, tabId })
}

/** Puts `spec` as a confirmation with no tab. */
export async function askAnchored (app: App, spec: ConfirmSpec, caller: AnchorCaller): Promise<void> {
  await app.evaluate((_electron, args) => {
    (globalThis as unknown as { __orivonDevAskConfirmation: Hook }).__orivonDevAskConfirmation.askAnchored(args.spec, args.caller)
  }, { spec, caller })
}

export async function failConfirm (app: App, n: number, reason: string): Promise<void> {
  await app.evaluate((_electron, args) => { (globalThis as unknown as { __orivonDevAskConfirmation: Hook }).__orivonDevAskConfirmation.fail(args.n, args.reason) }, { n, reason })
}

export async function finishConfirm (app: App, n: number): Promise<void> {
  await app.evaluate((_electron, number) => { (globalThis as unknown as { __orivonDevAskConfirmation: Hook }).__orivonDevAskConfirmation.finish(number) }, n)
}

/**
 * Holds the clock of the sheets' guard still, or lets it run. While it is held a press is inside the guard however slowly the machine
 * gets to it: the half second of a press "soon after the sheet drew" is gone before the click on a loaded machine. Hold before asking,
 * so the guard counts from the hold, and move the clock with `advanceGuard`.
 */
export async function holdGuard (app: App, held: boolean): Promise<boolean> {
  return await app.evaluate((_electron, on) => (globalThis as unknown as { __orivonDevAskConfirmation: Hook }).__orivonDevAskConfirmation.holdGuard(on), held)
}

/** Moves a held guard clock on by `ms`: past the guard, past the time a first press is remembered for, or to the gap between two presses. */
export async function advanceGuard (app: App, ms: number): Promise<void> {
  await app.evaluate((_electron, by) => { (globalThis as unknown as { __orivonDevAskConfirmation: Hook }).__orivonDevAskConfirmation.advanceGuard(by) }, ms)
}

/** The answers given so far, in the order they came. */
export async function confirmResults (app: App): Promise<ConfirmAnswer[]> {
  return await app.evaluate(() => [...(globalThis as unknown as { __orivonDevAskConfirmation: Hook }).__orivonDevAskConfirmation.results])
}

export async function anchoredResults (app: App): Promise<AnchoredAnswer[]> {
  return await app.evaluate(() => [...(globalThis as unknown as { __orivonDevAskConfirmation: Hook }).__orivonDevAskConfirmation.anchoredResults])
}

/** The app each sheet page was found in, so that a pair of presses on it can hold that app's guard clock (`pressConfirm`). */
const appOfSheet = new WeakMap<Page, App>()

const sheetPages = (app: App): Page[] => app.windows().filter((page) => page.url().includes('overlay=confirm-sheet') && !page.isClosed())

/** Whether the sheet is on screen (the sheet's page lives on warm, so its existing says nothing). */
export async function confirmShown (app: App): Promise<boolean> {
  return await popoverShown(app, 'overlay=confirm-sheet')
}

/** The sheet that is on screen and has drawn; with `ready`, also past its guard (the page's buttons stop looking asleep). */
export async function waitConfirm (app: App, ready = true, timeoutMs = 20_000): Promise<Page> {
  let found: Page | undefined
  const ok = await waitFor(async () => {
    if (!(await confirmShown(app))) return false
    const candidate = sheetPages(app).at(-1)
    if (candidate === undefined) return false
    try {
      await candidate.waitForSelector(ready ? '.cs[data-phase]:not(.arming)' : '.cs[data-phase]', { timeout: 2_000 })
      found = candidate
      appOfSheet.set(candidate, app)
      return true
    } catch {
      return false
    }
  }, timeoutMs)
  expect(ok).toBe(true)
  return found as Page
}

export async function confirmGone (app: App): Promise<boolean> {
  return !(await confirmShown(app))
}

export interface ConfirmText {
  readonly asker: string
  readonly asks: string
  /** The line under the asker that names the site the asker works for (`for <site>`), or an empty string when it works for none. */
  readonly onBehalfOf: string
  readonly operation: string
  readonly headline: string
  /** The line that names who read the request, or an empty string when none did. */
  readonly readBy: string
  readonly risk: string
  readonly note: string
  readonly confirm: string
  readonly phase: string
  readonly shellRows: string[]
  readonly payloadRows: string[]
  readonly chips: string[]
  /** The caption of the box that holds the words of an installed Crypto's chips, and those chips as the quoted lines drawn in it; empty when the sheet draws none. */
  readonly saidBy: string
  readonly saidChips: string[]
  readonly bodyTitle: string
  /** The framed block a provider's words go in, or `null` when the sheet draws none. */
  readonly explain: ConfirmExplainText | null
  /** The rows of the Details list, as "label: value": only a sheet with no Account's panel draws the list, so it is empty on the sheet of an Account that draws one. */
  readonly details: string[]
}

/** The framed block of an explained call, by part; `params` are the block's own list, not the folded copies in the request's box. */
export interface ConfirmExplainText {
  readonly caption: string
  readonly signature: string
  readonly does: string
  readonly values: string[]
  readonly params: string[]
  readonly tags: string[]
  readonly more: string
  /** A provider's note on the call, `<label> <note>`: drawn in the block where the sheet has no Details to hold it, which is the sheet of an Account that draws a panel. */
  readonly note: string
  /** The sentence of each call the call makes, in the order drawn, and the line that counts the calls not listed. */
  readonly items: string[]
  readonly itemsMore: string
  readonly shown: boolean
  readonly folded: string[]
}

/**
 * The line of a sheet that names the installed Crypto that read the request, as `readBy` holds it: "Read by <name>, <level>", with "(as it names itself)" after the name when it claims one
 * the browser or another provider holds. It is matched whole from its start, so a name that only begins with `name`, or a line that only mentions it, does not pass.
 */
export const readByLine = (name: string): RegExp => new RegExp(`^Read by ${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?: \\(as it names itself\\))?, `)

/** The words on the sheet, by part. */
export async function readConfirm (page: Page): Promise<ConfirmText> {
  return await page.evaluate(() => {
    const text = (selector: string): string => (document.querySelector(selector)?.textContent ?? '').replace(/\s+/g, ' ').trim()
    const rows = (selector: string): string[] => Array.from(document.querySelectorAll(`${selector} dt:not(.cs-fold)`)).map((dt) => `${dt.textContent ?? ''}: ${dt.nextElementSibling?.textContent ?? ''}`)
    const block = document.querySelector('.cs-explain')
    const within = (selector: string): string => (block?.querySelector(selector)?.textContent ?? '').replace(/\s+/g, ' ').trim()
    const visible = (element: Element | null): boolean => element !== null && getComputedStyle(element).display !== 'none'
    return {
      asker: text('.cs-asker'),
      asks: text('.cs-asks'),
      onBehalfOf: text('.cs-onbehalf'),
      operation: text('.cs-op'),
      headline: text('.cs-headline'),
      readBy: text('.cs-readby'),
      risk: text('.cs-risk'),
      note: text('.cs-note'),
      confirm: text('.cs-confirm'),
      phase: document.querySelector<HTMLElement>('.cs')?.dataset['phase'] ?? '',
      shellRows: rows('.cs-rows:not(.cs-payload-rows)'),
      payloadRows: rows('.cs-payload-rows'),
      chips: Array.from(document.querySelectorAll('.cs-chip')).map((chip) => (chip.textContent ?? '').trim()),
      saidBy: (document.querySelector('.cs-payload:has(.cs-said-chips) .cs-payload-caption')?.textContent ?? '').trim(),
      saidChips: Array.from(document.querySelectorAll('.cs-payload .cs-said-chips li.cs-quoted')).map((line) => (line.textContent ?? '').trim()),
      bodyTitle: text('.cs-body-title'),
      explain: block === null ? null : {
        caption: within('.cs-explain-caption'),
        signature: within('.cs-explain-fn'),
        does: within('.cs-explain-does'),
        values: Array.from(block.querySelectorAll('.cs-explain-value'), (value) => value.textContent ?? ''),
        params: Array.from(block.querySelectorAll('.cs-explain-params dt'), (dt) => `${dt.textContent ?? ''}: ${dt.nextElementSibling?.textContent ?? ''}`),
        tags: Array.from(block.querySelectorAll('.cs-tag'), (tag) => tag.textContent ?? ''),
        more: within('.cs-explain-more'),
        note: within('.cs-explain-note'),
        items: Array.from(block.querySelectorAll('.cs-explain-item'), (item) => (item.textContent ?? '').replace(/\s+/g, ' ').trim()),
        itemsMore: within('.cs-explain-items-more'),
        shown: visible(block.querySelector('.cs-explain-params')),
        folded: Array.from(document.querySelectorAll('.cs-payload-rows dt.cs-fold')).filter(visible).map((dt) => `${dt.textContent ?? ''}: ${dt.nextElementSibling?.textContent ?? ''}`)
      },
      details: Array.from(document.querySelectorAll('.cs-details dt'), (dt) => `${dt.textContent ?? ''}: ${dt.nextElementSibling?.textContent ?? ''}`)
    }
  })
}

const gone = (error: unknown): boolean => /closed|destroyed|detached/.test(String(error))

/**
 * Presses Reject on a sheet past its guard, and presses again, as a person does, when the sheet's guard dropped the click (`pressLanded`): the
 * sheet of an Account that draws its own panel restarts its guard when the panel is placed, a moment after the spec saw it ready, and the page
 * drops a click made while it dims. The sheet may be gone by the time the click settles.
 */
export async function pressReject (page: Page): Promise<void> {
  try {
    await pressLanded(page, async () => { await page.locator('.cs-reject').click({ timeout: 10_000 }) }, { judge: guardDropped })
  } catch (error) {
    if (!gone(error)) throw error
  }
}

/** Whether the sheet is in the phase that waits for the Account and offers Cancel, with its guard over. */
export async function cancelOffered (sheet: Page): Promise<boolean> {
  return await sheet.evaluate(() => document.querySelector('.cs-waiting .cs-cancel') !== null && document.querySelector('.arming') === null).catch(() => false)
}

/** Presses Cancel while the Account works. The sheet may be gone by the time the click settles. */
export async function pressCancel (sheet: Page): Promise<void> {
  try {
    await sheet.locator('.cs-cancel').click({ timeout: 5_000 })
  } catch (error) {
    if (!gone(error)) throw error
  }
}

/** One press of Confirm, however many the sheet wants: true once a second press is owed. */
export async function pressConfirmOnce (page: Page): Promise<void> {
  await page.locator('.cs-confirm').click({ timeout: 10_000 })
}

/** The most times a press that a guarding sheet dropped is made again, and how long the sheet may take to be ready for each. */
const MAX_REPRESSES = 5
const READY_AGAIN_MS = 10_000
/** How long a press may take to show a result on the page: a sheet that shows none is taken to have taken the press, as it was before presses were checked. */
const PRESS_RESULT_MS = 3_000

/** What a press of a button came to on the page: the sheet took it, or its guard dropped it. */
type PressResult = 'taken' | 'dropped'

/**
 * Starts recording, on the page, whether the next click lands while the sheet's guard runs. The sheet's page drops such a click without a word,
 * and the guard starts over whenever the sheet is laid out again (an Account's panel placed in it, a move of the window), at a moment no spec can
 * foresee: a click that comes after the spec saw the sheet ready can still land in a guard that began after. A person who sees the sheet dim presses again.
 *
 * It also remembers what the sheet has drawn. The page draws a sheet afresh only for another sheet (the next of a chain shows in the same page, in a
 * guard of its own), while a guard main restarts dims what is drawn. `again` is set for a press made again: false is answered, and nothing is watched,
 * when the sheet pressed before was drawn over since, so that a press is never made again on a sheet the spec did not see.
 */
async function watchGuard (page: Page, again = false): Promise<boolean> {
  return await page.evaluate((repress: boolean) => {
    const seen = window as unknown as { __csGuardWatch?: { arming: boolean | undefined, drawn: Element | null } }
    const before = seen.__csGuardWatch?.drawn
    if (repress && before !== undefined && before !== null && !before.isConnected) return false
    seen.__csGuardWatch = { arming: undefined, drawn: document.querySelector('.cs')?.firstElementChild ?? null }
    const watch = seen.__csGuardWatch
    document.addEventListener('click', () => { watch.arming = document.querySelector('.cs.arming') !== null }, { capture: true, once: true })
    return true
  }, again) !== false
}

/**
 * What the click that `watchGuard` watched came to: dropped by the guard of the click's moment, taken when the sheet went or was drawn afresh (the next
 * sheet of a chain, which shows in its own guard), dropped by main's (the sheet was re-armed after the press began its way: the page dims what it drew
 * with the phase unchanged), or taken.
 */
async function pressResult (page: Page): Promise<PressResult> {
  const result = await page.evaluate((limit: number) => new Promise<string>((resolve) => {
    const watch = (window as unknown as { __csGuardWatch?: { arming: boolean | undefined, drawn: Element | null } }).__csGuardWatch
    const verdict = (): string | undefined => {
      const sheet = document.querySelector<HTMLElement>('.cs')
      if (sheet === null) return 'taken'
      if (watch?.arming === true) return 'dropped'
      if (watch?.drawn !== undefined && watch.drawn !== null && !watch.drawn.isConnected) return 'taken'
      if (sheet.dataset['phase'] !== 'ask' || document.querySelector('.cs-confirm.pressed') !== null) return 'taken'
      return sheet.classList.contains('arming') ? 'dropped' : undefined
    }
    const now = verdict()
    if (now !== undefined) { resolve(now); return }
    const timer = setTimeout(() => { observer.disconnect(); resolve('taken') }, limit)
    const observer = new MutationObserver(() => {
      const next = verdict()
      if (next === undefined) return
      clearTimeout(timer)
      observer.disconnect()
      resolve(next)
    })
    observer.observe(document.body, { attributes: true, attributeFilter: ['class', 'data-phase'], childList: true, subtree: true })
  }), PRESS_RESULT_MS)
  return result === 'dropped' ? 'dropped' : 'taken'
}

/** The sheet's buttons answer: the page's guard is over and the sheet still waits for the person. */
const READY_SELECTOR = '.cs[data-phase="ask"]:not(.arming)'

/**
 * Whether the click `watchGuard` watched landed in the sheet's guard, which the page drops. It is all that is read of a click on a button that closes the
 * sheet when it is taken: a taken press leaves no change on a page that goes away, so a result that waited for one would wait out its limit every time.
 */
async function guardDropped (page: Page): Promise<PressResult> {
  const arming = await page.evaluate(() => (window as unknown as { __csGuardWatch?: { arming: boolean | undefined } }).__csGuardWatch?.arming).catch((error: unknown) => {
    if (!gone(error)) throw error
    return undefined
  })
  return arming === true ? 'dropped' : 'taken'
}

/**
 * One press of a button of a sheet that may have dropped it: when the sheet did, the press is made again once the sheet is ready, as a person does,
 * unless the sheet was drawn over since by another. `judge` says what the press came to; `levelClock` is given when the pair holds the guard clock.
 *
 * A held clock stands still, so it has to be moved on by the time the guard takes, and it is moved when the sheet is ready, never before: a click takes
 * as long as the machine takes to deliver it, and main judges the press on the clock as it stood when it was moved, not as it stands when the press
 * arrives. A guard that restarted after the sheet was seen ready is waited for the same way.
 */
async function pressLanded (page: Page, press: () => Promise<void>, options: { judge?: (page: Page) => Promise<PressResult>, levelClock?: (() => Promise<void>) | undefined } = {}): Promise<void> {
  const { judge = pressResult, levelClock } = options
  for (let attempt = 0; attempt <= MAX_REPRESSES; attempt++) {
    if (attempt > 0 || levelClock !== undefined) await page.waitForSelector(READY_SELECTOR, { timeout: READY_AGAIN_MS })
    if (!await watchGuard(page, attempt > 0)) return
    await levelClock?.()
    await press()
    if (await judge(page) === 'taken') return
  }
}

/**
 * Resolves once the sheet has shown that it took a first press (Confirm reads `pressed`). The sheet shows it for DOUBLE_PRESS_MS of the
 * page's own clock and a loaded machine can take longer than that to return from the click, so the watch is set before the click and
 * remembers the state; polling for it after the click would miss a state that came and went meanwhile.
 */
function watchFirstPress (page: Page): Promise<void> {
  const seen = page.evaluate(() => new Promise<void>((resolve) => {
    const shown = (): boolean => document.querySelector('.cs-confirm.pressed') !== null
    if (shown()) { resolve(); return }
    const observer = new MutationObserver(() => { if (shown()) { observer.disconnect(); resolve() } })
    observer.observe(document.body, { attributes: true, attributeFilter: ['class'], childList: true, subtree: true })
  }))
  seen.catch(() => {})
  return seen
}

/** Waits for `seen` (from `watchFirstPress`) for at most FIRST_PRESS_WAIT_MS from now. */
async function firstPressTaken (seen: Promise<void>): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const expired = new Promise<never>((_resolve, reject) => { timer = setTimeout(() => { reject(new Error('the sheet did not show that it took the first press')) }, FIRST_PRESS_WAIT_MS) })
  try {
    await Promise.race([seen, expired])
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Holds the guard clock of `app`'s sheets still, for a pair of presses: `held` is whether it stands still now, `taken` whether this call is what
 * stopped it, so that only the one that took the hold lets it go, and `at` the time of the main process's clock when it stopped. Neither in a build that has no
 * test hook, where the pair runs on the clock of the day.
 */
async function holdForPair (app: App): Promise<{ held: boolean, taken: boolean, at: number }> {
  return await app.evaluate(() => {
    const hook = (globalThis as unknown as { __orivonDevAskConfirmation?: Hook }).__orivonDevAskConfirmation
    if (hook === undefined) return { held: false, taken: false, at: 0 }
    return { held: true, taken: !hook.holdGuard(true), at: Date.now() }
  })
}

/**
 * Lets a guard clock that a pair holds run, until the first press: moves it on by the time of the main process's clock that has passed since `since`,
 * and answers the time it is level with. The sheet restarts its guard whenever it is laid out again (an Account's panel placed in it), and the page's guard
 * runs on the clock of the day: a clock that stood still from the moment of the hold would never end a guard that restarted after it, or began less than a
 * guard before it. The clock is moved by what has passed in main's own clock, so that it never stands ahead of the clock of the day, which would leave the
 * guard of the sheet that waits for the Account (its Cancel) running past the page's once the clock is let go.
 */
async function levelGuardClock (app: App, since: number): Promise<number> {
  return await app.evaluate((_electron, from) => {
    const now = Date.now()
    if (now > from) (globalThis as unknown as { __orivonDevAskConfirmation?: Hook }).__orivonDevAskConfirmation?.advanceGuard(now - from)
    return Math.max(now, from)
  }, since)
}

/**
 * Presses Confirm the way a person does on a sheet past its guard: twice, a pause apart, when the sheet asks for two. `between` is the
 * pause: a spec that holds the guard clock moves it by hand there.
 *
 * Without `between` the pair holds the clock of the sheet's app (`waitConfirm` knows it) for as long as the pair lasts, and the gap the
 * sheet measures between the two presses is BETWEEN_PRESSES_MS and nothing else. A clock the spec already holds is moved by that gap and left
 * held, as the spec had it: only a hold this call took is let go. A hold this call took stands still only from the first press on: until then it is moved on
 * to the clock of the day whenever the sheet is ready for a press, so that a guard that restarts while the spec waits for it can end. On the clock of the day a loaded machine takes longer to
 * deliver a click than the sheet remembers a first press for (DOUBLE_PRESS_MS), so the second press would start a new pair and the sheet
 * would stay. The pause is still a wait of the clock, so that the held clock never stands ahead of the clock of the day when it is let go.
 */
export async function pressConfirm (page: Page, between?: () => Promise<void>): Promise<void> {
  const app = between === undefined ? appOfSheet.get(page) : undefined
  let hold = { held: false, taken: false, at: 0 }
  try {
    const twice = await page.locator('.cs-confirm').evaluate((button) => /twice/.test(button.textContent ?? ''))
    if (twice && app !== undefined) hold = await holdForPair(app)
    let levelled = hold.at
    const levelClock = hold.taken && app !== undefined ? async () => { levelled = await levelGuardClock(app, levelled) } : undefined
    const watching = twice ? watchFirstPress(page) : undefined
    await pressLanded(page, async () => { await pressConfirmOnce(page) }, { levelClock })
    if (watching !== undefined) {
      await firstPressTaken(watching)
      if (between !== undefined) {
        await between()
      } else {
        await delay(BETWEEN_PRESSES_MS)
        if (hold.held && app !== undefined) await advanceGuard(app, BETWEEN_PRESSES_MS)
      }
      await pressLanded(page, async () => { await pressConfirmOnce(page) })
    }
  } catch (error) {
    if (!gone(error)) throw error
  } finally {
    if (hold.taken && app !== undefined) await holdGuard(app, false).catch(() => {})
  }
}
