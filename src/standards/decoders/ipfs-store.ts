// The facts shown when a site asks to keep files through IPFS_0_1's store group
// (docs/architecture/standard-boundary-module.md, section Decoder ids).
//
// Payload: one byte for the action (1 add, 2 pin, 3 unpin), then for an add the
// number of bytes being kept as four bytes big-endian followed by the optional
// file name as UTF-8, and for a pin or an unpin the content id as ASCII.

import { clipDrawn, spellQuoted } from './hidden-characters.js'
import type { BuiltinDecoder } from './types.js'

const ADD = 1
const PIN = 2
const UNPIN = 3
const CID = /^b[a-z2-7]{58,200}$/
const UNSAFE_NAME = /\p{Cc}/u
const MAX_NAME_SHOWN = 40
// The action byte and the longest content id the CID pattern admits (201 characters).
const MAX_CID_PAYLOAD = 202

/** A size as the person reads it: "812 bytes", "1.2 MB". */
function size (bytes: number): string {
  if (bytes < 1000) return `${bytes} ${bytes === 1 ? 'byte' : 'bytes'}`
  const units = ['kB', 'MB', 'GB', 'TB']
  let value = bytes / 1000
  let unit = 0
  while ((value >= 1000 || value.toFixed(1) === '1000.0') && unit < units.length - 1) { value /= 1000; unit += 1 }
  return `${value.toFixed(1)} ${units[unit] as string}`
}

/** A content id short enough to read: its first eight and last six characters. */
function shortCid (cid: string): string {
  return `${cid.slice(0, 8)}...${cid.slice(-6)}`
}

function addFacts (payload: Uint8Array): string | null {
  if (payload.byteLength < 5) return null
  const count = new DataView(payload.buffer, payload.byteOffset, payload.byteLength).getUint32(1)
  const rest = payload.subarray(5)
  if (rest.byteLength === 0) return `Keep ${size(count)} on this computer (IPFS)`
  let name: string
  try {
    name = new TextDecoder('utf-8', { fatal: true }).decode(rest)
  } catch {
    return null
  }
  if (name.length === 0 || UNSAFE_NAME.test(name)) return null
  const { text, cut } = clipDrawn(name, MAX_NAME_SHOWN, spellQuoted)
  return `Keep "${text}${cut ? '...' : ''}" (${size(count)}) on this computer (IPFS)`
}

function cidFacts (payload: Uint8Array, action: (cid: string) => string): string | null {
  if (payload.byteLength > MAX_CID_PAYLOAD) return null
  const cid = String.fromCharCode(...payload.subarray(1))
  return CID.test(cid) ? action(shortCid(cid)) : null
}

export const decodeIpfsStore: BuiltinDecoder = (payload) => {
  switch (payload[0]) {
    case ADD: return addFacts(payload)
    case PIN: return cidFacts(payload, (cid) => `Keep the files of ${cid} on this computer (IPFS)`)
    case UNPIN: return cidFacts(payload, (cid) => `Stop keeping the files of ${cid} on this computer (IPFS)`)
    default: return null
  }
}
