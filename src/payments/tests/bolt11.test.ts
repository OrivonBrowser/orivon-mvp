import { bech32, hex } from '@scure/base'
import { describe, expect, it } from 'vitest'
import { Bolt11Error, MAX_INVOICE_CHARS, decodeBolt11, parseHrp } from '../bolt11.js'
import type { Bolt11Failure } from '../bolt11.js'
import vectors from '../bolt11-vectors.json'
import { TEST_PAYEE, buildInvoice, deltaField, descriptionField, descriptionHashField, expiryField, featuresField, hashField, payeeField, paymentHashField, secretField, validInvoice } from './invoice-builder.js'

const HASH = new Uint8Array(32).map((_, i) => i)

const reasonOf = (text: string): Bolt11Failure | undefined => {
  try {
    decodeBolt11(text)
    return undefined
  } catch (error) {
    if (error instanceof Bolt11Error) return error.reason
    throw error
  }
}

describe('the invoices BOLT 11 publishes', () => {
  for (const row of vectors.valid) {
    it(`reads ${row.id}`, () => {
      const invoice = decodeBolt11(row.invoice)
      expect(invoice.hrp).toBe(row.hrp)
      expect(invoice.amountMsat).toBe(row.amountMsat === null ? null : BigInt(row.amountMsat))
      expect(invoice.timestamp).toBe(row.timestamp)
      expect(invoice.expirySeconds).toBe(row.expirySeconds)
      expect(invoice.expiresAt).toBe(row.timestamp + row.expirySeconds)
      expect(invoice.minFinalCltvExpiryDelta).toBe(row.minFinalCltvExpiryDelta)
      expect(hex.encode(invoice.paymentHash)).toBe(row.paymentHash)
      expect(hex.encode(invoice.paymentSecret)).toBe(row.paymentSecret)
      if (row.payee !== null) expect(hex.encode(invoice.payee)).toBe(row.payee)
      expect(invoice.description).toBe('description' in row ? row.description : null)
      expect(invoice.descriptionHash === null ? null : hex.encode(invoice.descriptionHash)).toBe('descriptionHash' in row ? row.descriptionHash : null)
    })
  }

  for (const row of vectors.invalid) {
    it(`refuses ${row.id}: ${row.reason}`, () => {
      expect(reasonOf(row.invoice)).toBeDefined()
    })
  }

  it('names the network from the prefix, and the regtest and signet prefixes are not read as the mainnet or testnet ones', () => {
    for (const row of vectors.amounts) expect(parseHrp(row.hrp)).toEqual({ network: row.network, amountMsat: row.amountMsat === null ? null : BigInt(row.amountMsat) })
  })

  it('refuses a human-readable part with an amount or a currency BOLT 11 does not define', () => {
    for (const row of vectors.badAmounts) expect(() => parseHrp(row.hrp), `${row.hrp}: ${row.reason}`).toThrow(Bolt11Error)
  })
})

describe('an invoice whose fixed-size field is the wrong size', () => {
  const real = paymentHashField(HASH)
  const short = { type: 1, words: real.words.slice(0, 51) }
  const long = { type: 1, words: [...real.words, 0] }

  it('is refused when a short payment hash comes before the real one, so the short one cannot be read as the hash', () => {
    expect(reasonOf(buildInvoice({ fields: [short, real, secretField(), descriptionField('x')] }))).toBe('p')
    expect(reasonOf(buildInvoice({ fields: [long, real, secretField(), descriptionField('x')] }))).toBe('p')
  })

  it('is refused when the short payment hash comes after the real one', () => {
    expect(reasonOf(buildInvoice({ fields: [real, short, secretField(), descriptionField('x')] }))).toBe('p')
  })

  it('is refused for a secret, a description hash and a payee key of the wrong size', () => {
    expect(reasonOf(buildInvoice({ fields: [real, { type: 16, words: secretField().words.slice(1) }, descriptionField('x')] }))).toBe('s')
    expect(reasonOf(buildInvoice({ fields: [real, secretField(), { type: 23, words: descriptionHashField(HASH).words.slice(1) }] }))).toBe('field')
    expect(reasonOf(buildInvoice({ fields: [real, secretField(), descriptionField('x'), { type: 19, words: payeeField(TEST_PAYEE).words.slice(1) }] }))).toBe('field')
  })

  it('is refused when a field claims more words than the invoice has', () => {
    expect(reasonOf(buildInvoice({ fields: [real, secretField(), descriptionField('x'), { type: 13, words: [1, 2], claimedLength: 500 }] }))).toBe('truncated')
  })
})

describe('an invoice with a missing, doubled or malformed field', () => {
  const base = [paymentHashField(HASH), secretField(), descriptionField('a')]

  it('needs exactly one payment hash, one secret and one description or description hash', () => {
    expect(reasonOf(buildInvoice({ fields: base }))).toBeUndefined()
    expect(reasonOf(buildInvoice({ fields: base.slice(1) }))).toBe('p')
    expect(reasonOf(buildInvoice({ fields: [base[0] as never, base[2] as never] }))).toBe('s')
    expect(reasonOf(buildInvoice({ fields: base.slice(0, 2) }))).toBe('description')
    expect(reasonOf(buildInvoice({ fields: [...base, descriptionHashField(HASH)] }))).toBe('description')
    expect(reasonOf(buildInvoice({ fields: [...base, descriptionField('b')] }))).toBe('duplicate')
    expect(reasonOf(buildInvoice({ fields: [...base, paymentHashField(HASH)] }))).toBe('p')
    expect(reasonOf(buildInvoice({ fields: [...base, secretField()] }))).toBe('s')
  })

  it('accepts a description that is empty, and refuses one that is not UTF-8', () => {
    expect(decodeBolt11(buildInvoice({ fields: [base[0] as never, base[1] as never, descriptionField('')] })).description).toBe('')
    expect(reasonOf(buildInvoice({ fields: [base[0] as never, base[1] as never, hashField(13, Uint8Array.from([0xff, 0xfe]))] }))).toBe('description')
  })

  it('refuses padding that is not zero', () => {
    const real = paymentHashField(HASH)
    const last = real.words.length - 1
    const dirty = { type: 1, words: real.words.map((word, i) => (i === last ? word | 1 : word)) }
    expect(reasonOf(buildInvoice({ fields: [dirty, secretField(), descriptionField('a')] }))).toBe('field')
  })

  it('ignores a field it does not know, and a route or a fallback address', () => {
    expect(reasonOf(buildInvoice({ fields: [...base, { type: 2, words: [0, 0, 0] }, { type: 9, words: [19, ...new Array<number>(32).fill(0)] }, { type: 3, words: [1, 2, 3] }, { type: 27, words: [1, 2, 3] }] }))).toBeUndefined()
  })

  it('reads the expiry and the final delta, and their defaults', () => {
    const plain = decodeBolt11(buildInvoice({ fields: base }))
    expect([plain.expirySeconds, plain.minFinalCltvExpiryDelta]).toEqual([3600, 18])
    const set = decodeBolt11(buildInvoice({ timestamp: 1000, fields: [...base, expiryField(90), deltaField(144)] }))
    expect([set.expirySeconds, set.expiresAt, set.minFinalCltvExpiryDelta]).toEqual([90, 1090, 144])
    expect(reasonOf(buildInvoice({ fields: [...base, expiryField(90), expiryField(91)] }))).toBe('duplicate')
    expect(reasonOf(buildInvoice({ fields: [...base, { type: 6, words: new Array<number>(9).fill(1) }] }))).toBe('field')
  })

  it('refuses an unknown required feature and ignores an unknown optional one', () => {
    expect(reasonOf(buildInvoice({ fields: [...base, featuresField([8, 14, 48, 99])] }))).toBeUndefined()
    expect(reasonOf(buildInvoice({ fields: [...base, featuresField([8, 14, 100])] }))).toBe('features')
    expect(reasonOf(buildInvoice({ fields: [...base, featuresField([2])] }))).toBe('features')
  })
})

describe('the signature', () => {
  const base = [paymentHashField(HASH), secretField(), descriptionField('a')]

  it('names the payee by recovery when there is no payee field', () => {
    expect(hex.encode(decodeBolt11(buildInvoice({ fields: base })).payee)).toBe(hex.encode(TEST_PAYEE))
  })

  it('is verified against the payee field when there is one, not recovered', () => {
    const named = decodeBolt11(buildInvoice({ fields: [...base, payeeField(TEST_PAYEE)] }))
    expect(hex.encode(named.payee)).toBe(hex.encode(TEST_PAYEE))
    const other = new Uint8Array(32).fill(9)
    const otherPublic = buildInvoice({ fields: base, key: other })
    expect(hex.encode(decodeBolt11(otherPublic).payee)).not.toBe(hex.encode(TEST_PAYEE))
    // The payee field names a key that did not sign: a recovery would have taken the signer, a verification refuses.
    expect(reasonOf(buildInvoice({ fields: [...base, payeeField(TEST_PAYEE)], key: other }))).toBe('signature')
  })

  it('refuses a recovery id outside 0 to 3', () => {
    expect(reasonOf(buildInvoice({ fields: base, recovery: 4 }))).toBe('signature')
  })

  it('refuses an invoice whose amount was changed after it was signed, when the payee field says who signed', () => {
    const signed = buildInvoice({ hrp: 'lnbc1000n', fields: [...base, payeeField(TEST_PAYEE)] })
    const { words } = bech32.decode(signed as `${string}1${string}`, false)
    expect(reasonOf(bech32.encode('lnbc9000n', words, false))).toBe('signature')
    // Without the field the payee is whoever the changed data recovers, never the one who signed.
    const bare = buildInvoice({ hrp: 'lnbc1000n', fields: base })
    const changed = bech32.encode('lnbc9000n', bech32.decode(bare as `${string}1${string}`, false).words, false)
    expect(hex.encode(decodeBolt11(changed).payee)).not.toBe(hex.encode(TEST_PAYEE))
  })

  it('refuses a string whose checksum does not match', () => {
    const text = validInvoice({ hash: HASH, amountSats: 1000 })
    expect(reasonOf(`${text.slice(0, 40)}${text[40] === 'q' ? 'p' : 'q'}${text.slice(41)}`)).toBe('bech32')
  })
})

describe('the string', () => {
  it('is read in upper case and refused in mixed case', () => {
    const text = validInvoice({ hash: HASH, amountSats: 2100 })
    expect(decodeBolt11(text.toUpperCase()).amountMsat).toBe(2_100_000n)
    expect(reasonOf(`${text.slice(0, 20).toUpperCase()}${text.slice(20)}`)).toBe('bech32')
  })

  it('is read past the 90 characters a plain bech32 string is limited to, and refused past this reader\'s own bound', () => {
    const long = validInvoice({ hash: HASH, amountSats: 2100, extra: [{ type: 3, words: new Array<number>(900).fill(1) }] })
    expect(long.length).toBeGreaterThan(90)
    expect(reasonOf(long)).toBeUndefined()
    expect(reasonOf('lnbc1'.padEnd(MAX_INVOICE_CHARS + 1, 'q'))).toBe('too-long')
    expect(reasonOf(42 as unknown as string)).toBe('too-long')
    expect(reasonOf('')).toBe('bech32')
  })

  it('names the amount in millisatoshis and the network of what it reads', () => {
    const invoice = decodeBolt11(validInvoice({ hash: HASH, amountSats: 21_000 }))
    expect([invoice.network, invoice.amountMsat]).toEqual(['bitcoin', 21_000_000n])
    expect(decodeBolt11(validInvoice({ hash: HASH, hrp: 'lnbcrt21u' })).network).toBe('regtest')
    expect(decodeBolt11(validInvoice({ hash: HASH, hrp: 'lntbs21u' })).network).toBe('signet')
  })
})
