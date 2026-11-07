// The facts shown when a site asks to publish to Swarm through SWARM_0_2's publish group (docs/architecture/standard-boundary-module.md, section
// Decoder ids). A payload starts with one byte for the action:
//   1 upload      the batch id (32 bytes), then three eight-byte big-endian figures: the bytes the upload uses, the bytes of room the batch has,
//                 and the seconds the batch lasts (signed, -1 for a price of nothing)
//   2 feed update the feed owner's address (20 bytes) and the reference it will point at (32 bytes)
//   3 feed make   the label as ASCII, 1 to 64 characters

import type { BuiltinDecoder } from './types.js'

const UPLOAD = 1
const FEED_UPDATE = 2
const FEED_MAKE = 3
const UPLOAD_BYTES = 1 + 32 + 8 + 8 + 8
const UPDATE_BYTES = 1 + 20 + 32
const LABEL = /^[A-Za-z0-9._-]{1,64}$/
const SECONDS_PER_DAY = 86_400
const HEX = /^[0-9a-f]+$/

function size (bytes: number): string {
  if (bytes < 1000) return `${String(bytes)} ${bytes === 1 ? 'byte' : 'bytes'}`
  const units = ['kB', 'MB', 'GB', 'TB']
  let value = bytes / 1000
  let unit = 0
  while ((value >= 1000 || value.toFixed(1) === '1000.0') && unit < units.length - 1) { value /= 1000; unit += 1 }
  return `${value.toFixed(1)} ${units[unit] as string}`
}

const hexOf = (bytes: Uint8Array): string => Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
const short = (hex: string): string => `${hex.slice(0, 8)}...${hex.slice(-4)}`
const shortAddress = (hex: string): string => `0x${hex.slice(0, 6)}...${hex.slice(-6)}`

function left (seconds: number): string {
  if (seconds < 0) return 'no end in sight'
  if (seconds < SECONDS_PER_DAY) return seconds === 0 ? 'none left' : 'less than a day left'
  const days = Math.floor(seconds / SECONDS_PER_DAY)
  return `${String(days)} day${days === 1 ? '' : 's'} left`
}

function bytesOf (hex: string, length: number): Uint8Array {
  if (hex.length !== length * 2 || !HEX.test(hex)) throw new RangeError(`expected ${String(length * 2)} lowercase hexadecimal characters`)
  return Uint8Array.from(hex.match(/../g) ?? [], (pair) => parseInt(pair, 16))
}

export interface UploadFacts { readonly batchId: string, readonly bytes: number, readonly roomBytes: number, readonly secondsLeft: number }

/** The payload an upload is confirmed with. Throws a RangeError for a batch id that is not 64 lowercase hexadecimal characters. */
export function uploadPayload (facts: UploadFacts): Uint8Array {
  const out = new Uint8Array(UPLOAD_BYTES)
  out[0] = UPLOAD
  out.set(bytesOf(facts.batchId, 32), 1)
  const view = new DataView(out.buffer)
  view.setBigUint64(33, BigInt(facts.bytes), false)
  view.setBigUint64(41, BigInt(facts.roomBytes), false)
  view.setBigInt64(49, BigInt(facts.secondsLeft), false)
  return out
}

/** The payload a feed update is confirmed with. Throws a RangeError for an owner or reference of the wrong width or alphabet. */
export function feedUpdatePayload (owner: string, reference: string): Uint8Array {
  const out = new Uint8Array(UPDATE_BYTES)
  out[0] = FEED_UPDATE
  out.set(bytesOf(owner, 20), 1)
  out.set(bytesOf(reference, 32), 21)
  return out
}

function uploadFacts (payload: Uint8Array): string | null {
  if (payload.byteLength !== UPLOAD_BYTES) return null
  const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength)
  const [bytes, room, seconds] = [view.getBigUint64(33, false), view.getBigUint64(41, false), view.getBigInt64(49, false)]
  const limit = BigInt(Number.MAX_SAFE_INTEGER)
  if (bytes > limit || room > limit || seconds > limit || seconds < -1n) return null
  return `Upload ${size(Number(bytes))} to Swarm under batch ${short(hexOf(payload.subarray(1, 33)))}, which has ${size(Number(room))} of room and ${left(Number(seconds))}`
}

function updateFacts (payload: Uint8Array): string | null {
  if (payload.byteLength !== UPDATE_BYTES) return null
  return `Point the feed of ${shortAddress(hexOf(payload.subarray(1, 21)))} at ${short(hexOf(payload.subarray(21)))} on Swarm`
}

function makeFacts (payload: Uint8Array): string | null {
  const label = String.fromCharCode(...payload.subarray(1, 66))
  return payload.byteLength > 1 && payload.byteLength <= 65 && LABEL.test(label) ? `Make a feed named ${JSON.stringify(label)} for this site on Swarm` : null
}

export const decodeSwarmPublish: BuiltinDecoder = (payload) => {
  switch (payload[0]) {
    case UPLOAD: return uploadFacts(payload)
    case FEED_UPDATE: return updateFacts(payload)
    case FEED_MAKE: return makeFacts(payload)
    default: return null
  }
}
