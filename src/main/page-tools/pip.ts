// Picture in picture: pop the page's main video out, or put it back. The scripts are constants; no
// page text reaches them. The browser refuses a request to pop out without a user gesture, and a gesture
// counts for the whole frame it is run in, so only the frame that holds the video is run with one.
import { withTimeout } from './with-timeout.js'

/** Puts back a video that is already out, in the document that holds it. Answers whether it did. */
export const EXIT_SCRIPT = `(async () => {
  if (!document.pictureInPictureElement) return false
  await document.exitPictureInPicture()
  return true
})()`

/** The videos of a frame that could be popped out: those playing now, else any on screen, the largest first. */
const FIND_VIDEOS = `
  const seen = (v) => {
    const r = v.getBoundingClientRect()
    const w = Math.max(0, Math.min(r.right, innerWidth) - Math.max(r.left, 0))
    const h = Math.max(0, Math.min(r.bottom, innerHeight) - Math.max(r.top, 0))
    return w * h
  }
  // A video a page's own element keeps in its shadow root counts too.
  const videos = (root) => [...root.querySelectorAll('video'), ...[...root.querySelectorAll('*')].flatMap((element) => element.shadowRoot ? videos(element.shadowRoot) : [])]
  const usable = videos(document).filter((v) => !v.disablePictureInPicture && v.readyState > 0 && seen(v) > 0)
  const playing = usable.filter((v) => !v.paused && !v.ended)
  const pool = playing.length > 0 ? playing : usable
  pool.sort((a, b) => seen(b) - seen(a))`

/** Answers whether this frame has a video to pop out. */
export const HAS_VIDEO_SCRIPT = `(() => {${FIND_VIDEOS}
  return pool.length > 0
})()`

/** Pops out the video playing now, else the largest one on screen. Answers whether it did. */
export const ENTER_SCRIPT = `(async () => {${FIND_VIDEOS}
  if (pool.length === 0) return false
  await pool[0].requestPictureInPicture()
  return true
})()`

/**
 * Toggles the video under a point: the one right-clicked, not the page's main one. Only numbers reach the script, and
 * they are whole: nothing the page sent is text here.
 */
export function pointScript (x: number, y: number): string {
  const whole = (n: number): number => Number.isFinite(n) ? Math.round(n) : 0
  return `(async () => {
  // A shadow root answers for its own elements, which the document only sees as their host; each root is asked once.
  const asked = new Set()
  const under = (root) => {
    if (asked.has(root)) return undefined
    asked.add(root)
    for (const element of root.elementsFromPoint(${String(whole(x))}, ${String(whole(y))})) {
      if (element instanceof HTMLVideoElement) return element
      const inner = element.shadowRoot ? under(element.shadowRoot) : undefined
      if (inner !== undefined) return inner
    }
    return undefined
  }
  const video = under(document)
  if (video === undefined) return false
  if (video.getRootNode().pictureInPictureElement === video) {
    await document.exitPictureInPicture()
    return true
  }
  if (video.disablePictureInPicture) return false
  await video.requestPictureInPicture()
  return true
})()`
}

export interface PipFrame { executeJavaScript: (code: string, userGesture: boolean) => Promise<unknown> }
export interface PipContents {
  readonly mainFrame: { readonly framesInSubtree: readonly PipFrame[] }
  isCrashed: () => boolean
}

export type PipOutcome = 'entered' | 'exited' | 'none'

const PIP_MS = 4000

/** The first frame that answers true wins; a frame that throws (no video it may use, a frame with no permission) is skipped. */
async function firstFrameToAnswer (frames: readonly PipFrame[], answers: (frame: PipFrame) => Promise<unknown>): Promise<boolean> {
  for (const frame of frames) {
    try {
      if (await withTimeout(answers(frame), PIP_MS, 'the frame') === true) return true
    } catch {
      continue
    }
  }
  return false
}

/** Pops out, or puts back, the video at a point of `frame`. False when there is none there or it cannot be done: the caller may fall back to the page's main video. */
export async function togglePictureInPictureAt (frame: PipFrame | null, x: number, y: number): Promise<boolean> {
  if (frame === null) return false
  try {
    return await withTimeout(frame.executeJavaScript(pointScript(x, y), true), PIP_MS, 'the frame') === true
  } catch {
    return false
  }
}

export async function togglePictureInPicture (wc: PipContents): Promise<PipOutcome> {
  if (wc.isCrashed()) return 'none'
  const frames = wc.mainFrame.framesInSubtree
  // Every frame is asked to put a video back before any is asked to pop one out: a video out in an embedded frame must not be joined by a second.
  if (await firstFrameToAnswer(frames, async (frame) => await frame.executeJavaScript(EXIT_SCRIPT, false))) return 'exited'
  const enter = async (frame: PipFrame): Promise<unknown> =>
    await frame.executeJavaScript(HAS_VIDEO_SCRIPT, false) === true && await frame.executeJavaScript(ENTER_SCRIPT, true)
  return await firstFrameToAnswer(frames, enter) ? 'entered' : 'none'
}
