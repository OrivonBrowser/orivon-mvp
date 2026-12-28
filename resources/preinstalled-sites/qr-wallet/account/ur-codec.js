// The one place the Account writes and reads UR text, over the vendored libraries (site/vendor/ur.js): an encoder that shows a registry
// item as the parts of a multipart UR, and a decoder that takes scanned parts in any order. It only accepts the types the QR Wallet
// reads, and says so in words a panel can show.

import { Buffer, extend, URDecoder } from '../vendor/ur.js'

// The registry predates three CBOR tags. Taproot's output descriptor (`tr`, 409) is what a QR signer wraps a BIP-86 key in, and the
// version 2 key path and coin info (40304, 40305) are nested in a version 2 `hdkey`. Registered, each is read as the tagged item it is.
extend.cbor.patchTags([409, 40304, 40305])

export const NOT_READ = 'This code is not one the QR Wallet reads'
export const NOT_THIS_STEP = 'This code is not the one this step needs'
export const UNREADABLE = 'This code could not be read: hold it steady and try again'
export const TOO_LARGE = 'This request is too large to show as a code for the device'

/**
 * What a signer shows that the Account reads, by the name on the wire, and the version 1 name each stands for. Version 2 names
 * (`hdkey`, `psbt`) are read as their version 1 name, which has the same schema; the Account writes version 1 names only.
 */
export const READ_TYPES = Object.freeze({
  'crypto-hdkey': 'crypto-hdkey',
  hdkey: 'crypto-hdkey',
  'crypto-account': 'crypto-account',
  'crypto-multi-accounts': 'crypto-multi-accounts',
  'crypto-psbt': 'crypto-psbt',
  psbt: 'crypto-psbt',
  'eth-signature': 'eth-signature',
  'eth-batch-signature': 'eth-batch-signature',
  'btc-signature': 'btc-signature'
})

/** The most parts one code may claim, the most characters of a scanned part, and the most CBOR a finished code may hold. */
export const MAX_PARTS = 1024
export const MAX_PART_CHARS = 8192
export const MAX_READ_CBOR = 262144
/** What the device accepts of what is shown to it: 14 KiB of CBOR in at most 256 parts. */
export const MAX_SHOWN_CBOR = 14336
export const MAX_SHOWN_PARTS = 256

export class UrError extends Error {
  /** @param {'unreadable' | 'not-read' | 'wrong-type' | 'other-code' | 'too-large'} code */
  constructor (code, message) {
    super(message)
    this.name = 'UrError'
    this.code = code
  }
}

// `ur:<type>/<body>` or `ur:<type>/<seq>-<of>/<body>`; the body is minimal Bytewords, two letters a byte. A QR code in its alphanumeric
// mode is upper case, so the case is not part of the text.
const PART = /^ur:([a-z0-9-]{1,64})\/(?:([0-9]{1,6})-([0-9]{1,6})\/)?([a-z]{2,})$/i

/**
 * A decoder for one code, whose parts arrive in any order and may repeat.
 * `receive(text)` answers the state, plus `error` when this part was refused (the code in progress is kept) and `ignored` when it is
 * not a part of the code in progress. `accept` narrows the version 1 names the step expects; the default is every name read.
 * @param {{ accept?: readonly string[] }} [options]
 */
export function createDecoder (options = {}) {
  const accept = options.accept === undefined ? null : new Set(options.accept)
  let decoder = new URDecoder()
  let wire = null
  let finished = null

  const state = () => {
    if (finished !== null) return { progress: 1, complete: true, ...finished }
    return { progress: wire === null ? 0 : Math.min(0.99, decoder.getProgress()), complete: false }
  }
  const refuse = (code, message, extra = {}) => ({ ...state(), error: { code, message }, ...extra })
  const restart = () => {
    decoder = new URDecoder()
    wire = null
  }

  return {
    state,
    /** Starts over: the next part may belong to another code. */
    reset () {
      restart()
      finished = null
    },
    /** @param {string} text one scanned part */
    receive (text) {
      if (finished !== null) return { ...state(), ignored: true }
      const part = typeof text === 'string' && text.length <= MAX_PART_CHARS ? PART.exec(text.trim()) : null
      if (part === null) return refuse('not-read', NOT_READ)
      const name = part[1].toLowerCase()
      const type = Object.hasOwn(READ_TYPES, name) ? READ_TYPES[name] : undefined
      if (type === undefined) return refuse('not-read', NOT_READ)
      if (accept !== null && !accept.has(type)) return refuse('wrong-type', NOT_THIS_STEP)
      if (wire !== null && wire !== name) return refuse('other-code', 'This is another code than the one being read', { ignored: true })
      if (part[2] !== undefined && (Number(part[2]) < 1 || Number(part[3]) < 1 || Number(part[3]) > MAX_PARTS)) return refuse('not-read', NOT_READ)
      try {
        const took = decoder.receivePart(text.trim())
        if (!took) {
          // A first part that is no part of any code leaves the decoder expecting its type: start again.
          if (wire === null) restart()
          return { ...state(), ignored: true }
        }
        wire ??= name
        if (decoder.isError()) {
          restart()
          return refuse('unreadable', UNREADABLE)
        }
        if (decoder.isComplete() && decoder.isSuccess()) {
          const { cbor } = decoder.resultUR()
          if (cbor.length > MAX_READ_CBOR) {
            restart()
            return refuse('not-read', NOT_READ)
          }
          finished = { type, wireType: name, cbor }
        }
        return state()
      } catch {
        // A part whose Bytewords or checksum are wrong; the code in progress is kept.
        return refuse('unreadable', UNREADABLE)
      }
    }
  }
}

/**
 * A registry item as the parts of a multipart UR at one fragment size. A request that fits one fragment is a single part, shown as it is.
 * `nextPart()` goes on after the last pure part with the fountain code's mixed parts, so a camera that missed one need not wait for it.
 * @param {object} item an instance of a registry class of the vendored `ur.js`: it has `toUREncoder` and `toCBOR`
 * @param {{ fragmentSize?: number, maxCbor?: number, maxParts?: number }} [options]
 * @returns {{ type: string, partCount: number, single: boolean, cborLength: number, nextPart: () => string }}
 */
export function encodeUR (item, options = {}) {
  const { fragmentSize = 200, maxCbor = MAX_SHOWN_CBOR, maxParts = MAX_SHOWN_PARTS } = options
  if (!Number.isInteger(fragmentSize) || fragmentSize < 10 || fragmentSize > 4000) throw new RangeError('a fragment is 10 to 4000 bytes')
  const cborLength = item.toCBOR().length
  if (cborLength > maxCbor) throw new UrError('too-large', TOO_LARGE)
  const encoder = item.toUREncoder(fragmentSize)
  if (encoder.fragmentsLength > maxParts) throw new UrError('too-large', TOO_LARGE)
  const type = item.getRegistryType().getType()
  return { type, partCount: encoder.fragmentsLength, single: encoder.fragmentsLength === 1, cborLength, nextPart: () => encoder.nextPart() }
}

export { Buffer }
