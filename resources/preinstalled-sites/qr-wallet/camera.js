// The camera, for a panel the browser shows: video only, asked for when a step needs it and never at load, its tracks stopped when the
// step ends or the panel closes. Frames are sampled at a steady rate and read for QR codes only, one read at a time, so a slow frame
// never piles up behind another. Nothing here touches a page: the browser's objects are handed in, so Node runs it.

/** The words for a camera that did not start, by kind. */
export const CAMERA_WORDS = Object.freeze({
  denied: 'Orivon did not let this Account use the camera: switch it on in Integrations, QR Wallet, What it may do.',
  missing: 'No camera was found on this computer.',
  busy: 'The camera could not be opened: another program may be using it.',
  failed: 'The camera could not start.',
  reader: 'The QR reader could not start.'
})

/** How often a frame is read, in milliseconds. */
export const SCAN_MS = 100
/** The wider a frame is, the slower it reads; a camera's own size is kept up to this. */
export const MAX_FRAME_WIDTH = 1280
/** Reads in a row that may fail before the reader is called broken. */
const MAX_FAILURES = 3

const KIND_OF = {
  NotAllowedError: 'denied',
  PermissionDeniedError: 'denied',
  SecurityError: 'denied',
  NotFoundError: 'missing',
  DevicesNotFoundError: 'missing',
  OverconstrainedError: 'missing',
  NotReadableError: 'busy',
  TrackStartError: 'busy',
  AbortError: 'busy'
}

/**
 * Why a camera did not start: a kind, the words for the person and the browser's own name for the error, which the problem report
 * carries (it holds nothing of the person's).
 * @returns {{ kind: 'denied' | 'missing' | 'busy' | 'failed', text: string, detail: string }}
 */
export function cameraProblem (error) {
  const name = typeof error?.name === 'string' ? error.name.slice(0, 60) : 'Error'
  const kind = Object.hasOwn(KIND_OF, name) ? KIND_OF[name] : 'failed'
  return { kind, text: CAMERA_WORDS[kind], detail: name }
}

/** The one request the browser answers for a panel: video, no audio, no screen. */
export const CAMERA_REQUEST = Object.freeze({ video: Object.freeze({ width: Object.freeze({ ideal: 1920 }), height: Object.freeze({ ideal: 1080 }) }) })

/** Stops every track of a stream, so the camera's light goes out. */
export function stopStream (stream) {
  for (const track of stream?.getTracks?.() ?? []) track.stop()
}

/**
 * Reads frames at a steady rate: `grab()` gives the next frame (or null when there is none yet), `read(frame)` the texts of the QR codes
 * in it, and each text goes to `onText`. A read that fails does not end the scan until `MAX_FAILURES` have failed in a row; then `onFailure` hears of it.
 * @param {{ grab: () => unknown, read: (frame: unknown) => Promise<string[]>, onText: (text: string) => void, onFailure?: (error: unknown) => void, interval?: number, now?: () => number, setTimer?: (work: () => void, ms: number) => unknown, clearTimer?: (timer: unknown) => void }} deps
 */
export function createScanLoop ({ grab, read, onText, onFailure = () => {}, interval = SCAN_MS, now = () => performance.now(), setTimer = (work, ms) => setTimeout(work, ms), clearTimer = (timer) => { clearTimeout(timer) } }) {
  let running = false
  let generation = 0
  let timer
  let failures = 0

  const tick = async (mine) => {
    timer = undefined
    const live = () => running && mine === generation
    if (!live()) return
    const started = now()
    let texts = []
    try {
      const frame = grab()
      texts = frame === null || frame === undefined ? [] : await read(frame)
      failures = 0
    } catch (error) {
      failures += 1
      if (failures >= MAX_FAILURES && live()) {
        running = false
        onFailure(error)
        return
      }
    }
    for (const text of texts) {
      if (!live()) return
      onText(text)
    }
    if (live()) timer = setTimer(() => { void tick(mine) }, Math.max(0, interval - (now() - started)))
  }

  return {
    get running () { return running },
    start () {
      if (running) return
      running = true
      generation += 1
      failures = 0
      void tick(generation)
    },
    stop () {
      running = false
      if (timer !== undefined) clearTimer(timer)
      timer = undefined
    }
  }
}
