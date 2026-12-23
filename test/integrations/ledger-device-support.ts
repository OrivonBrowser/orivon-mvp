// A Ledger Nano X in software, for the specs of the Ledger Account fixture (test/apps/integrations/ledger-account/): a WebHID object whose one
// device frames APDUs in 64-byte packets as the real one does and answers the Ethereum app's commands, signing with keys it derives from a seed.
// It checks what the real app checks that a fixture could get wrong (a command longer than 150 bytes, a continuation with no start) and says,
// by the status words it answers, the states the panel words are for: locked, the dashboard in place of the app, blind signing off, a rejection.
import { keccak_256 } from '@noble/hashes/sha3.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { concatBytes, utf8ToBytes } from '@noble/hashes/utils.js'
import { secp256k1 } from '@noble/curves/secp256k1'
import { signEcdsa } from '../../src/packages/coin-lib/keys/secp256k1.js'
import { ethDigest, personalMessageDigest } from '../../src/packages/coin-lib/sign-payloads/eth.js'
import { createJoiner, splitMessage } from '../apps/integrations/ledger-account/site/ledger-hid.js'

export const NANO_X = { vendorId: 0x2c97, productId: 0x4015 }
const OK = 0x9000
const MAX_DATA = 150

export interface FakeLedgerOptions {
  /** Which keys it holds. Another seed is another device. */
  seed?: string
  /** `dashboard` answers every command as the home screen does, with no app open. */
  app?: 'ethereum' | 'dashboard'
  locked?: boolean
  /** Whether "Blind signing" is on in the Ethereum app's settings. */
  blindSigning?: boolean
  /** The person presses Reject on the device. */
  reject?: boolean
  /** A signature is answered once this settles: the person is looking at the device. */
  hold?: Promise<void>
  /** The chain id of a legacy transaction, which the real app reads out of the transaction. */
  legacyChainId?: number
}

export interface Apdu { readonly ins: number, readonly p1: number, readonly length: number }

const status = (code: number): Uint8Array => Uint8Array.of(code >> 8, code & 0xff)
const reply = (data: Uint8Array = new Uint8Array(0)): Uint8Array => concatBytes(data, status(OK))

/** The index just past the RLP list a transaction opens with, after its type byte if it has one. */
function transactionEnd (bytes: Uint8Array): number {
  const at = bytes[0] === 0x02 ? 1 : 0
  const head = bytes[at] ?? 0
  if (head < 0xc0) return bytes.length
  if (head < 0xf8) return at + 1 + head - 0xc0
  const size = head - 0xf7
  let length = 0
  for (let i = 0; i < size; i++) length = length * 256 + (bytes[at + 1 + i] ?? 0)
  return at + 1 + size + length
}

/** Where a legacy transaction's chain id starts: after the list's header and its first six items. -1 when the bytes end first. */
function legacyChainStart (bytes: Uint8Array): number {
  if ((bytes[0] ?? 0) < 0xc0) return -1
  let at = bytes[0] as number < 0xf8 ? 1 : 1 + (bytes[0] as number) - 0xf7
  for (let item = 0; item < 6; item++) {
    const head = bytes[at]
    if (head === undefined) return -1
    if (head < 0x80) at += 1
    else if (head < 0xb8) at += 1 + head - 0x80
    else {
      const size = head - 0xb7
      let length = 0
      for (let i = 1; i <= size; i++) length = length * 256 + (bytes[at + i] ?? 0)
      at += 1 + size + length
    }
  }
  return at
}

function readPath (data: Uint8Array): { path: string, rest: Uint8Array } {
  const count = data[0] ?? 0
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  const parts = Array.from({ length: count }, (_x, at) => view.getUint32(1 + 4 * at))
  return { path: 'm/' + parts.map((part) => part >= 0x80000000 ? `${String(part - 0x80000000)}'` : String(part)).join('/'), rest: data.subarray(1 + 4 * count) }
}

type Pending =
  | { readonly kind: 'transaction', readonly path: string, bytes: Uint8Array }
  | { readonly kind: 'personal', readonly path: string, readonly length: number, bytes: Uint8Array }

export class FakeLedger {
  readonly options: FakeLedgerOptions
  /** Every command it was sent. */
  readonly log: Apdu[] = []
  /** How many signatures it made. */
  signatures = 0
  private pending: Pending | undefined

  constructor (options: FakeLedgerOptions = {}) {
    this.options = options
  }

  privateKey (path: string): Uint8Array {
    return sha256(utf8ToBytes(`fake ledger ${this.options.seed ?? 'seed'} ${path}`))
  }

  /** The 65-byte public key at `path`. */
  publicKey (path: string): Uint8Array {
    return secp256k1.getPublicKey(this.privateKey(path), false)
  }

  /** The address at `path`, as the app gives it: 40 lower-case hexadecimal digits. */
  addressDigits (path: string): string {
    return Array.from(keccak_256(this.publicKey(path).subarray(1)).subarray(12), (byte) => byte.toString(16).padStart(2, '0')).join('')
  }

  async handle (apdu: Uint8Array): Promise<Uint8Array> {
    const [cla = 0, ins = 0, p1 = 0, , length = 0] = apdu
    const data = apdu.subarray(5, 5 + length)
    this.log.push({ ins, p1, length })
    if (this.options.locked === true) return status(0x5515)
    if (this.options.app === 'dashboard') return status(0x6d00)
    if (cla !== 0xe0 || length !== apdu.length - 5) return status(0x6e00)
    switch (ins) {
      case 0x02: return this.address(data)
      case 0x06: return reply(Uint8Array.of(this.options.blindSigning === false ? 0 : 1, 1, 12, 0))
      case 0x04: return await this.chunk('transaction', p1, data)
      case 0x08: return await this.chunk('personal', p1, data)
      case 0x0c: return await this.typedHashes(data)
      default: return status(0x6d00)
    }
  }

  private address (data: Uint8Array): Uint8Array {
    const { path } = readPath(data)
    const digits = utf8ToBytes(this.addressDigits(path))
    return reply(concatBytes(Uint8Array.of(65), this.publicKey(path), Uint8Array.of(digits.length), digits))
  }

  private async chunk (kind: 'transaction' | 'personal', p1: number, data: Uint8Array): Promise<Uint8Array> {
    if (data.length > MAX_DATA) return status(0x6700)
    if (p1 === 0x00) {
      const { path, rest } = readPath(data)
      if (kind === 'transaction') this.pending = { kind, path, bytes: rest.slice() }
      else this.pending = { kind, path, length: new DataView(rest.buffer, rest.byteOffset).getUint32(0), bytes: rest.slice(4) }
    } else if (this.pending === undefined || p1 !== 0x80) {
      return status(0x6b00)
    } else {
      this.pending.bytes = concatBytes(this.pending.bytes, data)
    }
    const waiting = this.pending
    // The real app takes a legacy transaction whose piece ends where the chain id starts as one with no chain id: it is complete there.
    const done = waiting.kind === 'transaction' ? waiting.bytes.length >= transactionEnd(waiting.bytes) || waiting.bytes.length === legacyChainStart(waiting.bytes) : waiting.bytes.length >= waiting.length
    if (!done) return reply()
    this.pending = undefined
    if (waiting.kind === 'transaction') {
      const typed = waiting.bytes[0] === 0x02
      return await this.sign(waiting.path, keccak_256(waiting.bytes), (recovery) => typed ? recovery : (35 + 2 * (this.options.legacyChainId ?? 1) + recovery) & 0xff)
    }
    return await this.sign(waiting.path, personalMessageDigest(waiting.bytes), (recovery) => 27 + recovery)
  }

  private async typedHashes (data: Uint8Array): Promise<Uint8Array> {
    if (this.options.blindSigning === false) return status(0x6a80)
    const { path, rest } = readPath(data)
    if (rest.length !== 64) return status(0x6700)
    return await this.sign(path, keccak_256(concatBytes(Uint8Array.of(0x19, 0x01), rest)), (recovery) => 27 + recovery)
  }

  private async sign (path: string, digest: Uint8Array, v: (recovery: number) => number): Promise<Uint8Array> {
    if (this.options.hold !== undefined) await this.options.hold
    if (this.options.reject === true) return status(0x6985)
    const { compact, recovery } = signEcdsa(digest, this.privateKey(path))
    this.signatures += 1
    return reply(concatBytes(Uint8Array.of(v(recovery)), compact))
  }
}

/** The HID interface of a Ledger as WebHID lists it. It frames each command it is sent and answers in packets, one event each. */
export class FakeHidDevice extends EventTarget {
  readonly vendorId = NANO_X.vendorId
  readonly productId = NANO_X.productId
  readonly productName = 'Nano X'
  readonly collections = [{ usagePage: 0xffa0, usage: 1 }]
  opened = false
  readonly ledger: FakeLedger
  private joiner = createJoiner()

  constructor (ledger: FakeLedger) {
    super()
    this.ledger = ledger
  }

  async open (): Promise<void> {
    this.opened = true
  }

  async close (): Promise<void> {
    this.opened = false
  }

  async sendReport (reportId: number, data: Uint8Array): Promise<void> {
    if (!this.opened || reportId !== 0) throw new Error('the device is not open')
    const command = this.joiner.push(data)
    if (command === null) return
    this.joiner = createJoiner()
    const response = await this.ledger.handle(command)
    if (!this.opened) return
    for (const packet of splitMessage(response)) {
      const event = new Event('inputreport') as Event & { data: DataView }
      event.data = new DataView(packet.buffer, packet.byteOffset, packet.byteLength)
      this.dispatchEvent(event)
    }
  }
}

/** A `navigator.hid` with the devices given. */
export class FakeHid extends EventTarget {
  devices: FakeHidDevice[]

  constructor (devices: FakeHidDevice[] = []) {
    super()
    this.devices = devices
  }

  async getDevices (): Promise<FakeHidDevice[]> {
    return [...this.devices]
  }

  unplug (device: FakeHidDevice): void {
    this.devices = this.devices.filter((other) => other !== device)
    this.dispatchEvent(Object.assign(new Event('disconnect'), { device }))
  }
}

/** A `Storage` in memory. */
export function memoryStorage (): Storage {
  const kept = new Map<string, string>()
  return {
    get length () { return kept.size },
    clear: () => { kept.clear() },
    getItem: (key) => kept.get(key) ?? null,
    key: (index) => [...kept.keys()][index] ?? null,
    removeItem: (key) => { kept.delete(key) },
    setItem: (key, value) => { kept.set(key, value) }
  }
}

/**
 * Whether `signature` (r, s and a recovery id) is the device's signature of the Ethereum payload by `publicKey`: the digest the wallet makes
 * of the payload, checked with the curve library alone, so that what the device made is judged apart from the wallet's own check of an answer.
 */
export function ethSignatureHolds (payloadType: string, payload: Uint8Array, publicKey: Uint8Array, signature: Uint8Array): boolean {
  const digest = ethDigest(payloadType, payload)
  const recovery = signature[64]
  if (digest === null || signature.length !== 65 || (recovery !== 0 && recovery !== 1)) return false
  const compact = signature.slice(0, 64)
  if (!secp256k1.verify(compact, digest, publicKey, { prehash: false })) return false
  const recovered = secp256k1.Signature.fromCompact(compact).addRecoveryBit(recovery).recoverPublicKey(digest).toRawBytes(true)
  return recovered.length === publicKey.length && recovered.every((byte, at) => byte === publicKey[at])
}
