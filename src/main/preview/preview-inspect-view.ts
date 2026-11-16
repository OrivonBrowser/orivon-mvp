// Runs a kept folder's page in a view nobody sees, reads it and ends it. The view is drawn into memory and never attached to a window; the
// page runs under every belt a preview has (`preview-session.ts`); what it shows is read in a world of its own, apart from the page's
// scripts, so the page cannot answer for itself; and the view is ended and its session emptied in every outcome. Tied to Electron;
// what is kept of what it heard and what shape the answer takes are `preview-inspect-collect.ts` and `preview-inspect-image.ts`.

import { nativeImage } from 'electron'
import type { Session, WebContents } from 'electron'
import { captureHeld } from '../page-tools/screenshot.js'
import { withTimeout } from '../page-tools/with-timeout.js'
import type { PageReading } from './preview-inspect-collect.js'
import { fitPicture } from './preview-inspect-image.js'
import { INSPECT_LIMITS, inspectUrl } from './preview-inspect-rules.js'
import type { InspectPlan, InspectWatcher, InspectedPicture } from './preview-inspect-rules.js'
import type { InspectionReading, PreviewHooks } from './preview-ports.js'
import { lockPreview, makeInspectionView, wipePreviewSession } from './preview-session.js'

/** The world the page's text is read in: not the page's own (0) and not the one the shell's isolation uses (999). */
const READING_WORLD = 1001
/** Reads no more than the answer can hold, and says when there was more: a page with a huge body would otherwise send all of it before the answer is cut. */
const READ_SCRIPT = `(() => { const body = document.body; const text = body === null ? "" : body.innerText; return { title: document.title.slice(0, ${String(INSPECT_LIMITS.readTitleChars)}), text: text.slice(0, ${String(INSPECT_LIMITS.readTextChars)}), more: text.length > ${String(INSPECT_LIMITS.readTextChars)} } })()`
/** What is kept back of the time for the page to load and settle, so that reading and the picture still have a clock of their own. */
const RESERVE_MS = 6_000
const READ_MS = 2_500
const PICTURE_MS = 6_000
/** How long an ended view may take to be gone before its session is treated as one that could not be emptied. */
const GONE_MS = 4_000
/** The time the view has to be given its size: a blank page to hold it, and the debugger's answer. */
const SIZE_MS = 4_000
/** A white page: the capture of a page that sets no background is opaque, and a JPEG of a transparent one is black. */
const BACKGROUND = '#ffffffff'

export interface InspectionRun {
  readonly session: Session
  readonly cid: string
  readonly hooks: PreviewHooks
  readonly plan: InspectPlan
  readonly budgetMs: number
  readonly signal: AbortSignal
  readonly watcher: InspectWatcher
}

/** Waits `ms`, or less when `signal` ends first. */
async function pause (ms: number, signal: AbortSignal): Promise<void> {
  if (ms <= 0 || signal.aborted) return
  await new Promise<void>((resolve) => {
    const done = (): void => { clearTimeout(timer); signal.removeEventListener('abort', done); resolve() }
    const timer = setTimeout(done, ms)
    signal.addEventListener('abort', done, { once: true })
  })
}

/** What the page did with its first load: it finished, its document failed, the renderer ended, or the time ran out. */
type Loading = 'loaded' | 'failed' | 'crashed' | 'timeout'

async function loading (contents: WebContents, url: string, ms: number, signal: AbortSignal): Promise<Loading> {
  return await new Promise<Loading>((resolve) => {
    const settle = (how: Loading): void => { clearTimeout(timer); signal.removeEventListener('abort', onAbort); resolve(how) }
    const onAbort = (): void => { settle('timeout') }
    const timer = setTimeout(() => { settle('timeout') }, ms)
    signal.addEventListener('abort', onAbort, { once: true })
    contents.once('did-finish-load', () => { settle('loaded') })
    contents.on('did-fail-load', (_event, code, _words, _url, mainFrame) => { if (mainFrame && code !== -3) settle('failed') })
    contents.once('render-process-gone', () => { settle('crashed') })
    contents.loadURL(url).catch(() => { /* its failure is the event above, which is what ends the wait */ })
  })
}

/**
 * Gives the view the viewport asked for. A view no window holds has none: its page would lay out in a viewport of nothing at all. The size is
 * set through the debugger, which is held until the view ends, on a blank page and before the page that matters loads, so that the page's
 * scripts see the size from their first line. The same session takes the picture.
 */
async function sizeView (contents: WebContents, plan: InspectPlan): Promise<void> {
  await withTimeout(contents.loadURL('about:blank'), SIZE_MS, 'the view')
  contents.debugger.attach('1.3')
  await withTimeout(contents.debugger.sendCommand('Emulation.setDeviceMetricsOverride', { width: plan.width, height: plan.height, deviceScaleFactor: 1, mobile: false }), SIZE_MS, 'the view')
}

function listen (contents: WebContents, watcher: InspectWatcher, ended: () => boolean): void {
  contents.on('console-message', (details) => { watcher.console(details.level, details.message, details.sourceId, details.lineNumber) })
  contents.on('did-fail-load', (_event, code, words, url, mainFrame) => { if (code !== -3) watcher.loadFailed(url, words, mainFrame) })
  contents.on('did-navigate', (_event, _url, status) => { watcher.documentStatus(status) })
  contents.on('render-process-gone', () => { if (!ended()) watcher.crashed() })
}

async function readPage (contents: WebContents, ms: number, timedOut: boolean): Promise<PageReading | undefined> {
  try {
    const value: unknown = await withTimeout(contents.executeJavaScriptInIsolatedWorld(READING_WORLD, [{ code: READ_SCRIPT }]), ms, 'the page')
    const read = value as { title?: unknown, text?: unknown, more?: unknown } | null
    if (typeof read?.title !== 'string' || typeof read.text !== 'string') return undefined
    return { title: read.title, text: read.text, more: read.more === true, timedOut }
  } catch {
    return undefined
  }
}

async function takePicture (contents: WebContents, plan: InspectPlan, ms: number): Promise<InspectedPicture | undefined> {
  try {
    const whole = plan.fullPage ? { side: INSPECT_LIMITS.fullPageSide, area: INSPECT_LIMITS.fullPageArea } : undefined
    const shot = await withTimeout(captureHeld(contents, whole), ms, 'the page')
    const image = nativeImage.createFromBuffer(Buffer.from(shot.png))
    if (image.isEmpty()) return undefined
    return fitPicture(image.getSize(), shot.truncated, INSPECT_LIMITS.imageBytes, (step, at) => {
      const sized = at.width === image.getSize().width && at.height === image.getSize().height ? image : image.resize({ width: at.width, height: at.height, quality: 'good' })
      return step.format === 'png' ? sized.toPNG() : sized.toJPEG(step.quality)
    })
  } catch {
    return undefined
  }
}

/** Ends the view and empties its session: true only when the view is gone and nothing could be left in the session. */
async function endView (contents: WebContents, session: Session, hung: boolean): Promise<boolean> {
  const gone = new Promise<boolean>((resolve) => {
    if (contents.isDestroyed()) { resolve(true); return }
    contents.once('destroyed', () => { resolve(true) })
    setTimeout(() => { resolve(false) }, GONE_MS).unref()
  })
  if (!contents.isDestroyed()) {
    try { if (contents.debugger.isAttached()) contents.debugger.detach() } catch { /* the page went away with it */ }
    // A page that never answers is stopped where it stands: closing it politely waits for it.
    if (hung) { try { contents.forcefullyCrashRenderer() } catch { /* the process was already gone */ } }
    try { contents.close() } catch { /* the view was destroyed meanwhile */ }
  }
  const destroyed = await gone
  const emptied = await wipePreviewSession(session).then(() => true, () => false)
  return destroyed && emptied
}

/** Runs the page and reads it. Every ending is a reading, and `wiped` says whether the session could be emptied; it rejects only when the view could not be given a size, after ending it. */
export async function runInspection (run: InspectionRun): Promise<InspectionReading> {
  const { plan, signal } = run
  const deadline = Date.now() + run.budgetMs
  const left = (): number => Math.max(0, deadline - Date.now())
  const view = makeInspectionView(run.session)
  const { webContents: contents } = view
  let ended = false
  let page: PageReading | undefined
  let picture: InspectedPicture | undefined
  let hung = false
  let sized = false
  try {
    view.setBackgroundColor(BACKGROUND)
    contents.setAudioMuted(true)
    lockPreview(contents, run.cid, run.hooks.blocked)
    await sizeView(contents, plan)
    sized = true
    listen(contents, run.watcher, () => ended)
    const waitMs = Math.max(500, left() - RESERVE_MS)
    const began = Date.now()
    const how = await loading(contents, inspectUrl(run.cid, plan.path), waitMs, signal)
    if (how !== 'crashed') {
      if (how === 'loaded') await pause(Math.min(plan.settleMs, Math.max(0, waitMs - (Date.now() - began))), signal)
      page = await readPage(contents, Math.min(READ_MS, Math.max(500, left())), how === 'timeout' || signal.aborted)
      hung = page === undefined
      if (page !== undefined && !signal.aborted) picture = await takePicture(contents, plan, Math.min(PICTURE_MS, Math.max(1_000, left())))
    }
    if (how === 'crashed') hung = false
  } catch {
    // Whatever failed, what was heard so far is the answer and the view is ended below.
  } finally {
    ended = true
  }
  const wiped = await endView(contents, run.session, hung)
  // A view that could not be given a size ran nothing: that is a view that could not be set up, which the caller rejects as such.
  if (!sized) throw new Error('the view could not be given a size')
  return { page, picture, wiped }
}
