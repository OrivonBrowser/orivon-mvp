// The round trip with the device for one registry item, over `device.js`: the item is shown at one fragment size, and the answer is read
// with the host's own decoder, so what the host accepts is one place's rule. Every way the round trip can fail is a refusal with a `detail`
// word that a problem report can carry; nothing here has a time limit, because the person, the page or the browser ends the wait. A wait the
// browser ends (its signal aborts: the person's Cancel, or the page leaving) is `cancelled`, the one place that tells it from a device that broke.

import { readAnswer, shownCode, SPLIT } from './device.js'
import { UrError } from './ur-codec.js'

const failed = (detail) => ({ ok: false, reason: 'failed', detail })
const cancelled = (detail) => ({ ok: false, reason: 'cancelled', detail })

/**
 * Shows `item` to the device and reads its answer.
 * @param {import('./device.js').Device} device
 * @param {{ item: { toCBOR: () => Uint8Array }, accept: string[], signal?: AbortSignal, fragmentSize?: number, position?: { index: number, count: number }, message?: Uint8Array, canSplit?: boolean }} ask
 * `accept` are the UR names an answer may have; `position` is the request's place in a series and `message` what the person must read because the device cannot show it, both for the panel;
 * `canSplit` lets the person end a code that holds several requests and ask for them one at a time, which is the refusal `split`
 * @returns {Promise<{ ok: true, type: string, cbor: Uint8Array } | { ok: false, reason: 'rejected' | 'failed' | 'payload-too-large' | 'split' | 'cancelled', detail: string }>}
 * `cancelled` is the end the browser chose, whose `detail` is `call-ended` (the signal aborted) or `page-left` (the host's page is closing): it is no refusal
 * of the device, and `createOperate` gives the browser `failed` for it, as it always did, after the problem report has read it.
 */
export async function askDevice (device, { item, accept, signal, fragmentSize, position, message, canSplit }) {
  let shown
  try {
    shown = shownCode(item, fragmentSize === undefined ? {} : { fragmentSize })
  } catch (error) {
    if (error instanceof UrError && error.code === 'too-large') return { ok: false, reason: 'payload-too-large', detail: 'request-size' }
    return failed('request-code')
  }
  let answer
  try {
    answer = await device.exchange(shown, { ...(signal === undefined ? {} : { signal }), ...(position === undefined ? {} : { position }), ...(message === undefined ? {} : { message }), ...(canSplit === true ? { canSplit } : {}) })
  } catch (error) {
    if (signal?.aborted === true) return cancelled('call-ended')
    return failed(`device-error: ${String(error?.message ?? error).slice(0, 120)}`)
  }
  if (answer?.ok === false && answer.reason === SPLIT && canSplit === true) return { ok: false, reason: SPLIT, detail: 'asked-one-at-a-time' }
  if (answer?.ok === false && answer.reason === 'cancelled') return cancelled('page-left')
  if (answer?.ok === false) return { ok: false, reason: answer.reason === 'rejected' ? 'rejected' : 'failed', detail: 'device-refused' }
  if (answer?.ok !== true) return failed('answer-shape')
  const code = readAnswer(answer.parts, accept)
  return code === null ? failed('answer-code') : { ok: true, type: code.type, cbor: code.cbor }
}
