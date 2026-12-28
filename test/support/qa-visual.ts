// Visual QA for the real shell: a layout audit run inside each rendered view,
// a pixel baseline per named state, and a per-state record (screenshot plus
// JSON) written for a vision-capable reader. Specs call captureState() then
// checkState(); scripts/qa/qa-report.mjs turns the records into inspect.md.
//
// What each part can and cannot prove is in docs/development/testing.md
// section Visual QA and failure evidence. Short version: the audit and the blank check
// are deterministic and always enforced; the pixel baseline is machine-local,
// so it is skipped when CI=true; the AI reading is never a substitute for
// either.

import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import pixelmatch from 'pixelmatch'
import pngjs from 'pngjs'
import type { ElectronApplication, Page } from 'playwright'
import { LATEST_DIR, errorsSince, mark, snapshotWindows, windowGeometry } from './qa-evidence.mjs'
import { mainOutput } from './launch-electron.mjs'
import { layoutAudit } from './qa-layout-audit.mjs'
import { delay, findChrome, waitFor } from './smoke-helpers.mjs'

const { PNG } = pngjs

export interface LayoutFinding { rule: string, selector: string, detail: string }
/** One intended finding. `reason` is required: an exemption that costs
 * nothing stops meaning anything. `selector` matches as a substring. */
export interface AllowedFinding { rule: string, selector?: string, reason: string }
export interface Rect { x: number, y: number, width: number, height: number }
export type Check = (name: string, pass: boolean, detail?: string) => void

/** 0.005% of the window, about 50 pixels. Measured: an unchanged state differs by
 * 0.000%, and growing the tab titles from 12px to 13px moves 0.02% to 0.13%, so
 * anything looser misses a real change to the shell's small text. */
export const DEFAULT_MAX_DIFF_RATIO = 0.00005
export const STATES_DIR = join(LATEST_DIR, 'states')

const slug = (s: string): string => s.replace(/[^a-z0-9]+/gi, '-').replace(/^-+|-+$/g, '').slice(0, 80)

export function applyAllowlist (findings: LayoutFinding[], allow: AllowedFinding[] = []): { findings: LayoutFinding[], allowed: Array<LayoutFinding & { reason: string }> } {
  for (const a of allow) {
    if (a.reason.trim() === '') throw new Error(`Allowlisting ${a.rule} needs a reason: say why the finding is intended.`)
  }
  const kept: LayoutFinding[] = []
  const allowed: Array<LayoutFinding & { reason: string }> = []
  for (const f of findings) {
    const hit = allow.find((a) => a.rule === f.rule && (a.selector === undefined || f.selector.includes(a.selector)))
    if (hit === undefined) kept.push(f)
    else allowed.push({ ...f, reason: hit.reason })
  }
  return { findings: kept, allowed }
}

export interface AuditOptions { verticalScroll?: 'allow' | 'forbid', allow?: AllowedFinding[] }

export async function auditLayout (page: Page, options: AuditOptions = {}): Promise<ReturnType<typeof applyAllowlist>> {
  const raw = await page.evaluate(layoutAudit, { verticalScroll: options.verticalScroll ?? 'allow' })
  return applyAllowlist(raw, options.allow)
}

/** A Settings page lays out one window-tall frame whose content column scrolls, so its document never does: a state of it fails when the document is taller than the window, whatever its spec asked for. */
export function auditOptionsFor (url: string, options: AuditOptions = {}): AuditOptions {
  return url.startsWith('orivon://settings') ? { ...options, verticalScroll: 'forbid' } : options
}

export function baselineDir (): string {
  const override = process.env['ORIVON_QA_BASELINES']
  if (override !== undefined && override !== '') return override
  return join(process.env['XDG_CACHE_HOME'] ?? join(homedir(), '.cache'), 'orivon-qa', 'baselines', process.platform)
}

function blankOut (img: InstanceType<typeof PNG>, rects: Rect[]): void {
  for (const r of rects) {
    for (let y = Math.max(0, r.y); y < Math.min(img.height, r.y + r.height); y++) {
      for (let x = Math.max(0, r.x); x < Math.min(img.width, r.x + r.width); x++) {
        img.data.writeUInt32LE(0xff00ff, (y * img.width + x) * 4)
      }
    }
  }
}

export type PngDiff =
  | { sizeMismatch: true, expected: string, actual: string }
  | { sizeMismatch: false, diffPixels: number, ratio: number, diff: Buffer, box: Rect | null }

/** The smallest rectangle holding every pixel pixelmatch counted as different (it paints those pure red in its output), or null when none differ. */
function differingBox (out: InstanceType<typeof PNG>): Rect | null {
  let left = out.width
  let top = out.height
  let right = -1
  let bottom = -1
  for (let y = 0; y < out.height; y++) {
    for (let x = 0; x < out.width; x++) {
      const at = (y * out.width + x) * 4
      if (out.data[at] !== 255 || out.data[at + 1] !== 0 || out.data[at + 2] !== 0) continue
      left = Math.min(left, x)
      right = Math.max(right, x)
      top = Math.min(top, y)
      bottom = Math.max(bottom, y)
    }
  }
  return right < 0 ? null : { x: left, y: top, width: right - left + 1, height: bottom - top + 1 }
}

/** What a comparison found, in words a failing check can print: how many pixels differ and the box that holds them. */
export function describeDiff (d: PngDiff): string {
  if (d.sizeMismatch) return `the pictures differ in size: ${d.expected} before, ${d.actual} after`
  if (d.box === null) return 'no pixel differs'
  return `${String(d.diffPixels)} pixels differ, inside the box x ${String(d.box.x)}-${String(d.box.x + d.box.width - 1)}, y ${String(d.box.y)}-${String(d.box.y + d.box.height - 1)} (${String(d.box.width)}x${String(d.box.height)})`
}

/** Anti-aliasing differences are ignored (pixelmatch's default); `ignore`
 * rectangles are painted the same colour in both images first. */
export function diffPngs (expected: Buffer, actual: Buffer, options: { ignore?: Rect[], threshold?: number } = {}): PngDiff {
  const a = PNG.sync.read(expected)
  const b = PNG.sync.read(actual)
  if (a.width !== b.width || a.height !== b.height) {
    return { sizeMismatch: true, expected: `${String(a.width)}x${String(a.height)}`, actual: `${String(b.width)}x${String(b.height)}` }
  }
  blankOut(a, options.ignore ?? [])
  blankOut(b, options.ignore ?? [])
  const out = new PNG({ width: a.width, height: a.height })
  const diffPixels = pixelmatch(a.data, b.data, out.data, a.width, a.height, { threshold: options.threshold ?? 0.1 })
  return { sizeMismatch: false, diffPixels, ratio: diffPixels / (a.width * a.height), diff: PNG.sync.write(out), box: differingBox(out) }
}

/**
 * Two pictures of one run that must be the same but for `ignore`: the check passes only when no pixel differs, and its detail says how many do and where.
 * A failure leaves both pictures and the diff in `qa-artifacts/latest/states/` under `name`, so the difference can be looked at, not guessed.
 */
export async function checkSamePicture (check: Check, name: string, before: Buffer, after: Buffer, ignore: Rect[]): Promise<void> {
  const d = diffPngs(before, after, { ignore })
  const same = !d.sizeMismatch && d.diffPixels === 0
  if (!same) {
    await mkdir(STATES_DIR, { recursive: true })
    await writeFile(join(STATES_DIR, `${slug(name)}.before.png`), before)
    await writeFile(join(STATES_DIR, `${slug(name)}.after.png`), after)
    if (!d.sizeMismatch) await writeFile(join(STATES_DIR, `${slug(name)}.diff.png`), d.diff)
  }
  check(name, same, `${describeDiff(d)}${same ? '' : `; the pictures and their diff are in ${STATES_DIR}`}`)
}

/** Distinct colours among sampled pixels; a view that paints one or two is blank. */
export function distinctColours (png: Buffer, stride = 13): number {
  const img = PNG.sync.read(png)
  const seen = new Set<number>()
  for (let i = 0; i < img.data.length; i += 4 * stride) seen.add(img.data.readUInt32LE(i))
  return seen.size
}

export interface BaselineResult {
  status: 'recorded' | 'match' | 'mismatch' | 'size-mismatch' | 'skipped'
  ratio?: number
  maxDiffRatio: number
  baselinePath?: string
  diffPath?: string
  detail?: string
}

/**
 * Compares `png` with the machine-local baseline called `name`. No baseline,
 * or ORIVON_QA_UPDATE_BASELINES=1, records one. Only `npm run qa` and
 * `qa:visual` compare (ORIVON_QA_PIXELS=1), and never under CI=true: a baseline
 * is only meaningful on the machine and fonts that recorded it, so a plain
 * `test:e2e` must not fail on one.
 */
export async function compareBaseline (name: string, png: Buffer, options: { maxDiffRatio?: number, ignore?: Rect[], outDir?: string } = {}): Promise<BaselineResult> {
  const maxDiffRatio = options.maxDiffRatio ?? DEFAULT_MAX_DIFF_RATIO
  if (process.env['CI'] === 'true') return { status: 'skipped', maxDiffRatio, detail: 'CI=true: pixel baselines are machine-local' }
  if (process.env['ORIVON_QA_PIXELS'] !== '1') return { status: 'skipped', maxDiffRatio, detail: 'pixel comparison runs only under npm run qa or qa:visual' }
  const baselinePath = join(baselineDir(), `${slug(name)}.png`)
  const existing = await readFile(baselinePath).catch(() => undefined)
  if (existing === undefined || process.env['ORIVON_QA_UPDATE_BASELINES'] === '1') {
    await mkdir(baselineDir(), { recursive: true })
    await writeFile(baselinePath, png)
    return { status: 'recorded', maxDiffRatio, baselinePath }
  }
  const d = diffPngs(existing, png, { ignore: options.ignore ?? [] })
  if (d.sizeMismatch) return { status: 'size-mismatch', maxDiffRatio, baselinePath, detail: `baseline ${d.expected}, now ${d.actual}` }
  if (d.ratio <= maxDiffRatio) return { status: 'match', ratio: d.ratio, maxDiffRatio, baselinePath }
  const outDir = options.outDir ?? STATES_DIR
  await mkdir(outDir, { recursive: true })
  const diffPath = join(outDir, `${slug(name)}.diff.png`)
  await writeFile(diffPath, d.diff)
  await writeFile(join(outDir, `${slug(name)}.baseline.png`), existing)
  return { status: 'mismatch', ratio: d.ratio, maxDiffRatio, baselinePath, diffPath, detail: describeDiff(d) }
}

/** The width of the column at the right edge of a page's scrolling column in which its overlay scrollbar's 4 px thumb is drawn, inset from the edge. */
const SCROLLBAR_GUTTER_PX = 10

/** The scrollbar column of a scrolling column whose box in its page is `column`, in window coordinates, for a page drawn at `view`. */
export function scrollbarGutter (view: Rect, column: Rect): Rect {
  return { x: view.x + column.x + column.width - SCROLLBAR_GUTTER_PX, y: view.y + column.y, width: SCROLLBAR_GUTTER_PX, height: column.height }
}

/**
 * The scrollbar column of each shown Settings page, in window coordinates, left out of a pixel comparison. The thumb's length and place follow how much of the
 * page lies below the window, so a row added out of view moves it though nothing in view changed. Nothing else is drawn in the column: the content has 16 px or
 * more of padding at its right. That the page does not scroll as a document is still the audit's rule for Settings, and every row in view is still compared.
 * The column is read from the page (its content column, or its frame when the narrow layout scrolls that), because the page is a little narrower than its view.
 */
async function settingsScrollbarGutters (pages: Page[], views: ReadonlyArray<{ url: string, bounds: Rect, visible: boolean }>): Promise<Rect[]> {
  const gutters: Rect[] = []
  for (const view of views.filter((each) => each.visible && each.url.startsWith('orivon://settings'))) {
    const same = pages.filter((page) => page.url() === view.url)
    const page = same[0]
    if (page === undefined || same.length > 1 || views.filter((each) => each.visible && each.url === view.url).length > 1) continue
    const column = await page.evaluate(() => {
      for (const selector of ['main.content', '.layout']) {
        const element = document.querySelector(selector)
        const overflow = element === null ? '' : getComputedStyle(element).overflowY
        if (element === null || (overflow !== 'auto' && overflow !== 'scroll')) continue
        const { x, y, width, height } = element.getBoundingClientRect()
        return { x, y, width, height }
      }
      return null
    })
    if (column !== null) gutters.push(scrollbarGutter(view.bounds, column))
  }
  return gutters
}

/** Fixed content size, so a state looks the same on every run. */
export async function prepareWindow (app: ElectronApplication, size: { width: number, height: number } = { width: 1280, height: 800 }): Promise<void> {
  // The window re-asserts its initial bounds the moment it is shown (window-frame.ts's showOnce), which
  // undoes a resize made before that: wait until every window is visible, then resize.
  const shown = await waitFor(() => app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows().every((w) => w.isVisible())))
  if (!shown) throw new Error('the window was never shown, so its size cannot be set')
  await app.evaluate(({ BaseWindow }, s) => { for (const w of BaseWindow.getAllWindows()) w.setContentSize(s.width, s.height) }, size)
  const chrome = findChrome(app)
  const settled = await waitFor(async () => (await chrome.evaluate(() => window.innerWidth)) === size.width)
  if (!settled) throw new Error(`window did not settle at ${String(size.width)}px wide`)
}

/**
 * Draws the window again from nothing. After a programmatic scroll the compositor can keep, outside the damage of the scroll, one pixel
 * of the frame before it (the left edge of a heading's first letter, which the page has scrolled away): it sits in one of the window's
 * two buffers, so it is in about half of the pictures and comes and goes with each paint, though no element, style or layout differs.
 * The window one pixel wider and then as it was has buffers that hold nothing of the earlier frames. A picture that another is compared
 * with pixel for pixel is taken after this, and after the scroll, which would bring the pixel back.
 */
export async function repaintWindow (app: ElectronApplication, page: Page): Promise<void> {
  const [width, height] = await app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows()[0]?.getContentSize() ?? [1280, 800]) as [number, number]
  const pageWidth = await page.evaluate(() => window.innerWidth)
  await prepareWindow(app, { width: width + 1, height })
  await waitFor(async () => (await page.evaluate(() => window.innerWidth)) !== pageWidth)
  await prepareWindow(app, { width, height })
  if (!await waitFor(async () => (await page.evaluate(() => window.innerWidth)) === pageWidth)) throw new Error(`the page did not return to ${String(pageWidth)}px wide`)
  await settle([page])
}

const SETTLE_TIMEOUT_MS = 3_000

/** Fonts loaded and two frames painted: the readiness a screenshot needs,
 * never a sleep. Only for views the window shows: a hidden view (a background
 * tab) never paints a frame, so waiting on one would wait forever. */
async function settle (pages: Page[]): Promise<void> {
  await Promise.all(pages.map(async (p) => {
    const ready = p.evaluate(async () => {
      await document.fonts.ready
      await new Promise((resolve) => { requestAnimationFrame(() => { requestAnimationFrame(resolve) }) })
    }).catch(() => undefined)
    let timer: NodeJS.Timeout | undefined
    await Promise.race([ready, new Promise((resolve) => { timer = setTimeout(resolve, SETTLE_TIMEOUT_MS) })])
    clearTimeout(timer)
  }))
}

export interface StateSpec {
  /** What a correct render of this state shows: the reader's yardstick. */
  expected: string
  /** What the test did to get here. */
  action: string
  /** Pages to audit. Default: every visible shell page (orivon-shell: and orivon:). */
  audit?: { pages?: Page[], verticalScroll?: 'allow' | 'forbid', allow?: AllowedFinding[] }
  ignore?: Rect[]
  allowBlank?: boolean
  maxDiffRatio?: number
  /** Where the pointer rests while capturing. Default 'idle': parked in empty tab-strip space, so no button shows its hover look. */
  pointer?: 'idle' | 'keep'
  /** Count http(s) page errors too. Default: shell pages only, since a fixture may misbehave on purpose. */
  includeContentErrors?: boolean
  /** Which window's composite is kept and compared; the first when not given. */
  window?: number
}

/** One shown shell view whose pre-paint colour disagrees with the colour its own page paints. */
export interface BackingFinding { url: string, recorded: string, page: string }

/** One shown view whose backing colour was not compared, and why: the state reports it so a skipped read is seen, not mistaken for a pass. */
export interface BackingSkip { url: string, why: string }

export interface StateReport {
  name: string
  expected: string
  action: string
  views: Array<{ url: string, title: string, shown: boolean }>
  audit: ReturnType<typeof applyAllowlist>
  /** Shown shell views whose recorded backing differs from the page's own root background, in this scheme. */
  backing: BackingFinding[]
  /** Shown views whose backing was not compared because their tab was still loading and its page did not answer, or failed the read. */
  backingSkipped: BackingSkip[]
  errors: Array<{ kind: string, url: string, text: string }>
  blank: boolean
  baseline: BaselineResult
  png: string | undefined
  ariaExcerpt: string
  mainLogTail: string
}

const asHex = (rgb: string): string | undefined => {
  const m = /^rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)$/.exec(rgb.trim())
  if (m === null || (m[4] !== undefined && Number(m[4]) === 0)) return undefined
  return `#${[m[1], m[2], m[3]].map((n) => Number(n).toString(16).padStart(2, '0')).join('')}`
}

/** How long the page of a tab that is still loading is given to answer a read. */
const READ_MS = 3_000

/** `read`'s answer, or why there is none: it did not come within `READ_MS` (a tab still loading its document, with the loading screen over it, answers no read until the document commits), or it failed at once (the page's context is destroyed under a navigation), in the failure's own first line. */
async function answeredInTime<T> (read: Promise<T>): Promise<{ answer: T } | { why: string }> {
  let timer: NodeJS.Timeout | undefined
  const late = new Promise<{ why: string }>((resolve) => { timer = setTimeout(() => { resolve({ why: `its page did not answer within ${String(READ_MS / 1000)} s` }) }, READ_MS) })
  const failed = (error: unknown): { why: string } => ({ why: `reading its page failed: ${(error instanceof Error ? error.message : String(error)).split('\n')[0] ?? ''}` })
  try {
    return await Promise.race([read.then((answer) => ({ answer }), failed), late])
  } finally {
    clearTimeout(timer)
  }
}

/**
 * The colour main paints behind each shown shell view before its page has, against the colour that page paints
 * (the root element's, else the body's). A mismatch is the frame a person sees between the two, in whichever
 * scheme the run is in. A page that paints no background of its own, and a view main records no colour for,
 * has nothing to compare and is left out, as is an address two views or pages share. The page of a view whose tab is
 * still loading its main frame is given `READ_MS` to answer; one that does not, or whose read fails, is listed as skipped with the reason, never as a pass.
 * Any other page is waited for, and its failure is the caller's.
 */
export async function backingFindings (app: ElectronApplication, pages: Page[]): Promise<{ found: BackingFinding[], skipped: BackingSkip[] }> {
  const recorded = await app.evaluate(({ BaseWindow }) => {
    const hook = (globalThis as unknown as { __orivonDevViewBackgrounds?: Map<number, string> }).__orivonDevViewBackgrounds
    const shown: Array<{ url: string, color: string | undefined, loading: boolean }> = []
    const walk = (view: { children?: unknown[] }): void => {
      for (const child of (view.children ?? []) as Array<{ webContents?: { id: number, getURL: () => string, isLoadingMainFrame: () => boolean }, getVisible?: () => boolean, children?: unknown[] }>) {
        if (child.webContents !== undefined && (child.getVisible?.() ?? true)) shown.push({ url: child.webContents.getURL(), color: hook?.get(child.webContents.id), loading: child.webContents.isLoadingMainFrame() })
        walk(child)
      }
    }
    for (const win of BaseWindow.getAllWindows()) walk(win.contentView as unknown as { children?: unknown[] })
    return shown
  })
  const found: BackingFinding[] = []
  const skipped: BackingSkip[] = []
  for (const view of recorded) {
    // Views pair with pages by address: two views or two pages at one address could cross, so neither is compared.
    const sameAddress = pages.filter((p) => p.url() === view.url)
    const page = sameAddress[0]
    // A view backed fully transparent (the wash of a confirmation) shows what is under it until its page has drawn: no frame of another colour is possible.
    if (page === undefined || sameAddress.length > 1 || recorded.filter((v) => v.url === view.url).length > 1 || view.color === undefined || view.color.toLowerCase() === '#00000000' || isContent(view.url)) continue
    // A page that paints a gradient (the internal pages) starts it in the colour main backs the view with: its first stop.
    const read = page.evaluate(() => [document.documentElement, document.body].flatMap((el) => {
      const style = getComputedStyle(el)
      return [style.backgroundColor, /rgba?\([^)]*\)/.exec(style.backgroundImage)?.[0] ?? '']
    }))
    const painted = view.loading ? await answeredInTime(read) : { answer: await read }
    if ('why' in painted) {
      skipped.push({ url: view.url, why: `the tab was still loading and ${painted.why}` })
      continue
    }
    const pageColor = painted.answer.map(asHex).find((c) => c !== undefined)
    if (pageColor !== undefined && pageColor !== view.color.toLowerCase()) found.push({ url: view.url, recorded: view.color.toLowerCase(), page: pageColor })
  }
  return { found, skipped }
}

const lastMark = new WeakMap<ElectronApplication, ReturnType<typeof mark>>()
const isContent = (url: string): boolean => /^https?:/.test(url)

/** Whether the link bubble's overlay is on screen. */
export async function linkBubbleShown (app: ElectronApplication): Promise<boolean> {
  return await app.evaluate(({ BaseWindow }) => (BaseWindow.getAllWindows()[0]?.contentView.children ?? []).some((child) => (child as unknown as { webContents?: { getURL: () => string } }).webContents?.getURL().includes('overlay=link-status') === true && child.getVisible() && child.getBounds().width > 0))
}

/** How long the link bubble must have stayed off screen before a state is captured with the pointer parked, and how long to wait for that. */
const LINK_BUBBLE_QUIET_MS = 400
const LINK_BUBBLE_WAIT_MS = 6_000

/**
 * A window under a virtual display has its pointer wherever the display put it, which can be on a link of the page shown:
 * the bubble for that link opens a moment after the page loads, and goes a moment after the pointer is parked elsewhere.
 * A capture in between would hold a bubble no state is about. This waits for the bubble to stay off screen for a quiet
 * spell and then reads on whatever is there: a bubble that stays shows in the picture and fails the comparison.
 */
async function waitLinkBubbleQuiet (app: ElectronApplication): Promise<void> {
  const giveUp = Date.now() + LINK_BUBBLE_WAIT_MS
  let quietSince = Date.now()
  while (Date.now() < giveUp) {
    if (await linkBubbleShown(app)) quietSince = Date.now()
    else if (Date.now() - quietSince >= LINK_BUBBLE_QUIET_MS) return
    await delay(50)
  }
}

/** Screenshots the whole window as it is now and records everything a reader needs to judge it. */
export async function captureState (app: ElectronApplication, name: string, spec: StateSpec): Promise<StateReport> {
  if (spec.pointer !== 'keep') {
    const chrome = findChrome(app)
    await chrome.mouse.move(Math.max(0, (await chrome.evaluate(() => window.innerWidth)) - 130), 8)
    await waitLinkBubbleQuiet(app)
  }
  const shownUrls = (await windowGeometry(app)).flatMap((w) => w.views.filter((v) => v.visible).map((v) => v.url))
  const pages = app.windows()
  await settle(pages.filter((p) => shownUrls.includes(p.url())))
  const snap = await snapshotWindows(app, 6_000)

  const targets = spec.audit?.pages ?? pages.filter((p) => shownUrls.includes(p.url()) && !isContent(p.url()))
  const audit: ReturnType<typeof applyAllowlist> = { findings: [], allowed: [] }
  for (const page of targets) {
    const one = await auditLayout(page, auditOptionsFor(page.url(), spec.audit))
    const tag = (f: LayoutFinding): LayoutFinding => ({ ...f, selector: `[${page.url().slice(-40)}] ${f.selector}` })
    audit.findings.push(...one.findings.map(tag))
    audit.allowed.push(...one.allowed.map((f) => ({ ...tag(f), reason: f.reason })))
  }

  const { found: backing, skipped: backingSkipped } = await backingFindings(app, pages.filter((p) => shownUrls.includes(p.url())))

  const composite: Buffer | undefined = snap.composites[spec.window ?? 0]?.png
  const approximate = snap.composites[spec.window ?? 0]?.ambiguous === true
  const since = lastMark.get(app) ?? { console: 0, pageErrors: 0 }
  lastMark.set(app, mark(app))
  const errors = errorsSince(app, since).filter((e) => spec.includeContentErrors === true || !isContent(e.url))

  const blank = composite === undefined || distinctColours(composite) <= 2
  let baseline: BaselineResult = { status: 'skipped', maxDiffRatio: spec.maxDiffRatio ?? DEFAULT_MAX_DIFF_RATIO, detail: 'no window screenshot' }
  let png: string | undefined
  if (composite !== undefined) {
    await mkdir(STATES_DIR, { recursive: true })
    png = join(STATES_DIR, `${slug(name)}.png`)
    await writeFile(png, composite)
    if (approximate) baseline = { status: 'skipped', maxDiffRatio: spec.maxDiffRatio ?? DEFAULT_MAX_DIFF_RATIO, detail: 'two shown views could not be told apart, so the composite may pair them wrongly' }
    else baseline = await compareBaseline(name, composite, { ...(spec.maxDiffRatio === undefined ? {} : { maxDiffRatio: spec.maxDiffRatio }), ignore: [...(spec.ignore ?? []), ...await settingsScrollbarGutters(pages, snap.geometry[0]?.views ?? [])] })
  }

  const ariaExcerpt = snap.views
    .filter((v) => v.png !== undefined && v.aria !== undefined)
    .map((v) => `## ${v.url}\n${(v.aria ?? '').slice(0, 3_000)}`).join('\n\n')
  const report: StateReport = {
    name,
    expected: spec.expected,
    action: spec.action,
    views: snap.views.map((v) => ({ url: v.url, title: v.title, shown: v.png !== undefined })),
    audit,
    backing,
    backingSkipped,
    errors,
    blank: spec.allowBlank === true ? false : blank,
    baseline,
    png,
    ariaExcerpt,
    mainLogTail: mainOutput(app).slice(-1_500)
  }
  await mkdir(STATES_DIR, { recursive: true })
  await writeFile(join(STATES_DIR, `${slug(name)}.json`), JSON.stringify(report, null, 2) + '\n')
  return report
}

/** The deterministic verdicts on a captured state, as runPhase checks. */
export function checkState (check: Check, r: StateReport): void {
  const list = (xs: string[]): string | undefined => (xs.length === 0 ? undefined : xs.slice(0, 6).join('; '))
  check(`${r.name}: layout audit is clean`, r.audit.findings.length === 0, list(r.audit.findings.map((f) => `${f.rule} ${f.selector}: ${f.detail}`)))
  check(`${r.name}: each shown view's backing colour is the one its page paints`, r.backing.length === 0, list(r.backing.map((b) => `${b.url.slice(-50)} is backed ${b.recorded}, its page paints ${b.page}`)))
  check(`${r.name}: no shell console or page errors`, r.errors.length === 0, list(r.errors.map((e) => `${e.kind} ${e.url}: ${e.text.slice(0, 120)}`)))
  check(`${r.name}: the window painted something`, !r.blank, r.png === undefined ? 'no screenshot was produced' : 'screenshot is one flat colour')
  const b = r.baseline
  check(`${r.name}: matches its baseline (${b.status})`, b.status !== 'mismatch' && b.status !== 'size-mismatch',
    `${b.detail ?? ''}${b.ratio === undefined ? '' : ` (${(b.ratio * 100).toFixed(4)}% > ${(b.maxDiffRatio * 100).toFixed(4)}%)`} diff: ${b.diffPath ?? '-'}`)
}

/** The panel's card sits whole inside its own view: nothing is clipped at an edge and nothing scrolls. */
export async function panelFits (panel: Page): Promise<{ fits: boolean, detail: string }> {
  const m = await panel.evaluate(() => {
    const card = (document.querySelector('.q') as HTMLElement).getBoundingClientRect()
    const root = document.documentElement
    const body = document.body.getBoundingClientRect()
    return { left: card.left, top: card.top, right: window.innerWidth - card.right, bottom: window.innerHeight - card.bottom, scrolls: root.scrollHeight > root.clientHeight || root.scrollWidth > root.clientWidth, unpaintedRight: window.innerWidth - body.right, unpaintedBottom: window.innerHeight - body.bottom }
  })
  return { fits: m.left >= 0 && m.top >= 0 && m.right >= 0 && m.bottom >= 0 && !m.scrolls && m.unpaintedRight === 0 && m.unpaintedBottom === 0, detail: JSON.stringify(m) }
}

/** Waits until the popup view whose address contains `part` has kept one size for five polls: a popup is sized after its content reports its height, in more than one step. */
export async function popupSized (app: ElectronApplication, part: string): Promise<boolean> {
  let last = ''
  let same = 0
  return await waitFor(async () => {
    const now = await app.evaluate(({ BaseWindow }, needle) => {
      const [win] = BaseWindow.getAllWindows()
      const views = (win?.contentView.children ?? []) as unknown as Array<{ getBounds: () => { x: number, y: number, width: number, height: number }, webContents?: { getURL: () => string } }>
      const view = views.find((v) => (v.webContents?.getURL() ?? '').includes(needle))
      return view === undefined ? '' : JSON.stringify(view.getBounds())
    }, part)
    same = now !== '' && now === last ? same + 1 : 0
    last = now
    await delay(100)
    return same >= 5
  })
}

/** The schemes every state is captured in. */
const requested = (process.env['ORIVON_QA_SCHEMES'] ?? 'light,dark').split(',').map((s) => s.trim())
export const SCHEMES = requested.filter((s): s is 'light' | 'dark' => s === 'light' || s === 'dark')
if (SCHEMES.length === 0 || SCHEMES.length !== requested.length) {
  throw new Error(`ORIVON_QA_SCHEMES must list "light" and/or "dark", comma-separated; got "${process.env['ORIVON_QA_SCHEMES'] ?? ''}"`)
}
