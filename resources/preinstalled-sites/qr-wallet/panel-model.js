// The signing panel's steps, with no page in it, so that Node runs every transition.
//
//   waiting   no request yet: the person has not confirmed (the host asks only after Confirm)
//   show      step 1: the animated code the device scans, at a size the person may change
//   scan      step 2: the camera reads the code the device shows back, with the share of it read
//   sent      the parts are with the host, which is checking the signature
//   ended     the request is over: cancelled, rejected on the device, a code the panel cannot show, or a series' one code the person
//             asked to have one at a time (the next request, the first of them, follows from the host)
//
// The flow never signs and never decides: it shows what the host asked and hands back what the camera read. Cancel is the sheet's.

import { shownCbor } from './account/device.js'
import { createDecoder, TOO_LARGE } from './account/ur-codec.js'

/** Sizes of a code's fragments, in bytes: smaller ones for a camera that struggles, larger ones for fewer frames. Every part stays within 1536 characters. */
export const DENSITIES = Object.freeze([
  Object.freeze({ fragment: 100, name: 'Smaller codes' }),
  Object.freeze({ fragment: 200, name: 'Normal' }),
  Object.freeze({ fragment: 400, name: 'Larger codes' }),
  Object.freeze({ fragment: 700, name: 'Largest codes' })
])
export const DEFAULT_FRAGMENT = 200
/** How long a frame stays on screen: about five a second. */
export const FRAME_MS = 200
/** The most distinct parts kept for the host; a code is at most 1024 parts, and mixed parts come beside them. */
const MAX_HEARD = 4096

/** The size of `DENSITIES` nearest to `size`. */
export const nearestFragment = (size) => DENSITIES.reduce((best, step) => (Math.abs(step.fragment - size) < Math.abs(best.fragment - size) ? step : best)).fragment

/**
 * A message as the person reads it when the device cannot show it: the text itself, with every character that draws nothing or changes
 * how the text runs (controls, zero-width characters, text-direction marks) spelled out as `<U+202E>`, so that what is read is what is signed.
 * @param {string} text
 */
export const readableMessage = (text) => text.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u00ad\u061c\u180e\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff\ufff9-\ufffb]/gu, (mark) => `<U+${mark.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}>`)

const percent = (progress) => Math.floor(Math.min(1, Math.max(0, progress)) * 100)
/** "37% read": never 100 until the code is whole. */
export const readWords = (progress) => `${String(percent(progress))}% read`
/** "2 of 5" for a request that is one of a series, or null. */
export const seriesWords = (position) => (position === null || position === undefined ? null : `${String(position.index)} of ${String(position.count)}`)

/**
 * @typedef {{ text: string, encoding: 'utf8' | 'hex', bytes: number }} MessageToRead
 * @typedef {{ kind: string, text: string, detail: string }} CameraProblem
 * @typedef {{ kind: string, text: string }} Notice
 * @typedef {{ index: number, count: number }} Position
 * @typedef {{ text: string, n: number, index: number, partCount: number }} Frame
 * @typedef {{ step: 'waiting' | 'show' | 'scan' | 'sent' | 'ended', id: string | null, urType: string | null, position: Position | null, message: MessageToRead | null, accept: string[], canSplit: boolean, fragment: number, partCount: number, frame: Frame | null, camera: 'off' | 'starting' | 'on' | 'problem', problem: CameraProblem | null, progress: number, notice: Notice | null, ending: 'cancelled' | 'rejected' | 'answered' | 'split' | null }} SigningState
 */

/**
 * @param {{ link: { scanned: (id: string, parts: string[]) => void, rejected: (id: string) => void, split: (id: string) => void, note: (reason: string, detail: string) => void, bye: () => void }, makeShown?: typeof shownCbor, makeDecoder?: typeof createDecoder }} deps
 */
export function createSigningFlow ({ link, makeShown = shownCbor, makeDecoder = createDecoder }) {
  const listeners = new Set()
  /** @type {SigningState} */
  let state = { step: 'waiting', id: null, urType: null, position: null, message: null, accept: [], canSplit: false, fragment: DEFAULT_FRAGMENT, partCount: 0, frame: null, camera: 'off', problem: null, progress: 0, notice: null, ending: null }
  /** The size the person picked, which the next request of a series keeps. */
  let chosen = null
  let shown = null
  let drawn = 0
  let decoder = null
  let heard = []
  let heardSet = new Set()

  const emit = (kind) => {
    const snapshot = Object.freeze({ ...state })
    for (const listener of [...listeners]) listener(snapshot, kind)
  }
  const set = (changes, kind = 'structure') => {
    state = { ...state, ...changes }
    emit(kind)
  }
  const notice = (next) => {
    if (next === null && state.notice === null) return
    if (next !== null && state.notice?.kind === next.kind && state.notice.text === next.text) return
    set({ notice: next })
  }

  /** The code at `fragment`, or at the nearest size that works. */
  const build = (urType, cbor, fragment) => {
    for (const size of new Set([fragment, DEFAULT_FRAGMENT, 100])) {
      try {
        return { code: makeShown(urType, cbor, { fragmentSize: size }), fragment: size }
      } catch {
        // A size this request does not fit at: the next one.
      }
    }
    return null
  }

  return {
    state: () => Object.freeze({ ...state }),
    /** `listener(state, kind)` after every change; `kind` is `progress` when only the share read moved, else `structure`; a frame drawn is no change. Returns the unsubscribe. */
    subscribe (listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },

    /** The host asks for a signature: the step 1 code. The same request again (a panel that said hello twice) changes nothing. */
    request (message) {
      if (message.id === state.id && state.step !== 'waiting') return
      decoder = null
      heard = []
      heardSet = new Set()
      drawn = 0
      const built = build(message.urType, message.cbor, chosen ?? nearestFragment(message.fragmentSize))
      const base = { id: message.id, urType: message.urType, position: message.position ?? null, message: message.message ?? null, accept: message.accept, canSplit: message.canSplit === true, frame: null, camera: 'off', problem: null, progress: 0, ending: null }
      if (built === null) {
        shown = null
        link.note('request-code', message.urType)
        set({ ...base, step: 'ended', partCount: 0, notice: { kind: 'too-large', text: TOO_LARGE } })
        return
      }
      shown = built.code
      set({ ...base, step: 'show', fragment: built.fragment, partCount: shown.partCount, notice: null })
    },

    /** The next frame of the animation: the parts in order, then the mixed parts after them. Null when there is no code on show. */
    nextFrame () {
      if (state.step !== 'show' || shown === null) return null
      drawn += 1
      state = { ...state, frame: Object.freeze({ text: shown.nextPart(), n: drawn, index: ((drawn - 1) % shown.partCount) + 1, partCount: shown.partCount }) }
      return state.frame
    },

    /** The person picks a size. Returns false when the request does not fit at it, and nothing changes. */
    setDensity (fragment) {
      if (state.step !== 'show' || state.urType === null || shown === null || !DENSITIES.some((step) => step.fragment === fragment)) return false
      const built = build(state.urType, shown.cbor, fragment)
      if (built === null || built.fragment !== fragment) {
        notice({ kind: 'density', text: 'This request does not fit as a code at that size.' })
        return false
      }
      shown = built.code
      chosen = fragment
      drawn = 0
      set({ fragment, partCount: shown.partCount, frame: null, notice: null })
      return true
    },

    /** The device has signed and shows its code: step 2. */
    showSigned () {
      if (state.step !== 'show') return false
      decoder = makeDecoder({ accept: state.accept })
      heard = []
      heardSet = new Set()
      set({ step: 'scan', camera: 'starting', problem: null, progress: 0, notice: null })
      return true
    },

    /** Back to the code for the device. */
    back () {
      if (state.step !== 'scan') return false
      decoder = null
      set({ step: 'show', camera: 'off', problem: null, progress: 0, notice: null })
      return true
    },

    /**
     * What the camera is doing: `starting`, `on`, or `problem` with its words.
     * @param {SigningState['camera']} camera
     * @param {CameraProblem | null} [problem]
     */
    cameraChanged (camera, problem = null) {
      if (state.step !== 'scan' || (camera !== 'problem' && camera === state.camera)) return
      if (camera === 'problem') link.note(`camera-${problem?.kind ?? 'failed'}`, problem?.detail ?? '')
      set({ camera, problem: camera === 'problem' ? problem : null })
    },

    /** Tries the camera again after a problem. */
    retryCamera () {
      if (state.step !== 'scan' || state.camera !== 'problem') return false
      set({ camera: 'starting', problem: null })
      return true
    },

    /** One QR text the camera read. */
    scanned (text) {
      if (state.step !== 'scan' || decoder === null || typeof text !== 'string') return
      const read = decoder.receive(text)
      if (read.error !== undefined) {
        notice({ kind: read.error.code, text: read.error.message })
        return
      }
      if (read.ignored === true) return
      const part = text.trim()
      if (!heardSet.has(part) && heard.length < MAX_HEARD) {
        heardSet.add(part)
        heard.push(part)
      }
      if (read.complete) {
        link.scanned(state.id, [...heard])
        decoder = null
        set({ step: 'sent', camera: 'off', problem: null, progress: 1, notice: null })
        return
      }
      if (state.notice !== null) set({ notice: null })
      if (read.progress !== state.progress) set({ progress: read.progress }, 'progress')
    },

    /** The person's no, on the device: the host answers the request as rejected. */
    refuse () {
      if (state.step !== 'show' && state.step !== 'scan') return false
      link.rejected(state.id)
      decoder = null
      set({ step: 'ended', camera: 'off', problem: null, ending: 'rejected', notice: null })
      return true
    },

    /**
     * The person asks for the requests of the code on show one at a time, which a request that holds several offers (a swap's one code): the host ends
     * this one and shows the first of them by itself. False when the code on show is not one that offers it, or nothing is on show.
     */
    split () {
      if (state.step !== 'show' || !state.canSplit) return false
      link.split(state.id)
      decoder = null
      set({ step: 'ended', camera: 'off', problem: null, canSplit: false, ending: 'split', notice: null })
      return true
    },

    /** The host says the request is over. */
    ended (message) {
      if (message.id !== state.id) return
      decoder = null
      if (message.reason === 'answered') {
        if (state.step !== 'sent') set({ step: 'sent', camera: 'off', problem: null, notice: null })
        return
      }
      set({ step: 'ended', camera: 'off', problem: null, ending: message.reason, notice: null })
    },

    /** The panel is closing. */
    close () {
      decoder = null
      link.bye()
      if (state.step !== 'ended') set({ step: 'ended', camera: 'off', problem: null, ending: state.ending ?? 'cancelled' })
    }
  }
}
