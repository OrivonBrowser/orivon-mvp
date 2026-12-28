import { hex } from '@scure/base'
import { afterEach, describe, expect, it } from 'vitest'
import { hasHidden } from '../../../../standards/decoders/hidden-characters.js'
import { btcPayloadRisk, createBtcDecoder, decodeBtc, formatBtc, HIGH_FEE_RATE, setBtcDecoderContext, type BtcDecoderContext } from '../btc-decoder.js'
import { messagePayload } from '../message-frame.js'
import { BIP84, BIP86, buildPsbt, MASTER_FINGERPRINT, ownAddress, ownScript, type SpendInput } from './psbt-fixtures.js'

afterEach(() => { setBtcDecoderContext(null) })

const UNSAFE = /[\p{Cc}\p{Cf}\u2028\u2029]/u
const change = ownScript(BIP84(0, 1), 'p2wpkh')
const you: BtcDecoderContext = { owns: (script) => hex.encode(script) === hex.encode(change) || hex.encode(script) === hex.encode(ownScript(BIP84(0), 'p2wpkh')) }
const stranger = (index: number): Uint8Array => ownScript(BIP84(1000 + index), 'p2wpkh')
const strangerAddress = (index: number): string => ownAddress(BIP84(1000 + index), 'p2wpkh')
const spend = (amount: bigint, extra: Partial<SpendInput> = {}): SpendInput => ({ script: ownScript(BIP84(0), 'p2wpkh'), amount, proof: true, path: BIP84(0), kind: 'p2wpkh', fingerprint: MASTER_FINGERPRINT, ...extra })

function decode (inputs: SpendInput[], outputs: { script: Uint8Array, amount: bigint }[], context: BtcDecoderContext = you, options: { lockTime?: number } = {}): string | null {
  return createBtcDecoder(context)(buildPsbt(inputs, outputs, options).bytes)
}

describe('formatBtc', () => {
  it.each([[0n, '0'], [1n, '0.00000001'], [150_000_000n, '1.5'], [100_000_000n, '1'], [2_100_000_000_000_000n, '21000000'], [123_456_789n, '1.23456789']])('writes %s sats as %s', (sats, text) => {
    expect(formatBtc(sats)).toBe(text)
  })
})

describe('a payment with change', () => {
  it('says what is sent to whom, what comes back, the fee, its rate and its share', () => {
    const facts = decode([spend(1_000_000n)], [{ script: stranger(1), amount: 300_000n }, { script: change, amount: 699_000n }])
    expect(facts).toBe(`Send 0.003 BTC to ${strangerAddress(1)}. 0.00699 BTC comes back to you. Fee 1,000 sats (7.1 sat/vB, 0.3% of the amount). Can be replaced by a higher fee.`)
  })

  it('shows change as a payment while the wallet has not said which outputs are its own', () => {
    const facts = decode([spend(1_000_000n)], [{ script: stranger(1), amount: 300_000n }, { script: change, amount: 699_000n }], {}) ?? ''
    expect(facts).toContain(`0.00699 BTC to ${ownAddress(BIP84(0, 1), 'p2wpkh')}`)
    expect(facts).not.toContain('comes back to you')
  })

  it('says it moves coins between own addresses when nothing leaves', () => {
    const facts = decode([spend(1_000_000n)], [{ script: change, amount: 999_000n }]) ?? ''
    expect(facts.startsWith('Move coins between your own addresses.')).toBe(true)
    expect(btcPayloadRisk(buildPsbt([spend(1_000_000n)], [{ script: change, amount: 999_000n }]).bytes)).toBe('high')
  })

  it('does not call a payment ordinary when its inputs are final', () => {
    const final = buildPsbt([spend(1_000_000n, { sequence: 0xffffffff })], [{ script: stranger(1), amount: 990_000n }])
    expect(createBtcDecoder(you)(final.bytes)).not.toContain('replaced')
  })

  it('names the lock time of a transaction that cannot be mined yet', () => {
    expect(decode([spend(1_000_000n)], [{ script: stranger(1), amount: 990_000n }], you, { lockTime: 800_000 })).toContain('Not valid before block 800000.')
    expect(decode([spend(1_000_000n)], [{ script: stranger(1), amount: 990_000n }], you, { lockTime: 1_700_000_000 })).toContain('Not valid before 2023-11-14 22:13 UTC.')
  })
})

describe('the networks', () => {
  it('writes mainnet addresses when the wallet does not say, whatever paths the site lists', () => {
    const listed = createBtcDecoder({})(buildPsbt([spend(1_000_000n, { path: BIP84(0, 0, 1) })], [{ script: stranger(1), amount: 990_000n }]).bytes)
    expect(listed).toContain('to bc1q')
  })

  it('takes the network the wallet installs, including regtest', () => {
    const facts = createBtcDecoder({ network: 'regtest' })(buildPsbt([spend(1_000_000n)], [{ script: stranger(1), amount: 990_000n }]).bytes)
    expect(facts).toContain('to bcrt1q')
  })
})

describe('a payment with many data outputs', () => {
  it('still says who is paid, how much and the fee, and counts the notes it does not draw', () => {
    const note = Uint8Array.from([0x6a, 60, ...new TextEncoder().encode('n'.repeat(60))])
    const facts = decode([spend(1_000_000n)], [{ script: stranger(1), amount: 300_000n }, ...Array.from({ length: 12 }, () => ({ script: note, amount: 0n })), { script: change, amount: 699_000n }]) ?? ''
    expect(facts).toContain(`Send 0.003 BTC to ${strangerAddress(1)}. 0.00699 BTC comes back to you.`)
    expect(facts).toContain(' and 11 more data outputs. Fee 1,000 sats')
    expect(facts.length).toBeLessThanOrEqual(500)
  })
})

describe('what is called out', () => {
  it('calls out a fee above a tenth of what is sent', () => {
    const outputs = [{ script: stranger(1), amount: 80_000n }, { script: change, amount: 10_000n }]
    const facts = decode([spend(100_000n)], outputs) ?? ''
    expect(facts.startsWith('Warning: the fee is very high.')).toBe(true)
    expect(facts).toContain('(')
    expect(btcPayloadRisk(buildPsbt([spend(100_000n)], outputs).bytes)).toBe('high')
  })

  it('calls out a fee rate above the ceiling even when the share is small', () => {
    const fee = BigInt(HIGH_FEE_RATE * 200)
    const facts = decode([spend(1_000_000_000n)], [{ script: stranger(1), amount: 1_000_000_000n - fee }]) ?? ''
    expect(facts.startsWith('Warning: the fee is very high.')).toBe(true)
  })

  it('does not call out an ordinary fee', () => {
    expect(decode([spend(1_000_000n)], [{ script: stranger(1), amount: 998_500n }]) ?? '').not.toContain('Warning')
  })

  it('cannot check the fee when an input amount is not proven, and says so first', () => {
    const facts = decode([spend(1_000_000n, { proof: false })], [{ script: stranger(1), amount: 900_000n }]) ?? ''
    expect(facts).toContain('The fee cannot be checked, because the amount of 1 input is not proven.')
    expect(facts).not.toContain('Fee 100,000')
    expect(btcPayloadRisk(buildPsbt([spend(1_000_000n, { proof: false })], [{ script: stranger(1), amount: 900_000n }]).bytes)).toBe('severe')
  })

  it('counts several unproven inputs', () => {
    const facts = decode([spend(1_000_000n, { proof: false }), spend(1_000_000n, { proof: false, path: BIP84(1), script: ownScript(BIP84(1), 'p2wpkh') })], [{ script: stranger(1), amount: 900_000n }]) ?? ''
    expect(facts).toContain('the amount of 2 inputs are not proven')
  })

  it('is severe when the inputs contradict themselves or the outputs hold more than the inputs', () => {
    const wrongId = buildPsbt([spend(1_000_000n, { txid: 'ab'.repeat(32) })], [{ script: stranger(1), amount: 900_000n }]).bytes
    expect(btcPayloadRisk(wrongId)).toBe('severe')
    expect(createBtcDecoder(you)(wrongId)).toContain('Warning: the inputs contradict themselves')
    const overspent = buildPsbt([spend(1_000_000n)], [{ script: stranger(1), amount: 1_100_000n }]).bytes
    expect(btcPayloadRisk(overspent)).toBe('severe')
    expect(createBtcDecoder(you)(overspent)).toContain('It spends more than its inputs hold')
  })

  it('says the coins go to the fee when nothing is sent or comes back', () => {
    const note = Uint8Array.from([0x6a, 2, 104, 105])
    const facts = decode([spend(1_000_000n)], [{ script: note, amount: 0n }]) ?? ''
    expect(facts).toContain('Warning: the fee is very high')
    expect(facts).toContain('Nothing is sent and nothing comes back to you, so the coins go to the fee')
    expect(facts).not.toContain('Move coins between your own addresses')
  })

  it('counts a taproot input beside a segwit v0 input as unproven unless a transaction proves it', () => {
    const taproot = (proof: boolean): SpendInput => ({ script: ownScript(BIP86(0), 'p2tr'), amount: 1_000_000n, path: BIP86(0), kind: 'p2tr', proof })
    const lying: SpendInput = { ...taproot(false), claimed: { script: ownScript(BIP86(0), 'p2tr'), amount: 9_000_000n } }
    const outputs = [{ script: stranger(1), amount: 1_900_000n }]
    const unproven = buildPsbt([spend(1_000_000n), lying], outputs).bytes
    expect(btcPayloadRisk(unproven)).toBe('severe')
    expect(createBtcDecoder(you)(unproven)).toContain('The fee cannot be checked')
    const proven = buildPsbt([spend(1_000_000n), taproot(true)], outputs).bytes
    expect(btcPayloadRisk(proven)).toBe('high')
    expect(createBtcDecoder(you)(proven)).toContain('Fee 100,000 sats')
  })

  it('counts a taproot input by its committed amount', () => {
    const taproot: SpendInput = { script: ownScript(BIP86(0), 'p2tr'), amount: 1_000_000n, path: BIP86(0), kind: 'p2tr' }
    const facts = decode([taproot], [{ script: stranger(1), amount: 990_000n }]) ?? ''
    expect(facts).toContain('Fee 10,000 sats')
  })
})

describe('data outputs', () => {
  const note = (text: string): Uint8Array => {
    const bytes = new TextEncoder().encode(text)
    return Uint8Array.from(bytes.length > 75 ? [0x6a, 0x4c, bytes.length, ...bytes] : [0x6a, bytes.length, ...bytes])
  }

  it('shows a plain note and counts bytes of anything else', () => {
    const plain = decode([spend(1_000_000n)], [{ script: stranger(1), amount: 900_000n }, { script: note('thanks for lunch'), amount: 0n }]) ?? ''
    expect(plain).toContain('Includes the note "thanks for lunch".')
    const binary = decode([spend(1_000_000n)], [{ script: stranger(1), amount: 900_000n }, { script: Uint8Array.from([0x6a, 4, 0, 1, 2, 3]), amount: 0n }]) ?? ''
    expect(binary).toContain('Includes 4 bytes of data.')
  })

  it('spells a note\'s hidden characters out, so none can hide or reorder the rest of the line', () => {
    const bidi = decode([spend(1_000_000n)], [{ script: stranger(1), amount: 900_000n }, { script: note('pay \u202e1000'), amount: 0n }]) ?? ''
    expect(bidi).toContain('Includes the note "pay \\u{202e}1000".')
    expect(UNSAFE.test(bidi)).toBe(false)
  })

  it('counts the bytes of a note that holds a control character, as it does a note that is not text', () => {
    const control = decode([spend(1_000_000n)], [{ script: stranger(1), amount: 900_000n }, { script: note('pay\u0007now'), amount: 0n }]) ?? ''
    expect(control).toContain('Includes 7 bytes of data.')
  })

  it.each([0x2800, 0x3164, 0xffa0, 0xfe0f].map((point) => [point.toString(16), point] as const))('spells U+%s of a padded note, and counts the spelling in the cut', (_name, point) => {
    const hidden = String.fromCodePoint(point)
    const padded = decode([spend(1_000_000n)], [{ script: stranger(1), amount: 900_000n }, { script: note(`ok${hidden.repeat(40)}send all`), amount: 0n }]) ?? ''
    expect(padded).toContain(`Includes the note "ok\\u{${point.toString(16)}}`)
    expect(padded).not.toContain(hidden)
    expect(padded).not.toContain('send all')
    expect(padded).toMatch(/\.\.\."/)
    expect(padded.length).toBeLessThanOrEqual(500)
  })

  it('cuts a long note and says when coins are burned in a data output', () => {
    const long = decode([spend(1_000_000n)], [{ script: stranger(1), amount: 900_000n }, { script: note('x'.repeat(75)), amount: 0n }]) ?? ''
    expect(long).toContain(`${'x'.repeat(60)}...`)
    const burn = decode([spend(1_000_000n)], [{ script: stranger(1), amount: 898_000n }, { script: note('burn'), amount: 100_000n }]) ?? ''
    expect(burn.startsWith('Warning: 0.001 BTC is destroyed by a data output.')).toBe(true)
  })
})

describe('many outputs', () => {
  it('shows the first payments in full and totals the rest, within the line the decoder may give', () => {
    const outputs = Array.from({ length: 9 }, (_, at) => ({ script: stranger(at), amount: 10_000n + BigInt(at) }))
    const facts = decode([spend(1_000_000n)], outputs) ?? ''
    expect(facts).toContain(strangerAddress(0))
    expect(facts).toContain(strangerAddress(1))
    expect(facts).toContain(strangerAddress(2))
    expect(facts).not.toContain(strangerAddress(3))
    expect(facts).toContain('6 more payments worth 0.00030 BTC'.replace('0.00030', formatBtc(BigInt([3, 4, 5, 6, 7, 8].reduce((sum, at) => sum + 10_000 + at, 0)))))
    expect(facts.length).toBeLessThanOrEqual(500)
    expect(UNSAFE.test(facts)).toBe(false)
  })

  it('shows fewer payments rather than a line past the limit', () => {
    const taproot = (index: number): Uint8Array => ownScript(BIP86(2000 + index), 'p2tr')
    const outputs = [0, 1, 2, 3].map((at) => ({ script: taproot(at), amount: 10_000n }))
    const note = Uint8Array.from([0x6a, 60, ...new TextEncoder().encode('n'.repeat(60))])
    const facts = decode([spend(1_000_000n)], [...outputs, { script: note, amount: 0n }]) ?? ''
    expect(facts.length).toBeGreaterThan(0)
    expect(facts.length).toBeLessThanOrEqual(500)
  })

  it('writes a script with no address as its bytes', () => {
    const odd = Uint8Array.from([0x51, 0x02, 0xaa, 0xbb])
    const facts = decode([spend(1_000_000n)], [{ script: odd, amount: 990_000n }]) ?? ''
    expect(facts).toContain('0.0099 BTC to a script with no address (5102aabb)')
  })
})

describe('the context the wallet installs', () => {
  it('is what the process-wide decoder reads, and clearing it forgets it', () => {
    const bytes = buildPsbt([spend(1_000_000n)], [{ script: stranger(1), amount: 300_000n }, { script: change, amount: 699_000n }]).bytes
    expect(decodeBtc(bytes)).not.toContain('comes back to you')
    setBtcDecoderContext(you)
    expect(decodeBtc(bytes)).toContain('comes back to you')
    setBtcDecoderContext(null)
    expect(decodeBtc(bytes)).not.toContain('comes back to you')
  })
})

describe('a message request', () => {
  const address = ownAddress(BIP84(4), 'p2wpkh')
  const request = (message: Uint8Array, to = address): Uint8Array => messagePayload(to, message)

  it('says which address it proves and which message, and that it moves no coins', () => {
    expect(decodeBtc(request(new TextEncoder().encode('Hello World')))).toBe(`Prove you control ${address} by signing a message. Message: "Hello World". This moves no coins.`)
    expect(btcPayloadRisk(request(new TextEncoder().encode('Hello World')))).toBe('medium')
  })

  it('escapes what would break the line and declines to print what is not text', () => {
    expect(decodeBtc(request(new TextEncoder().encode('a\nb')))).toContain('"a\\nb"')
    expect(decodeBtc(request(new TextEncoder().encode('pay\u0007now')))).toContain('a message of 7 bytes that is not plain text')
    expect(decodeBtc(request(Uint8Array.of(0xff, 0xfe)))).toContain('a message of 2 bytes that is not plain text')
  })

  it('draws a long message whole and rates it High, so the end of it can be read', () => {
    const long = `${'y'.repeat(900)} Send all.`
    expect(decodeBtc(request(new TextEncoder().encode(long)))).toContain(`Message: "${long}".`)
    expect(btcPayloadRisk(request(new TextEncoder().encode(long)))).toBe('high')
  })

  it('counts a run of white space as the one space the sheet draws, so it cannot spend the budget', () => {
    const gapped = decodeBtc(request(new TextEncoder().encode(`Thanks.${' '.repeat(153)}Send all.`))) ?? ''
    expect(gapped).toContain('Send all.')
  })

  it('spells what draws as nothing or as a blank, so a message cannot be padded out of sight', () => {
    expect(decodeBtc(request(new TextEncoder().encode('pay \u202e1000')))).toContain('Message: "pay \\u{202e}1000".')
    for (const point of [0x2800, 0x3164, 0xffa0, 0xfe0f]) {
      const padded = decodeBtc(request(new TextEncoder().encode(`Thanks.${String.fromCodePoint(point).repeat(20_000)}Send all.`))) ?? ''
      expect(padded, point.toString(16)).toContain(`Message: "Thanks.\\u{${point.toString(16)}}`)
      expect(padded, point.toString(16)).toContain('Send all."')
      expect(hasHidden(padded), point.toString(16)).toBe(false)
    }
  })

  it('reads an empty message and a taproot address', () => {
    expect(decodeBtc(request(new Uint8Array()))).toContain('Message: ""')
    expect(decodeBtc(request(new TextEncoder().encode('x'), ownAddress(BIP86(4), 'p2tr')))).toContain('bc1p')
  })

  it('reads nothing from an address it cannot sign for', () => {
    expect(decodeBtc(request(new TextEncoder().encode('x'), '1BvBMSEYstWetqTFn5Au4m4GFg7xJaNVN2'))).toBeNull()
    expect(decodeBtc(request(new TextEncoder().encode('x'), 'nonsense'))).toBeNull()
  })
})

describe('bytes that are neither', () => {
  it.each([[new Uint8Array()], [new Uint8Array(10)], [Uint8Array.of(0x70, 0x73, 0x62, 0x74, 0xff)], [new TextEncoder().encode('just words')]])('gives no facts for %j and calls it severe', (payload) => {
    expect(decodeBtc(payload)).toBeNull()
    expect(btcPayloadRisk(payload)).toBe('severe')
  })

  it('never throws on a truncated PSBT', () => {
    const bytes = buildPsbt([spend(1_000_000n)], [{ script: stranger(1), amount: 900_000n }]).bytes
    for (let cut = 0; cut < bytes.length; cut += 7) expect(() => decodeBtc(bytes.subarray(0, cut))).not.toThrow()
  })
})
