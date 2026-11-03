// The wire code of the Ledger Account fixture (test/apps/integrations/ledger-account/site/), proved against a Nano X in software: how an APDU is cut
// into 64-byte packets and joined again, the transport that carries them, the Ethereum app's commands as bytes, and the EIP-712 hashes the device is
// given. Nothing here launches Electron.
import { keccak_256 } from '@noble/hashes/sha3.js'
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'
import { numberToBytesBE } from '@noble/curves/abstract/utils'
import { secp256k1 } from '@noble/curves/secp256k1'
import { serializeTransaction } from 'viem'
import { describe, expect, it } from 'vitest'
import { signEcdsa } from '../../src/wallet/keys/secp256k1.js'
import { readTypedData } from '../../src/wallet/sign-payloads/eth-typed-data.js'
import { ethPayload } from '../../src/wallet/sign-payloads/eth.js'
import { verifySignature } from '../../src/wallet/verify-signature.js'
import { CHANNEL, createJoiner, findLedger, LedgerError, openTransport, PACKET_SIZE, splitMessage, splitResponse, TAG } from '../apps/integrations/ledger-account/site/ledger-hid.js'
import { checksumAddress, compressPublicKey, keccak256, ledgerEth, legacyChainOffset, pathBytes, personalMessageDigest, recoveredSignature, typedDataHashes } from '../apps/integrations/ledger-account/site/ledger-eth.js'
import { FakeHid, FakeHidDevice, FakeLedger } from './ledger-device-support.js'
import type { FakeLedgerOptions } from './ledger-device-support.js'

const bytesFor = (length: number, seed = 7): Uint8Array => Uint8Array.from({ length }, (_x, at) => (at * 31 + seed) & 0xff)
const PATH = 'm/44\'/60\'/0\'/0/0'

/** The command that asks for a signature of two hashes: a path and 64 bytes, in two packets. */
const typedDataApdu = (domain: Uint8Array, message: Uint8Array): Uint8Array => Uint8Array.from([0xe0, 0x0c, 0x00, 0x00, 85, ...pathBytes(PATH), ...domain, ...message])

/** A Nano X in software, the line to it and the Ethereum app on it. */
function nano (options: FakeLedgerOptions = {}) {
  const fake = new FakeLedger(options)
  const device = new FakeHidDevice(fake)
  const hid = new FakeHid([device])
  return { fake, device, hid, ethereum: ledgerEth({ exchange: async (apdu: Uint8Array) => await fake.handle(apdu) }) }
}

describe('an APDU in 64-byte packets', () => {
  it('frames the Ethereum app\'s "get app configuration" the way the published example does', () => {
    const [packet, ...more] = splitMessage(hexToBytes('e006000000'))
    expect(more).toEqual([])
    expect(bytesToHex(packet as Uint8Array)).toBe('0101050000' + '0005' + 'e006000000'.padEnd(2 * 57, '0'))
  })

  it.each([[0, 1], [1, 1], [57, 1], [58, 2], [116, 2], [117, 3], [255, 5], [65_535, 1111]])('cuts %i bytes into %i packets of 64 bytes, each with the channel, the tag and a counting sequence', (length, count) => {
    const packets = splitMessage(bytesFor(length))
    expect(packets).toHaveLength(count)
    packets.forEach((packet, at) => {
      expect(packet).toHaveLength(PACKET_SIZE)
      expect([packet[0], packet[1], packet[2], packet[3], packet[4]]).toEqual([CHANNEL >> 8, CHANNEL & 0xff, TAG, at >> 8, at & 0xff])
    })
    // The length leads the first packet only.
    expect([packets[0]?.[5], packets[0]?.[6]]).toEqual([length >> 8, length & 0xff])
  })

  it('joins what it cut, whatever the length, and ignores the zeros that fill the last packet', () => {
    for (let length = 0; length <= 400; length += 1) {
      const message = bytesFor(length, length)
      const joiner = createJoiner()
      const packets = splitMessage(message)
      const results = packets.map((packet) => joiner.push(packet))
      expect(results.slice(0, -1).every((result) => result === null), `length ${String(length)}`).toBe(true)
      expect(results[results.length - 1], `length ${String(length)}`).toEqual(message)
    }
  })

  it('refuses a message it cannot frame', () => {
    expect(() => splitMessage(new Uint8Array(65_536))).toThrow(LedgerError)
    expect(() => splitMessage('e0' as unknown as Uint8Array)).toThrow(LedgerError)
  })

  it('refuses a packet of another channel or tag, out of order, of the wrong size, or past the end', () => {
    const [first, second] = splitMessage(bytesFor(100)) as [Uint8Array, Uint8Array]
    const other = (at: number, value: number): Uint8Array => Uint8Array.from(first, (byte, index) => index === at ? value : byte)
    for (const bad of [other(0, 0x02), other(2, 0x06), other(4, 0x01), first.slice(0, 63), new Uint8Array(65)]) {
      expect(() => createJoiner().push(bad)).toThrow(LedgerError)
    }
    expect(() => createJoiner().push(second)).toThrow(/out of order/)
    const joiner = createJoiner()
    expect(joiner.push(first)).toBeNull()
    expect(joiner.push(second)).toHaveLength(100)
    expect(() => joiner.push(second)).toThrow(LedgerError)
  })

  it('splits a response into its data and its status word', () => {
    expect(splitResponse(hexToBytes('0102039000'))).toEqual({ data: hexToBytes('010203'), status: 0x9000 })
    expect(splitResponse(hexToBytes('6985'))).toEqual({ data: new Uint8Array(0), status: 0x6985 })
    expect(() => splitResponse(hexToBytes('90'))).toThrow(LedgerError)
  })

  it('picks the Ledger interface among the devices WebHID lists, and none that is not a Ledger', () => {
    const device = (vendorId: number, usagePage: number): { vendorId: number, collections: Array<{ usagePage: number }> } => ({ vendorId, collections: [{ usagePage }] })
    const fido = device(0x2c97, 0xf1d0)
    const ledger = device(0x2c97, 0xffa0)
    expect(findLedger([device(0x1209, 0xffa0), fido, ledger])).toBe(ledger)
    expect(findLedger([fido])).toBe(fido)
    expect(findLedger([device(0x1209, 0xffa0)])).toBeUndefined()
    expect(findLedger([])).toBeUndefined()
  })
})

describe('the line to the device', () => {
  const configuration = hexToBytes('e006000000')

  it('sends a command and joins the answer, one command at a time', async () => {
    const { device, hid } = nano({ blindSigning: false })
    const line = await openTransport(device, hid)
    const [first, second] = await Promise.all([line.exchange(configuration), line.exchange(configuration)])
    expect(first).toEqual(hexToBytes('00010c009000'))
    expect(second).toEqual(first)
    expect(device.opened).toBe(true)
    await line.close()
    expect(device.opened).toBe(false)
    expect(line.closed).toBe(true)
  })

  it('carries a command and an answer of many packets', async () => {
    const { device, hid, fake, ethereum } = nano()
    const line = await openTransport(device, hid)
    const over = ledgerEth(line)
    // The key and address answer is 109 bytes, two packets; the two hashes of typed data go out in two.
    expect(await over.getAddress(PATH)).toEqual(await ethereum.getAddress(PATH))
    const domain = bytesFor(32, 1)
    const message = bytesFor(32, 2)
    expect(typedDataApdu(domain, message)).toHaveLength(90)
    expect(await over.signTypedHashes(PATH, domain, message)).toEqual(await ethereum.signTypedHashes(PATH, domain, message))
    expect(fake.signatures).toBe(2)
  })

  it('fails with "no-device" when the device is unplugged while an answer is awaited, and stays closed', async () => {
    let release: () => void = () => {}
    const { device, hid } = nano({ hold: new Promise<void>((resolve) => { release = resolve }) })
    const line = await openTransport(device, hid)
    const ask = line.exchange(typedDataApdu(bytesFor(32), bytesFor(32)))
    const failing = expect(ask).rejects.toMatchObject({ word: 'no-device' })
    hid.unplug(device)
    await failing
    release()
    expect(line.closed).toBe(true)
    await expect(line.exchange(configuration)).rejects.toMatchObject({ word: 'no-device' })
  })

  it('closes the device when a wait is aborted, because the late answer could not be told from the next one', async () => {
    const { device, hid } = nano({ hold: new Promise<void>(() => {}) })
    const line = await openTransport(device, hid)
    const controller = new AbortController()
    const ask = line.exchange(typedDataApdu(bytesFor(32), bytesFor(32)), { signal: controller.signal })
    controller.abort()
    await expect(ask).rejects.toMatchObject({ word: 'aborted' })
    expect(line.closed).toBe(true)
    expect(device.opened).toBe(false)
    await expect(line.exchange(configuration, { signal: AbortSignal.abort() })).rejects.toMatchObject({ word: 'no-device' })
  })
})

describe('Keccak-256, addresses and paths', () => {
  it('hashes as Keccak-256 does, at every length around the block size', () => {
    expect(bytesToHex(keccak256(new Uint8Array(0)))).toBe('c5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470')
    for (const length of [1, 31, 32, 55, 56, 134, 135, 136, 137, 200, 271, 272, 273, 500]) {
      const input = bytesFor(length)
      expect(bytesToHex(keccak256(input)), `length ${String(length)}`).toBe(bytesToHex(keccak_256(input)))
    }
  })

  it('spells an address as EIP-55 does', () => {
    for (const address of ['5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed', 'fB6916095ca1df60bB79Ce92cE3Ea74c37c5d359', 'dbF03B407c01E7cD3CBea99509d93f8DDDC8C6FB', 'D1220A0cf47c7B9Be7A2E6BA89F429762e7b9aDb']) {
      expect(checksumAddress(address.toLowerCase())).toBe(`0x${address}`)
    }
  })

  it('compresses the 65-byte key the device gives and refuses anything else', () => {
    const key = Uint8Array.from({ length: 32 }, (_x, at) => at + 3)
    expect(compressPublicKey(secp256k1.getPublicKey(key, false))).toEqual(secp256k1.getPublicKey(key, true))
    expect(() => compressPublicKey(new Uint8Array(33))).toThrow(LedgerError)
  })

  it('finds the recovery id from the key whatever the byte the device calls v says, and puts s in the low half', () => {
    const fake = new FakeLedger()
    const key = compressPublicKey(fake.publicKey(PATH))
    const digest = keccak_256(bytesFor(10))
    const { compact, recovery } = signEcdsa(digest, fake.privateKey(PATH))
    const [r, s] = [compact.slice(0, 32), compact.slice(32)]
    const expected = Uint8Array.from([...compact, recovery])
    expect(recoveredSignature({ r, s }, digest, key)).toEqual(expected)
    const high = numberToBytesBE(secp256k1.CURVE.n - BigInt(`0x${bytesToHex(s)}`), 32)
    expect(recoveredSignature({ r, s: high }, digest, key)).toEqual(expected)
    const other = compressPublicKey(fake.publicKey('m/44\'/60\'/0\'/0/1'))
    expect(() => recoveredSignature({ r, s }, digest, other)).toThrow(/not of the account/)
    expect(() => recoveredSignature({ r, s }, keccak_256(bytesFor(11)), key)).toThrow(LedgerError)
    expect(() => recoveredSignature({ r: new Uint8Array(32), s }, digest, key)).toThrow(LedgerError)
    expect(() => recoveredSignature({ r, s }, digest, key.subarray(1))).toThrow(LedgerError)
    expect(() => recoveredSignature({ r, s }, digest, Uint8Array.of(2, ...new Uint8Array(32).fill(5)))).toThrow(LedgerError)
  })

  it('writes a path as the count and four bytes a part with the hardened bit, and refuses one it cannot', () => {
    expect(bytesToHex(pathBytes(PATH))).toBe('058000002c8000003c800000000000000000000000')
    expect(bytesToHex(pathBytes('m/44\'/60\'/3\'/0/0'))).toBe('058000002c8000003c800000030000000000000000')
    for (const bad of ['', 'm', '44/60', 'm/44\'/x', 'm//1', 'm/2147483648', `m${'/1'.repeat(11)}`, 'm/44\'/60\'/0\'/0/0/']) expect(() => pathBytes(bad), bad).toThrow(LedgerError)
  })
})

describe('EIP-712 typed data hashed for the device', () => {
  const encode = (value: unknown): Uint8Array => new TextEncoder().encode(JSON.stringify(value))
  const person = [{ name: 'name', type: 'string' }, { name: 'wallet', type: 'address' }]
  const mail = {
    types: {
      EIP712Domain: [{ name: 'name', type: 'string' }, { name: 'version', type: 'string' }, { name: 'chainId', type: 'uint256' }, { name: 'verifyingContract', type: 'address' }],
      Person: person,
      Mail: [{ name: 'from', type: 'Person' }, { name: 'to', type: 'Person' }, { name: 'contents', type: 'string' }]
    },
    primaryType: 'Mail',
    domain: { name: 'Ether Mail', version: '1', chainId: 1, verifyingContract: '0xCcCCccccCCCCcCCCCCCcCcCccCcCCCcCcccccccC' },
    message: {
      from: { name: 'Cow', wallet: '0xCD2a3d9F938E13CD947Ec05AbC7FE734Df8DD826' },
      to: { name: 'Bob', wallet: '0xbBbBBBBbbBBBbbbBbbBbbbbBBbBbbbbBbBbbBBbB' },
      contents: 'Hello, Bob!'
    }
  }
  const digestOf = (hashes: { domainSeparator: Uint8Array, messageHash: Uint8Array }): Uint8Array => keccak_256(Uint8Array.from([0x19, 0x01, ...hashes.domainSeparator, ...hashes.messageHash]))

  it('gives the hashes of the example in the standard', () => {
    const hashes = typedDataHashes(encode(mail))
    expect(bytesToHex(hashes.domainSeparator)).toBe('f2cee375fa42b42143804025fc449deafd50cc031ca257e0b194a650a912090f')
    expect(bytesToHex(hashes.messageHash)).toBe('c52c0ee5d84264471806290a3f2c4cecfc5490626bf912d01f240d7a274b371e')
    expect(bytesToHex(digestOf(hashes))).toBe('be609aee343fb3c4b28e1df9e632fca64fcfaede20f02e86244efddf30957bd2')
  })

  const lists = {
    types: {
      Item: [{ name: 'id', type: 'uint8' }, { name: 'tag', type: 'bytes4' }, { name: 'blob', type: 'bytes' }, { name: 'delta', type: 'int64' }, { name: 'on', type: 'bool' }],
      Order: [{ name: 'items', type: 'Item[]' }, { name: 'pair', type: 'address[2]' }, { name: 'grid', type: 'uint16[][]' }, { name: 'note', type: 'string' }, { name: 'limit', type: 'uint256' }]
    },
    primaryType: 'Order',
    domain: { name: 'Shop', chainId: '0x89', salt: `0x${'11'.repeat(32)}` },
    message: {
      items: [{ id: 1, tag: '0xdeadbeef', blob: '0x', delta: -5, on: true }, { id: 255, tag: '0x00000000', blob: '0x0102030405', delta: '9007199254740993', on: false }],
      pair: ['0x0000000000000000000000000000000000000001', '0xCcCCccccCCCCcCCCCCCcCcCccCcCCCcCcccccccC'],
      grid: [[1, 2], [], [65535]],
      note: 'naïve ✓',
      limit: '0xffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff'
    }
  }

  it.each([['the example', mail], ['lists, structs in lists, bytes, signed numbers, hex numbers and a domain the payload left to be derived', lists]])('hashes %s to the digest the browser signs', (_name, typed) => {
    const bytes = encode(typed)
    expect(readTypedData(bytes), 'the browser reads it').not.toBeNull()
    expect(bytesToHex(digestOf(typedDataHashes(bytes)))).toBe(bytesToHex((readTypedData(bytes) as { digest: Uint8Array }).digest))
  })

  it('refuses what it cannot hash the way the browser does, instead of guessing', () => {
    const bad = [
      new TextEncoder().encode('not json'),
      encode({ ...mail, primaryType: 'Missing' }),
      encode({ ...mail, message: { ...mail.message, contents: 5 } }),
      encode({ ...mail, message: { from: mail.message.from, to: mail.message.to } }),
      encode({ ...mail, types: { ...mail.types, Mail: [{ name: 'from', type: 'Person' }, { name: 'rank', type: 'float' }] }, message: { from: mail.message.from, rank: 1 } }),
      encode({ ...lists, message: { ...lists.message, limit: '-1' } }),
      encode({ ...lists, message: { ...lists.message, pair: ['0x01'] } })
    ]
    for (const payload of bad) expect(() => typedDataHashes(payload)).toThrow(LedgerError)
  })
})

describe('the Ethereum app\'s commands', () => {
  const sealed = (type: 'eth-transaction' | 'eth-personal-message' | 'eth-typed-data', body: Uint8Array): Uint8Array => ethPayload(type, body)
  const valid = async (fake: FakeLedger, payloadType: string, payload: Uint8Array, signature: Uint8Array, path = PATH): Promise<string> =>
    await verifySignature({ scheme: 'secp256k1-ecdsa', payloadType, payload, publicKey: compressPublicKey(fake.publicKey(path)), signature })
  const finish = (fake: FakeLedger, signature: { r: Uint8Array, s: Uint8Array }, digest: Uint8Array): Uint8Array => recoveredSignature(signature, digest, compressPublicKey(fake.publicKey(PATH)))

  it('gives the key and the checksummed address of a path without asking the person', async () => {
    const { ethereum, fake } = nano()
    const read = await ethereum.getAddress(PATH)
    expect(read.publicKey).toEqual(secp256k1.getPublicKey(fake.privateKey(PATH), true))
    expect(read.address).toBe(checksumAddress(fake.addressDigits(PATH)))
    expect(fake.log.map(({ ins, p1 }) => [ins, p1])).toEqual([[0x02, 0]])
  })

  it('tells whether blind signing is on', async () => {
    expect(await nano().ethereum.appConfiguration()).toEqual({ blindSigning: true, version: '1.12.0' })
    expect(await nano({ blindSigning: false }).ethereum.appConfiguration()).toMatchObject({ blindSigning: false })
  })

  it('signs a personal message of any length, in the pieces the device takes, and the signature is the browser\'s to verify', async () => {
    for (const length of [0, 1, 124, 125, 126, 274, 275, 276, 400]) {
      const { ethereum, fake } = nano()
      const message = bytesFor(length)
      const signature = finish(fake, await ethereum.signPersonalMessage(PATH, message), personalMessageDigest(message))
      expect(await valid(fake, 'eth-personal-message', sealed('eth-personal-message', message), signature), `length ${String(length)}`).toBe('valid')
      expect(fake.log.every((each) => each.length <= 150)).toBe(true)
      expect(fake.log.map((each) => each.p1)).toEqual(fake.log.map((_each, at) => at === 0 ? 0x00 : 0x80))
    }
  })

  it('signs an EIP-1559 transaction and a legacy one with a chain id, the first in the pieces the device takes', async () => {
    const to = '0x3535353535353535353535353535353535353535'
    const typed = hexToBytes(serializeTransaction({ type: 'eip1559', chainId: 1, nonce: 3, maxPriorityFeePerGas: 5n, maxFeePerGas: 9n, gas: 90_000n, to, value: 7n, data: `0x${'ab'.repeat(300)}` }).slice(2))
    const legacy = hexToBytes(serializeTransaction({ type: 'legacy', chainId: 137, nonce: 3, gasPrice: 9n, gas: 21_000n, to, value: 7n }).slice(2))
    const first = nano()
    const typedSignature = finish(first.fake, await first.ethereum.signTransaction(PATH, typed), keccak_256(typed))
    expect(await valid(first.fake, 'eth-transaction', sealed('eth-transaction', typed), typedSignature)).toBe('valid')
    expect(first.fake.log.length).toBeGreaterThan(2)
    expect(first.fake.log.every((each) => each.length <= 150)).toBe(true)
    const second = nano({ legacyChainId: 137 })
    const legacySignature = finish(second.fake, await second.ethereum.signTransaction(PATH, legacy), keccak_256(legacy))
    expect(await valid(second.fake, 'eth-transaction', sealed('eth-transaction', legacy), legacySignature)).toBe('valid')
  })

  it('keeps a legacy transaction whole when the first piece would end where its chain id starts', async () => {
    const to = '0x3535353535353535353535353535353535353535'
    const build = (size: number): Uint8Array => hexToBytes(serializeTransaction({ type: 'legacy', chainId: 137, nonce: 3, gasPrice: 9n, gas: 21_000n, to, value: 7n, data: `0x${'ab'.repeat(size)}` }).slice(2))
    const size = Array.from({ length: 140 }, (_each, at) => at).find((at) => legacyChainOffset(build(at)) === 129)
    expect(size).toBeDefined()
    const legacy = build(size as number)
    const { ethereum, fake } = nano({ legacyChainId: 137 })
    const signature = finish(fake, await ethereum.signTransaction(PATH, legacy), keccak_256(legacy))
    expect(await valid(fake, 'eth-transaction', sealed('eth-transaction', legacy), signature)).toBe('valid')
    expect(fake.log.every((each) => each.length <= 150)).toBe(true)
    expect(fake.log.length).toBeGreaterThan(1)
  })

  it('signs the two hashes of typed data', async () => {
    const { ethereum, fake } = nano()
    const payload = new TextEncoder().encode(JSON.stringify({ types: { Ping: [{ name: 'n', type: 'uint256' }] }, primaryType: 'Ping', domain: { chainId: 1 }, message: { n: 1 } }))
    const { domainSeparator, messageHash } = typedDataHashes(payload)
    const signature = finish(fake, await ethereum.signTypedHashes(PATH, domainSeparator, messageHash), keccak_256(Uint8Array.from([0x19, 0x01, ...domainSeparator, ...messageHash])))
    expect(await valid(fake, 'eth-typed-data', sealed('eth-typed-data', payload), signature)).toBe('valid')
  })

  it('names what went wrong when the person rejects, the app is not open, the device is locked and blind signing is off', async () => {
    await expect(nano({ reject: true }).ethereum.signPersonalMessage(PATH, bytesFor(3))).rejects.toMatchObject({ word: 'rejected' })
    await expect(nano({ app: 'dashboard' }).ethereum.getAddress(PATH)).rejects.toMatchObject({ word: 'no-app' })
    await expect(nano({ locked: true }).ethereum.appConfiguration()).rejects.toMatchObject({ word: 'locked' })
    const blind = nano({ blindSigning: false })
    await expect(blind.ethereum.signTypedHashes(PATH, bytesFor(32), bytesFor(32))).rejects.toMatchObject({ word: 'blind' })
    // A personal message is not blind: it is shown whole.
    await expect(blind.ethereum.signPersonalMessage(PATH, bytesFor(3))).resolves.toMatchObject({ v: expect.any(Number) as number })
  })

  it('names a status word it does not know "device", and an answer of the wrong shape the same', async () => {
    const ethereum = ledgerEth({ exchange: async () => hexToBytes('6f00') })
    await expect(ethereum.appConfiguration()).rejects.toMatchObject({ word: 'device' })
    const short = ledgerEth({ exchange: async () => hexToBytes('01029000') })
    await expect(short.appConfiguration()).rejects.toMatchObject({ word: 'device' })
    await expect(short.signPersonalMessage(PATH, bytesFor(3))).rejects.toMatchObject({ word: 'device' })
  })
})
