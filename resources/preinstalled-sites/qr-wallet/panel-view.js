// The signing panel's page. The skeleton is made once and only shown, hidden and filled in afterwards, never rebuilt: the camera's
// `<video>` must stay where it is (a media element taken out of the page stops playing). What a spec can wait on:
//
//   #signing[data-step]        waiting | show | scan | sent | ended;   [data-camera] off | starting | on | problem
//   #qr[data-frame, data-text] the frame on show (its number, and its UR text: what the device reads);   #frames   "Frame 3 of 8"
//   #work[data-layout]         where the words sit: beside | under the code (step 1) or the camera's picture (step 2), as the panel's room suits;
//                              [data-compact] 1 | 2  the words are shortened (1: no hint about the device, 2: only the step to do) when the page still scrolls
//   #qr[data-side]             the code's side in CSS pixels, never over what the panel's room allows;   #fit-note[data-limit]   height | width: the
//                              panel is too small for a code a device can read ("Make the window taller to show the whole code"), shown only then
//   #series[data-index, data-count]   "2 of 5" when the request is one of a series
//   #progress[data-progress]   the share of the signed code read, 0 to 1;   #notice[data-kind]   why a code was not taken
//   #message[data-encoding]   the message to read when the device cannot show it (BIP-322), in #message-text, with #message-note
//   buttons: #signed (step 1 to 2)  #back  #retry-camera  #refused  [data-density=<bytes>] (the size of the code)
//   #split-note, #split   beside #refused while a series' one code is on show (step 1): "Show them one at a time"

import { drawQr, qrMatrix } from './qr-canvas.js'
import { el, setText } from './dom.js'
import { DENSITIES, FRAME_MS, readableMessage, seriesWords } from './panel-model.js'
import { createRing } from './ring.js'
import { CODE, PICTURE, fitBox } from './room.js'

export const WAITING = 'After you confirm, scan the code with your device.'
const STEP_SHOW = 'Scan with your device'
const STEP_SCAN = 'Show the signed code to your camera'
const DEVICE_HINT = 'If your device refused or showed an error, its own screen says why. Press "My device refused this" to end the request.'
export const SPLIT_BUTTON = 'Show them one at a time'
export const SPLIT_NOTE = 'This code holds several transactions. If your device cannot read it, show them one at a time, each in a code of its own.'
const MESSAGE_NOTE = 'Your device cannot show this message: it shows a transaction of no value that stands for it. Read the message here, and approve on the device only if it is right.'
const SENT = 'Got it. Checking the signature.'
export const TOO_SMALL = Object.freeze({ height: 'Make the window taller to show the whole code', width: 'Make the window wider to show the whole code' })
const ENDINGS = { cancelled: 'This request was cancelled.', rejected: 'You said no on your device. Nothing was signed.', split: 'Showing the codes one at a time.' }

const setShown = (node, on) => {
  if (on) node.removeAttribute('hidden')
  else node.setAttribute('hidden', '')
}

/**
 * @param {{ root: HTMLElement, flow: ReturnType<typeof import('./panel-model.js').createSigningFlow>, scanner: ReturnType<typeof import('./scanner.js').createScanner>, room: ReturnType<typeof import('./room.js').browserRoom>, every?: (work: () => void, ms: number) => unknown, stopEvery?: (timer: unknown) => void }} deps
 */
export function mountSigning ({ root, flow, scanner, room, every = (work, ms) => setInterval(work, ms), stopEvery = (timer) => { clearInterval(timer) } }) {
  const button = (id, text, onClick, extra = '') => el('button', { id, type: 'button', class: `btn${extra}`, text, on: { click: onClick } })
  const canvas = el('canvas', { id: 'qr', role: 'img', 'aria-label': 'Animated QR code: scan it with your device' })
  const ring = createRing()
  const waiting = el('p', { id: 'waiting', text: WAITING })
  const series = el('p', { id: 'series' })
  const stepShow = el('li', { 'data-step': '1' }, el('span', { class: 'n', text: '1' }), el('span', { text: STEP_SHOW }))
  const stepScan = el('li', { 'data-step': '2' }, el('span', { class: 'n', text: '2' }), el('span', { text: STEP_SCAN }))
  const steps = el('ol', { id: 'steps' }, stepShow, stepScan)
  const messageTitle = el('p', { id: 'message-title', class: 'dim' })
  const messageText = el('pre', { id: 'message-text', tabindex: 0, 'aria-label': 'The message to sign' })
  const messageBox = el('div', { id: 'message' }, messageTitle, messageText, el('p', { id: 'message-note', class: 'dim', text: MESSAGE_NOTE }))
  const frames = el('p', { id: 'frames', class: 'dim' })
  const sizes = DENSITIES.map((size) => el('button', { type: 'button', class: 'btn small', 'data-density': size.fragment, text: size.name, on: { click: () => { flow.setDensity(size.fragment) } } }))
  const density = el('div', { id: 'density', class: 'row', role: 'group', 'aria-label': 'Size of the code: smaller codes are easier for a camera that struggles, larger ones take fewer frames' }, sizes)
  const showControls = el('div', { id: 'show-controls' }, frames, density, button('signed', 'Read the signed code', () => { flow.showSigned() }, ' primary'))
  const notice = el('p', { id: 'notice', role: 'status', class: 'problem' })
  const retry = button('retry-camera', 'Try the camera again', () => { flow.retryCamera() })
  const scanControls = el('div', { id: 'scan-controls' }, ring.node, notice, el('p', { class: 'dim hint', text: DEVICE_HINT }),
    el('div', { class: 'row' }, button('back', 'Back to the code', () => { flow.back() }), retry))
  const refused = button('refused', 'My device refused this', () => { flow.refuse() }, ' small')
  const split = button('split', SPLIT_BUTTON, () => { flow.split() }, ' small')
  split.setAttribute('aria-describedby', 'split-note')
  const splitNote = el('p', { id: 'split-note', class: 'dim', text: SPLIT_NOTE })
  const ways = el('div', { id: 'ways-out', class: 'row' }, split, refused)
  const sent = el('p', { id: 'sent', role: 'status', text: SENT })
  const ended = el('p', { id: 'ended', role: 'status' })
  const fitNote = el('p', { id: 'fit-note', role: 'status' })
  const qrBox = el('div', { id: 'qr-box', class: 'media' }, canvas)
  const cameraBox = el('div', { id: 'camera-box', class: 'media' }, scanner.video)
  const column = el('div', { id: 'words', class: 'side' }, fitNote, series, steps, messageBox, showControls, scanControls, sent, ended, splitNote, ways)
  const work = el('div', { id: 'work', class: 'stage' }, qrBox, cameraBox, column)
  root.replaceChildren(waiting, work)

  let timer
  let step = 'waiting'
  /** The frame on show, and the key of the one drawn (its text, the room it was drawn for and the pixel ratio). */
  let shown = null
  let drawnKey = ''
  /** What the panel's room gives the box now: `fitBox`'s answer and the box it is for, or null when no box is on show. */
  let fit = null

  /**
   * Says, in the words' place, that the panel has too little room for a code a device can read. The code is still drawn, at the room it
   * has: a camera that is good enough may read it. (A code never holds more than 185 modules a side, so under the floor is also the only
   * room a code cannot be drawn whole in.)
   */
  function showFitNote () {
    const small = fit !== null && fit.kind === CODE && fit.short
    setShown(fitNote, small)
    if (small) {
      fitNote.setAttribute('data-limit', fit.limit)
      setText(fitNote, TOO_SMALL[fit.limit])
    }
  }

  function paint () {
    if (shown === null || fit === null || fit.kind !== CODE) return
    const ratio = room.pixelRatio()
    const key = `${shown.text}|${String(fit.width)}|${String(ratio)}`
    if (key === drawnKey) return
    canvas.setAttribute('data-side', String(drawQr(canvas, qrMatrix(shown.text), ratio, fit.width)))
    drawnKey = key
  }

  /** Leaves out what the words can do without, a step at a time, while the page still scrolls: first the hint about the device, then the steps that are not the one to do. */
  function compact () {
    for (const level of ['1', '2']) {
      if (!room.overflows()) return
      work.setAttribute('data-compact', level)
    }
  }

  /**
   * Sizes the box on show to the panel's room and puts the words beside it or under it. The words are measured laid out under the box
   * with everything in them (the note about the room is left out, so that it never decides its own showing), then the layout is the one
   * `fitBox` picks; if the page still scrolls, the words are shortened.
   */
  function refit () {
    const kind = step === 'show' ? CODE : step === 'scan' ? PICTURE : null
    if (kind === null) {
      fit = null
      work.removeAttribute('data-compact')
      showFitNote()
      return
    }
    const viewport = room.viewport()
    if (!(viewport.width > 0 && viewport.height > 0)) return
    setShown(fitNote, false)
    work.removeAttribute('data-compact')
    work.setAttribute('data-layout', 'under')
    const found = fitBox(viewport, kind, Math.ceil(room.heightOf(column)))
    work.setAttribute('data-layout', found.layout)
    fit = { ...found, kind }
    const box = kind === CODE ? qrBox : cameraBox
    box.style.width = `${String(found.width)}px`
    box.style.height = `${String(found.height)}px`
    if (timer !== undefined) paint()
    showFitNote()
    compact()
  }

  function drawFrame (frame) {
    if (frame === null) return
    shown = frame
    paint()
    canvas.setAttribute('data-frame', String(frame.n))
    canvas.setAttribute('data-text', frame.text)
    setText(frames, frame.partCount === 1 ? '1 frame, shown still' : `Frame ${String(frame.index)} of ${String(frame.partCount)}`)
  }
  const tick = () => { drawFrame(flow.nextFrame()) }

  function animate (on) {
    if (on && timer === undefined) {
      tick()
      timer = every(tick, FRAME_MS)
    } else if (!on && timer !== undefined) {
      stopEvery(timer)
      timer = undefined
    }
  }

  function update (state) {
    step = state.step
    root.setAttribute('data-step', step)
    root.setAttribute('data-camera', state.camera)
    setShown(waiting, step === 'waiting')
    setShown(work, step !== 'waiting')

    const label = seriesWords(state.position)
    setShown(series, label !== null)
    if (label !== null) {
      series.setAttribute('data-index', String(state.position.index))
      series.setAttribute('data-count', String(state.position.count))
      setText(series, label)
    }
    setShown(steps, step === 'show' || step === 'scan' || step === 'sent')
    stepShow.setAttribute('class', step === 'show' ? 'active' : 'done')
    stepScan.setAttribute('class', step === 'show' ? 'todo' : step === 'scan' ? 'active' : 'done')
    stepShow.setAttribute('aria-current', step === 'show' ? 'step' : 'false')
    stepScan.setAttribute('aria-current', step === 'scan' ? 'step' : 'false')

    setShown(messageBox, step === 'show' && state.message !== null)
    if (state.message !== null) {
      const { bytes, encoding, text } = state.message
      messageBox.setAttribute('data-encoding', encoding)
      setText(messageTitle, `Message to sign${encoding === 'hex' ? ', as hex' : ''} (${String(bytes)} ${bytes === 1 ? 'byte' : 'bytes'})`)
      setText(messageText, readableMessage(text))
    }

    setShown(qrBox, step === 'show')
    setShown(cameraBox, step === 'scan')
    setShown(scanner.video, state.camera !== 'problem')
    setShown(showControls, step === 'show')
    setShown(scanControls, step === 'scan')
    setShown(retry, state.camera === 'problem')
    setShown(ring.node, step === 'scan' && state.camera !== 'problem')
    setShown(ways, step === 'show' || step === 'scan')
    setShown(refused, step === 'show' || step === 'scan')
    setShown(split, step === 'show' && state.canSplit)
    setShown(splitNote, step === 'show' && state.canSplit)
    setShown(sent, step === 'sent')
    setShown(ended, step === 'ended')
    for (const size of sizes) size.setAttribute('aria-pressed', String(Number(size.getAttribute('data-density')) === state.fragment))

    // The camera's own problem is shown first; otherwise the reason a code was not taken.
    const words = state.problem === null ? state.notice : { kind: state.problem.kind, text: state.problem.text }
    setShown(notice, words !== null)
    notice.setAttribute('data-kind', words?.kind ?? '')
    setText(notice, words?.text ?? '')
    setText(ended, ENDINGS[state.ending] ?? '')

    refit()
    animate(step === 'show')
    if (step === 'scan' && state.camera === 'starting') void scanner.start()
    else if (step !== 'scan') scanner.stop()
  }

  flow.subscribe((state, kind) => {
    if (kind === 'progress') ring.set(state.progress)
    else {
      ring.set(state.progress)
      update(state)
    }
  })
  room.onResize(refit)
  update(flow.state())
  return { update, animate }
}
