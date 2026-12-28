// A camera in a `<video>` that reads QR codes: the piece both panels share. `start()` asks for the camera (the browser answers only a
// panel its sheet is showing, and only while the person's camera switch for this Account is on), `stop()` ends it at once, and every
// QR text read goes to `onText`. The status says where it stands: starting, on, or a problem with the words for the person.

import { CAMERA_REQUEST, CAMERA_WORDS, cameraProblem, createScanLoop, MAX_FRAME_WIDTH, stopStream } from './camera.js'
import { el } from './dom.js'

let reader

/**
 * The texts of the QR codes in one frame. The reader and its WebAssembly are loaded when the first frame is read, never at load, and
 * the WebAssembly comes from the page's own files.
 * @param {{ data: Uint8ClampedArray, width: number, height: number }} image
 * @returns {Promise<string[]>}
 */
export async function readQr (image) {
  reader ??= import('./vendor/qr-read.js').catch((error) => {
    reader = undefined
    throw error
  })
  const { readBarcodes } = await reader
  const found = await readBarcodes(image, { formats: ['QRCode'], tryHarder: true, maxNumberOfSymbols: 1 })
  return found.filter((code) => code.isValid !== false && typeof code.text === 'string' && code.text !== '').map((code) => code.text)
}

/**
 * @param {{ onText: (text: string) => void, onStatus: (status: 'starting' | 'on' | 'problem', problem?: { kind: string, text: string, detail: string }) => void, mediaDevices?: MediaDevices, read?: typeof readQr, scan?: Partial<Parameters<typeof createScanLoop>[0]> }} deps
 */
export function createScanner ({ onText, onStatus, mediaDevices = globalThis.navigator?.mediaDevices, read = readQr, scan = {} }) {
  const video = el('video', { id: 'camera', playsinline: true, 'aria-label': 'Your camera' })
  video.muted = true
  let stream = null
  let pending = false
  let attempt = 0
  let canvas = null

  const grab = () => {
    const { videoWidth: width, videoHeight: height } = video
    if (!(width > 0 && height > 0) || video.readyState < 2) return null
    const ratio = Math.min(1, MAX_FRAME_WIDTH / width)
    canvas ??= document.createElement('canvas')
    canvas.width = Math.round(width * ratio)
    canvas.height = Math.round(height * ratio)
    const context = canvas.getContext('2d', { willReadFrequently: true })
    context.drawImage(video, 0, 0, canvas.width, canvas.height)
    return context.getImageData(0, 0, canvas.width, canvas.height)
  }
  const loop = createScanLoop({
    grab,
    read,
    onText,
    onFailure: (error) => {
      end()
      onStatus('problem', { kind: 'reader', text: CAMERA_WORDS.reader, detail: String(error?.name ?? 'Error').slice(0, 60) })
    },
    ...scan
  })

  function end () {
    attempt += 1
    pending = false
    loop.stop()
    stopStream(stream)
    stream = null
    video.srcObject = null
  }

  return {
    video,
    get active () { return stream !== null || pending },
    async start () {
      if (stream !== null || pending) return
      attempt += 1
      const mine = attempt
      pending = true
      onStatus('starting')
      let opened
      try {
        if (typeof mediaDevices?.getUserMedia !== 'function') throw Object.assign(new Error('no camera API'), { name: 'NotFoundError' })
        opened = await mediaDevices.getUserMedia(CAMERA_REQUEST)
      } catch (error) {
        if (mine === attempt) {
          pending = false
          onStatus('problem', cameraProblem(error))
        }
        return
      }
      if (mine !== attempt) {
        stopStream(opened)
        return
      }
      pending = false
      stream = opened
      video.srcObject = opened
      try {
        await video.play()
      } catch {
        // A stream the page stopped before it played: the status below is still true until stop() says otherwise.
      }
      if (mine !== attempt) return
      onStatus('on')
      loop.start()
    },
    stop: end
  }
}
