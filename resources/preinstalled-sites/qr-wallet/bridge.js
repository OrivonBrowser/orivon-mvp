// The words between the host and the panel, over one BroadcastChannel: the host and the panel are one origin in one session, so the
// channel is theirs alone. Every message carries the version and, for a request, its id; what arrives is read again here and
// anything of another shape is dropped, because the channel is not a place anything is trusted from.
//
//   host to panel   request   the code to show the device (its UR type and CBOR, so the panel can show it at the size the person
//                             picks), the types an answer may have, "2 of 5" when it is one of a series, and the message to
//                             read when the device cannot show it (BIP-322)
//                   ended     the request is over: answered, cancelled, rejected or split
//   panel to host   hello     a panel is here (the host sends the open request again, for a panel that came late), and bye
//                   scanned   the parts of the signed code the camera read
//                   rejected  the person's no, on the device
//                   split     the person asks for the several requests of one code (a swap's batch) one code at a time, which only
//                             a request that offered it (`canSplit`) may be answered with
//                   note      why something failed in the panel (the camera), for the problem report
//
// The host's side is a `device` (device.js): `exchange` shows a code and waits, with no clock, for the person, the page or the browser.

import { MAX_ANSWER_PARTS, SPLIT } from './account/device.js'
import { MAX_PART_CHARS, MAX_SHOWN_CBOR, READ_TYPES } from './account/ur-codec.js'

export const CHANNEL = 'qr-wallet'
const VERSION = 1
const MAX_ID = 64
const MAX_NOTE = 200
const MAX_SERIES = 64
/** The longest message a request carries (the browser's own limit), and the longest text of it: as hex it is two characters a byte. */
const MAX_MESSAGE_BYTES = 65_536
const MAX_MESSAGE_CHARS = 2 * MAX_MESSAGE_BYTES
const NAME = /^[a-z0-9-]{1,64}$/

/** The UR types an answer to each request may have: the signers answer a request of one type with a message of another. */
const ANSWERS = Object.freeze({
  'eth-sign-request': ['eth-signature'],
  'eth-batch-sign-request': ['eth-batch-signature'],
  'crypto-psbt': ['crypto-psbt'],
  'btc-sign-request': ['btc-signature']
})
const ANY_ANSWER = Object.freeze([...new Set(Object.values(ANSWERS).flat())])
const READABLE = new Set(Object.values(READ_TYPES))
const ENDINGS = new Set(['answered', 'cancelled', 'rejected', SPLIT])

/** What the camera may read back for a request of this UR type. */
export const acceptFor = (urType) => (Object.hasOwn(ANSWERS, urType) ? ANSWERS[urType] : ANY_ANSWER)

const isId = (value) => typeof value === 'string' && value.length > 0 && value.length <= MAX_ID
const isCount = (value) => Number.isSafeInteger(value) && value >= 1 && value <= MAX_SERIES

function readPosition (value) {
  if (value === undefined) return { ok: true, position: undefined }
  if (typeof value !== 'object' || value === null || !isCount(value.index) || !isCount(value.count) || value.index > value.count) return { ok: false }
  return { ok: true, position: { index: value.index, count: value.count } }
}

/**
 * A message to read, as the text the panel shows: its own text when it is UTF-8, its hex when it is not.
 * @param {Uint8Array} bytes
 * @returns {{ text: string, encoding: 'utf8' | 'hex', bytes: number }}
 */
export function messageText (bytes) {
  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(bytes), encoding: 'utf8', bytes: bytes.length }
  } catch {
    return { text: Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join(''), encoding: 'hex', bytes: bytes.length }
  }
}

function readMessage (value) {
  if (value === undefined) return { ok: true, message: undefined }
  if (typeof value !== 'object' || value === null || typeof value.text !== 'string' || value.text.length > MAX_MESSAGE_CHARS) return { ok: false }
  if (value.encoding !== 'utf8' && value.encoding !== 'hex') return { ok: false }
  if (!Number.isSafeInteger(value.bytes) || value.bytes < 0 || value.bytes > MAX_MESSAGE_BYTES) return { ok: false }
  return { ok: true, message: { text: value.text, encoding: value.encoding, bytes: value.bytes } }
}

/**
 * What the panel is sent for a code the host shows.
 * @param {{ id: string, shown: { type: string, cbor: Uint8Array, fragmentSize: number }, position?: { index: number, count: number }, message?: Uint8Array, canSplit?: boolean }} input
 * `message` is what the person must read because the device cannot show it; `canSplit` says the code holds several requests that may be shown one at a time instead.
 */
export function requestMessage ({ id, shown, position, message, canSplit }) {
  return {
    v: VERSION,
    type: 'request',
    id,
    urType: shown.type,
    cbor: Uint8Array.from(shown.cbor),
    fragmentSize: shown.fragmentSize,
    accept: [...acceptFor(shown.type)],
    ...(position === undefined ? {} : { position: { index: position.index, count: position.count } }),
    ...(message instanceof Uint8Array && message.length <= MAX_MESSAGE_BYTES ? { message: messageText(message) } : {}),
    ...(canSplit === true ? { canSplit: true } : {})
  }
}

/** A message of the host, read; null for anything that is not one. */
export function readFromHost (data) {
  if (typeof data !== 'object' || data === null || data.v !== VERSION || !isId(data.id)) return null
  if (data.type === 'ended') return ENDINGS.has(data.reason) ? { type: 'ended', id: data.id, reason: data.reason } : null
  if (data.type !== 'request') return null
  const { cbor, accept, fragmentSize } = data
  if (typeof data.urType !== 'string' || !NAME.test(data.urType)) return null
  if (!(cbor instanceof Uint8Array) || cbor.length === 0 || cbor.length > MAX_SHOWN_CBOR) return null
  if (!Array.isArray(accept) || accept.length === 0 || accept.length > 8 || !accept.every((type) => READABLE.has(type))) return null
  if (!Number.isInteger(fragmentSize) || fragmentSize < 10 || fragmentSize > 4000) return null
  const series = readPosition(data.position)
  const read = readMessage(data.message)
  if (!series.ok || !read.ok || (data.canSplit !== undefined && typeof data.canSplit !== 'boolean')) return null
  return { type: 'request', id: data.id, urType: data.urType, cbor: Uint8Array.from(cbor), fragmentSize, accept: [...accept], position: series.position, message: read.message, ...(data.canSplit === true ? { canSplit: true } : {}) }
}

/** A message of a panel, read; null for anything that is not one. */
export function readFromPanel (data) {
  if (typeof data !== 'object' || data === null || data.v !== VERSION) return null
  switch (data.type) {
    case 'hello':
    case 'bye':
      return isId(data.panel) ? { type: data.type, panel: data.panel } : null
    case 'rejected':
    case 'split':
      return isId(data.id) ? { type: data.type, id: data.id } : null
    case 'scanned':
      if (!isId(data.id) || !Array.isArray(data.parts) || data.parts.length === 0 || data.parts.length > MAX_ANSWER_PARTS) return null
      return data.parts.every((part) => typeof part === 'string' && part.length > 0 && part.length <= MAX_PART_CHARS) ? { type: 'scanned', id: data.id, parts: [...data.parts] } : null
    case 'note':
      return typeof data.reason === 'string' && NAME.test(data.reason) && typeof data.detail === 'string' ? { type: 'note', reason: data.reason, detail: data.detail.slice(0, MAX_NOTE) } : null
    default:
      return null
  }
}

const newId = () => globalThis.crypto.randomUUID()
const abortReason = (signal) => signal.reason ?? new DOMException('The request was cancelled', 'AbortError')

/**
 * The host's end: a `device` that shows each code through the panel, and the panels that have said hello.
 * @param {{ channel: { postMessage: (message: unknown) => void, onmessage: unknown, close?: () => void }, note?: (reason: string, detail: string) => void, newId?: () => string }} deps
 * `note(reason, detail)` is the problem report's hook: it is told what the panel could not do and when no panel was there.
 */
export function createHostBridge ({ channel, note = () => {}, newId: makeId = newId }) {
  const panels = new Set()
  /** @type {null | { id: string, message: object, settle: (result: object, ending: string) => void }} */
  let open = null

  const say = (message) => { channel.postMessage({ v: VERSION, ...message }) }
  channel.onmessage = (event) => {
    const message = readFromPanel(event?.data)
    if (message === null) return
    switch (message.type) {
      case 'hello':
        panels.add(message.panel)
        if (open !== null) channel.postMessage(open.message)
        break
      case 'bye':
        panels.delete(message.panel)
        break
      case 'scanned':
        if (open?.id === message.id) open.settle({ ok: true, parts: message.parts }, 'answered')
        break
      case 'rejected':
        if (open?.id === message.id) open.settle({ ok: false, reason: 'rejected' }, 'rejected')
        break
      case 'split':
        if (open?.id !== message.id) break
        if (open.message.canSplit === true) open.settle({ ok: false, reason: SPLIT }, SPLIT)
        else note('split-not-offered', 'the panel asked for one code at a time for a request that does not offer it')
        break
      case 'note':
        note(`panel-${message.reason}`, message.detail)
        break
    }
  }

  /** @type {import('./account/device.js').Device} */
  const device = {
    exchange (shown, { signal, position, message: toRead, canSplit } = {}) {
      if (open !== null) {
        note('busy', 'a second code was asked while one is open')
        return Promise.resolve({ ok: false, reason: 'busy' })
      }
      if (signal?.aborted === true) return Promise.reject(abortReason(signal))
      const id = makeId()
      const message = requestMessage({ id, shown, ...(position === undefined ? {} : { position }), ...(toRead === undefined ? {} : { message: toRead }), ...(canSplit === true ? { canSplit } : {}) })
      return new Promise((resolve, reject) => {
        const finish = (ending) => {
          if (open?.id !== id) return false
          open = null
          signal?.removeEventListener('abort', onAbort)
          say({ type: 'ended', id, reason: ending })
          return true
        }
        const onAbort = () => { if (finish('cancelled')) reject(abortReason(signal)) }
        open = { id, message, settle: (result, ending) => { if (finish(ending)) resolve(result) } }
        signal?.addEventListener('abort', onAbort, { once: true })
        if (panels.size === 0) note('no-panel', 'no panel has said hello to the host')
        channel.postMessage(message)
      })
    }
  }

  return {
    device,
    /** What a spec or a problem report can read: how many panels are here and which request is open. */
    state: () => ({ panels: panels.size, open: open?.id ?? null }),
    /** The page is leaving: the request is dropped and the panel told. */
    close () {
      if (open !== null) open.settle({ ok: false, reason: 'cancelled' }, 'cancelled')
      channel.close?.()
    }
  }
}

/**
 * The panel's end.
 * @param {{ channel: { postMessage: (message: unknown) => void, onmessage: unknown }, panel?: string, onRequest: (message: object) => void, onEnded: (message: object) => void }} deps
 */
export function createPanelLink ({ channel, panel = newId(), onRequest, onEnded }) {
  channel.onmessage = (event) => {
    const message = readFromHost(event?.data)
    if (message === null) return
    if (message.type === 'request') onRequest(message)
    else onEnded(message)
  }
  const say = (message) => { channel.postMessage({ v: VERSION, ...message }) }
  return {
    panel,
    hello: () => { say({ type: 'hello', panel }) },
    bye: () => { say({ type: 'bye', panel }) },
    scanned: (id, parts) => { say({ type: 'scanned', id, parts }) },
    rejected: (id) => { say({ type: 'rejected', id }) },
    split: (id) => { say({ type: 'split', id }) },
    note: (reason, detail) => { say({ type: 'note', reason, detail: String(detail ?? '').slice(0, MAX_NOTE) }) }
  }
}
