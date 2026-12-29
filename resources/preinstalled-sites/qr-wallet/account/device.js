// The device, as the host sees it. The host never draws a code or reads a camera: it hands a `device` the code to show, and takes back
// the parts of the code the person showed in return. The panel (through the bridge) is the device in the browser, a software signer is
// the device in the tests; nothing in the host depends on which. There is no time limit anywhere in this exchange: the person, the page
// or the browser ends the wait, and an `AbortSignal` says so.

import { UR, UREncoder, Buffer } from '../vendor/ur.js'
import { createDecoder, encodeUR } from './ur-codec.js'

/** The longest text of one part the device accepts. */
export const MAX_PART_CHARS = 1536
/** The most parts the host will read from one answer: a code of 256 parts at most is shown to the device, and the camera repeats some. */
export const MAX_ANSWER_PARTS = 8192
/**
 * What `exchange` ends with when the person asks, on a code that offered it, for the requests it holds one code at a time instead: the code
 * on show is over, and the caller shows each request by itself.
 */
export const SPLIT = 'split'

/**
 * @typedef {object} ShownCode a code to show to the device, at one fragment size
 * @property {string} type the UR type, `eth-sign-request`
 * @property {Uint8Array} cbor the request's CBOR, from which a code at another fragment size is made with `shownCbor`
 * @property {number} fragmentSize
 * @property {number} partCount the parts that carry the whole code
 * @property {readonly string[]} parts those parts, in order
 * @property {() => string} nextPart a stream that starts at the first part and goes on after the last with the fountain code's mixed parts: what an animated code shows
 */

/**
 * @typedef {{ ok: true, parts: readonly string[] } | { ok: false, reason: 'rejected' | 'split' }} Exchanged
 * @typedef {object} Device
 * @property {(shown: ShownCode, options?: { signal?: AbortSignal, position?: { index: number, count: number }, message?: Uint8Array, canSplit?: boolean }) => Promise<Exchanged>} exchange
 * Shows `shown` to the device and resolves with the text of every part of the code the person showed back (in any order, repeats
 * included), or `rejected` when the person said no. It never resolves by itself with nothing: a device that shows an error leaves the wait to the person.
 * With `canSplit` the person may also answer `split`: the code is one for several requests, and they are to be shown one at a time.
 */

/**
 * A code for the device from CBOR and a UR type, at one fragment size: the parts of a multipart UR a device accepts (at most 14 KiB of
 * CBOR in 256 parts, no part over 1536 characters). A request over the limits throws a `UrError` of code `too-large`.
 * @param {string} type
 * @param {Uint8Array} cbor
 * @param {{ fragmentSize?: number }} [options]
 * @returns {ShownCode}
 */
export function shownCbor (type, cbor, options = {}) {
  const bytes = Buffer.from(cbor)
  const item = {
    toCBOR: () => bytes,
    toUREncoder: (fragmentSize) => new UREncoder(new UR(bytes, type), fragmentSize),
    getRegistryType: () => ({ getType: () => type })
  }
  return shown(item, options)
}

/** A code for the device from a registry item, as `shownCbor` makes one from its CBOR. */
export function shownCode (item, options = {}) {
  return shown(item, options)
}

function shown (item, options) {
  const counted = encodeUR(item, options)
  const parts = Array.from({ length: counted.partCount }, () => counted.nextPart())
  if (parts.some((part) => part.length > MAX_PART_CHARS)) throw new RangeError('a fragment of this size is more than the device reads in one part')
  const stream = encodeUR(item, options)
  return Object.freeze({ type: counted.type, cbor: Uint8Array.from(item.toCBOR()), fragmentSize: options.fragmentSize ?? 200, partCount: counted.partCount, parts: Object.freeze(parts), nextPart: stream.nextPart })
}

/**
 * The CBOR of the one code the parts a device gave make up, or null when they do not make one of a type in `accept`. A part that cannot
 * be read is skipped (a camera reads a garbled frame now and then); a code that is not complete is no answer.
 * @param {unknown} parts
 * @param {readonly string[]} accept the UR types the step expects
 * @returns {{ type: string, cbor: Uint8Array } | null}
 */
export function readAnswer (parts, accept) {
  if (!Array.isArray(parts) || parts.length === 0 || parts.length > MAX_ANSWER_PARTS) return null
  const decoder = createDecoder({ accept })
  for (const part of parts) {
    if (typeof part !== 'string') return null
    const state = decoder.receive(part)
    if (state.complete) return { type: state.type, cbor: state.cbor }
  }
  return null
}
