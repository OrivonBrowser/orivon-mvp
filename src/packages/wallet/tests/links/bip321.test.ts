import { describe, expect, it } from 'vitest'
import { isPlainBitcoinUri, isWellFormedBitcoinUri, parseBitcoinUri } from '../../links/bip321.js'
import { bech32Of, wordsOf } from './encode.js'

const E_ACUTE = String.fromCharCode(233)

// Addresses written out as BIP-173, BIP-350 and the Bitcoin wiki publish them.
const P2PKH = '1BoatSLRHtKNngkdXEeobR76b53LETtpyT'
const GENESIS = '1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa'
const P2SH = '3J98t1WpEZ73CNmQviecrnyiWrnqRhWNLy'
const TESTNET_P2PKH = 'mipcBbFg9gMiCh81Kj8tqqdgoZub1ZJRfn'
const BECH32_V0 = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4'
const BECH32_V0_TESTNET = 'tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx'
const BECH32_V0_32 = 'bc1qrp33g0q5c5txsp9arysrx4k6zdkfs4nce4xj0gdcccefvpysxf3qccfmv3'
const TAPROOT = 'bc1p0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7vqzk5jj0'

// Built, not copied: a spec only describes their length and prefix.
const INVOICE = bech32Of('lnbc2500u', Array.from({ length: 120 }, (_, i) => (i * 7) % 32))
const TESTNET_INVOICE = bech32Of('lntb1u', Array.from({ length: 120 }, (_, i) => (i * 5) % 32))
const OFFER = `lno1${'qpzry9x8gf2tvdw0s3jn54khce6mua7l'.repeat(2)}`
const SILENT = bech32Of('sp', [0, ...wordsOf(Array.from({ length: 66 }, (_, i) => i))], 'bech32m')
const TESTNET_SILENT = bech32Of('tsp', [0, ...wordsOf(Array.from({ length: 66 }, (_, i) => i))], 'bech32m')

describe('parseBitcoinUri: what it accepts', () => {
  it('reads the BIP-21 examples', () => {
    expect(parseBitcoinUri(`bitcoin:${P2PKH}`)).toEqual({ ok: true, value: { address: P2PKH, segwit: [], other: {}, network: 'mainnet' } })
    const request = parseBitcoinUri(`bitcoin:${GENESIS}?amount=20.3&label=Luke-Jr`)
    expect(request).toMatchObject({ ok: true, value: { address: GENESIS, amount: '20.3', amountSats: 2_030_000_000, label: 'Luke-Jr' } })
    const full = parseBitcoinUri(`bitcoin:${GENESIS}?amount=50&label=Luke-Jr&message=Donation%20for%20project%20xyz`)
    expect(full).toMatchObject({ ok: true, value: { amount: '50', amountSats: 5_000_000_000, label: 'Luke-Jr', message: 'Donation for project xyz' } })
  })

  it.each([
    [P2PKH, 'mainnet'], [P2SH, 'mainnet'], [TESTNET_P2PKH, 'testnet'],
    [BECH32_V0, 'mainnet'], [BECH32_V0_32, 'mainnet'], [TAPROOT, 'mainnet'], [BECH32_V0_TESTNET, 'testnet']
  ])('accepts the address %s and names its network', (address, network) => {
    expect(parseBitcoinUri(`bitcoin:${address}`)).toMatchObject({ ok: true, value: { address, network } })
  })

  it('is case-insensitive in the scheme and the parameter names, and reads an upper-case QR form', () => {
    expect(parseBitcoinUri(`BITCOIN:${BECH32_V0.toUpperCase()}?AMOUNT=1&Label=a`)).toMatchObject({ ok: true, value: { address: BECH32_V0, amount: '1', label: 'a' } })
    expect(parseBitcoinUri(`BiTcOiN:${P2PKH}`).ok).toBe(true)
  })

  it('needs no address when a payment parameter is there', () => {
    expect(parseBitcoinUri(`bitcoin:?lightning=${INVOICE}`)).toMatchObject({ ok: true, value: { lightning: INVOICE, network: 'mainnet' } })
    expect(parseBitcoinUri(`bitcoin:?lno=${OFFER}`)).toMatchObject({ ok: true, value: { lno: OFFER } })
    expect(parseBitcoinUri(`bitcoin:?sp=${SILENT}`)).toMatchObject({ ok: true, value: { sp: SILENT, network: 'mainnet' } })
    expect(parseBitcoinUri(`bitcoin:?bc=${BECH32_V0}&amount=0.001`)).toMatchObject({ ok: true, value: { segwit: [BECH32_V0], amountSats: 100_000 } })
    expect(parseBitcoinUri(`bitcoin:?tb=${BECH32_V0_TESTNET}`)).toMatchObject({ ok: true, value: { segwit: [BECH32_V0_TESTNET], network: 'testnet' } })
    expect(parseBitcoinUri(`bitcoin:?sp=${TESTNET_SILENT}`)).toMatchObject({ ok: true, value: { network: 'testnet' } })
  })

  it('carries an address and its fallbacks together when they agree on the network', () => {
    const uri = `bitcoin:${BECH32_V0}?amount=0.01&lightning=${INVOICE}&lno=${OFFER}&sp=${SILENT}`
    expect(parseBitcoinUri(uri)).toMatchObject({ ok: true, value: { address: BECH32_V0, lightning: INVOICE, lno: OFFER, sp: SILENT, network: 'mainnet' } })
  })

  it('keeps a parameter it does not know, and decodes values as UTF-8', () => {
    expect(parseBitcoinUri(`bitcoin:${P2PKH}?pj=https%3A%2F%2Fpay.example%2Fpj&label=Caf%C3%A9%2B%20x`)).toMatchObject({
      ok: true, value: { label: `Caf${E_ACUTE}+ x`, other: { pj: ['https://pay.example/pj'] } }
    })
  })

  it.each([
    ['a line feed', '%0A', '\n'],
    ['a tab', '%09', '\t'],
    ['a line separator', '%E2%80%A8', '\u2028'],
    ['a right-to-left override', '%E2%80%AE', '\u202e'],
    ['a control character', '%00', '\u0000']
  ])('reads %s in a label and in a message as the page sent it, for the payment sheet to spell', (_name, escape, character) => {
    expect(parseBitcoinUri(`bitcoin:${P2PKH}?label=a${escape}b&message=c${escape}d`)).toMatchObject({
      ok: true, value: { label: `a${character}b`, message: `c${character}d` }
    })
  })

  it('lets bc= repeat, upper-case QR form included, and keeps every repeat of an unknown key', () => {
    expect(parseBitcoinUri(`bitcoin:?bc=${BECH32_V0}&bc=${TAPROOT}`)).toMatchObject({ ok: true, value: { segwit: [BECH32_V0, TAPROOT], network: 'mainnet' } })
    expect(parseBitcoinUri(`BITCOIN:?BC=${BECH32_V0.toUpperCase()}&BC=${TAPROOT.toUpperCase()}`)).toMatchObject({ ok: true, value: { segwit: [BECH32_V0, TAPROOT] } })
    expect(parseBitcoinUri(`bitcoin:${P2PKH}?x=1&x=2`)).toMatchObject({ ok: true, value: { other: { x: ['1', '2'] } } })
    // A name every object already carries is a parameter it does not know, like any other.
    expect(parseBitcoinUri(`bitcoin:${P2PKH}?constructor=1&constructor=2`)).toMatchObject({ ok: true, value: { other: { constructor: ['1', '2'] } } })
    expect(isPlainBitcoinUri(`bitcoin:${P2PKH}?constructor=1`)).toBe(true)
  })

  it('reads a pay= private payment address as the only payment instruction', () => {
    const pay = bech32Of('pay', [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], 'bech32m')
    expect(parseBitcoinUri(`bitcoin:?pay=${pay}`)).toMatchObject({ ok: true, value: { pay } })
  })

  it('reads the first of a repeated lightning invoice', () => {
    expect(parseBitcoinUri(`bitcoin:?lightning=${INVOICE}&lightning=${TESTNET_INVOICE}`).ok).toBe(false)
    expect(parseBitcoinUri(`bitcoin:?lightning=${INVOICE}&lightning=${INVOICE}`)).toMatchObject({ ok: true, value: { lightning: INVOICE } })
  })

  it.each(['0', '0.00000001', '21000000', '20999999.99999999', '1.5', '100'])('accepts the amount %s', (amount) => {
    expect(parseBitcoinUri(`bitcoin:${P2PKH}?amount=${amount}`).ok).toBe(true)
  })
})

describe('parseBitcoinUri: what it refuses', () => {
  const SHORT_INVOICE = bech32Of('lnbc1u', [1, 2, 3])
  const WRONG_VARIANT_V0 = bech32Of('bc', [0, ...wordsOf(Array.from({ length: 20 }, () => 1))], 'bech32m')
  const WRONG_VARIANT_V1 = bech32Of('bc', [1, ...wordsOf(Array.from({ length: 32 }, () => 1))])
  const BAD_V0_LENGTH = bech32Of('bc', [0, ...wordsOf(Array.from({ length: 21 }, () => 1))])
  const OVERSIZED_V1 = bech32Of('bc', [1, ...wordsOf(Array.from({ length: 41 }, () => 1))], 'bech32m')
  const V17 = bech32Of('bc', [17, ...wordsOf(Array.from({ length: 20 }, () => 1))], 'bech32m')
  const SHORT_SILENT = bech32Of('sp', [0, ...wordsOf(Array.from({ length: 60 }, () => 1))], 'bech32m')
  const SILENT_V31 = bech32Of('sp', [31, ...wordsOf(Array.from({ length: 66 }, () => 1))], 'bech32m')
  const BECH32_SILENT = bech32Of('sp', [0, ...wordsOf(Array.from({ length: 66 }, () => 1))])
  const flip = (text: string, at: number): string => text.slice(0, at) + (text[at] === 'q' ? 'p' : 'q') + text.slice(at + 1)

  const table: Array<[string, string]> = [
    ['an empty string', ''],
    ['no scheme', P2PKH],
    ['another scheme', `litecoin:${P2PKH}`],
    ['a scheme with a slash path', `bitcoin://${P2PKH}`],
    ['no address and no parameters', 'bitcoin:'],
    ['a bare question mark', `bitcoin:${P2PKH}?`],
    ['parameters but no payment', 'bitcoin:?amount=1&label=x'],
    ['a fragment', `bitcoin:${P2PKH}#top`],
    ['whitespace inside', `bitcoin:${P2PKH} ?amount=1`],
    ['a newline at the end', `bitcoin:${P2PKH}\n`],
    ['a raw non-ASCII character', `bitcoin:${P2PKH}?label=Caf${E_ACUTE}`],
    ['a legacy checksum off by one character', `bitcoin:${flip(P2PKH, 10)}`],
    ['a truncated legacy address', `bitcoin:${P2PKH.slice(0, -1)}`],
    ['a base58 character that does not exist', `bitcoin:${P2PKH.slice(0, -1)}0`],
    ['an address with a percent escape', `bitcoin:${P2PKH.slice(0, 5)}%41${P2PKH.slice(6)}`],
    ['a bech32 checksum off by one character', `bitcoin:${flip(BECH32_V0, 20)}`],
    ['a mixed-case bech32 address', `bitcoin:${BECH32_V0.slice(0, 10).toUpperCase()}${BECH32_V0.slice(10)}`],
    ['witness v0 under bech32m', `bitcoin:${WRONG_VARIANT_V0}`],
    ['witness v1 under bech32', `bitcoin:${WRONG_VARIANT_V1}`],
    ['a witness v0 program of 21 bytes', `bitcoin:${BAD_V0_LENGTH}`],
    ['a witness program of 41 bytes', `bitcoin:${OVERSIZED_V1}`],
    ['witness version 17', `bitcoin:${V17}`],
    ['an amount with an exponent', `bitcoin:${P2PKH}?amount=1e3`],
    ['a negative amount', `bitcoin:${P2PKH}?amount=-1`],
    ['an amount with nine decimals', `bitcoin:${P2PKH}?amount=0.123456789`],
    ['an amount with a trailing point', `bitcoin:${P2PKH}?amount=1.`],
    ['an amount with no integer part', `bitcoin:${P2PKH}?amount=.5`],
    ['an amount with a leading zero', `bitcoin:${P2PKH}?amount=01`],
    ['an amount above the supply', `bitcoin:${P2PKH}?amount=21000000.00000001`],
    ['an amount with a comma', `bitcoin:${P2PKH}?amount=1,5`],
    ['an empty amount', `bitcoin:${P2PKH}?amount=`],
    ['an amount in hex', `bitcoin:${P2PKH}?amount=0x10`],
    ['an unknown required parameter', `bitcoin:${P2PKH}?req-foo=1`],
    ['a required parameter named like a known one', `bitcoin:${P2PKH}?req-amount=1`],
    ['a required parameter in another case', `bitcoin:${P2PKH}?REQ-foo=1`],
    ['a repeated amount', `bitcoin:${P2PKH}?amount=1&amount=2`],
    ['a pay parameter with a bad checksum', `bitcoin:?pay=${flip(bech32Of('pay', [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], 'bech32m'), 10)}`],
    ['a repeated parameter in another case', `bitcoin:${P2PKH}?label=a&LABEL=b`],
    ['a parameter with no value separator', `bitcoin:${P2PKH}?label`],
    ['a parameter with no name', `bitcoin:${P2PKH}?=x`],
    ['an empty parameter between separators', `bitcoin:${P2PKH}?amount=1&&label=x`],
    ['a trailing separator', `bitcoin:${P2PKH}?amount=1&`],
    ['a semicolon separator', `bitcoin:${P2PKH}?amount=1;label=x`],
    ['a second question mark', `bitcoin:${P2PKH}?label=a?b=c`],
    ['a bad percent escape', `bitcoin:${P2PKH}?label=%zz`],
    ['a lone percent', `bitcoin:${P2PKH}?label=100%`],
    ['an invalid UTF-8 escape', `bitcoin:${P2PKH}?label=%ff%fe`],
    ['a control character in a parameter name', `bitcoin:${P2PKH}?la%00bel=x`],
    ['a control character in an unknown parameter', `bitcoin:${P2PKH}?note=a%00b`],
    ['a newline in an unknown parameter', `bitcoin:${P2PKH}?note=a%0Ab`],
    ['a right-to-left override in an unknown parameter', `bitcoin:${P2PKH}?note=a%E2%80%AEb`],
    ['a line separator in an amount', `bitcoin:${P2PKH}?amount=1%E2%80%A8`],
    ['a bad escape in a label', `bitcoin:${P2PKH}?label=a%0`],
    ['a parameter name with a bad character', `bitcoin:${P2PKH}?la%20bel=x`],
    ['a parameter name that starts with a dash', `bitcoin:${P2PKH}?-x=1`],
    ['an invoice with a wrong checksum', `bitcoin:?lightning=${flip(INVOICE, 12)}`],
    ['an invoice too short to hold a signature', `bitcoin:?lightning=${SHORT_INVOICE}`],
    ['an invoice under a made-up prefix', `bitcoin:?lightning=${bech32Of('lnxx1u', Array.from({ length: 120 }, () => 1))}`],
    ['an empty invoice', 'bitcoin:?lightning='],
    ['an offer with a character outside the charset', `bitcoin:?lno=lno1${'b'.repeat(30)}`],
    ['an offer too short', 'bitcoin:?lno=lno1qqqq'],
    ['an offer in mixed case', `bitcoin:?lno=${OFFER.slice(0, 20)}${OFFER.slice(20).toUpperCase()}`],
    ['a silent payment address of the wrong length', `bitcoin:?sp=${SHORT_SILENT}`],
    ['a silent payment address of version 31', `bitcoin:?sp=${SILENT_V31}`],
    ['a silent payment address under bech32', `bitcoin:?sp=${BECH32_SILENT}`],
    ['a segwit address given as tb= on mainnet', `bitcoin:?tb=${BECH32_V0}`],
    ['a legacy address given as bc=', `bitcoin:?bc=${P2PKH}`],
    ['a mainnet address and a testnet invoice', `bitcoin:${BECH32_V0}?lightning=${TESTNET_INVOICE}`],
    ['a mainnet address and a testnet address parameter', `bitcoin:${BECH32_V0}?tb=${BECH32_V0_TESTNET}`],
    ['a testnet address and a mainnet silent payment address', `bitcoin:${TESTNET_P2PKH}?sp=${SILENT}`],
    ['a link of 4097 characters', `bitcoin:${P2PKH}?label=${'a'.repeat(4097)}`]
  ]

  it.each(table)('refuses %s', (_name, uri) => {
    const result = parseBitcoinUri(uri)
    expect(result.ok, uri).toBe(false)
  })

  it('gives a reason for a refusal', () => {
    expect(parseBitcoinUri(`bitcoin:${P2PKH}?req-foo=1`)).toEqual({ ok: false, reason: 'required parameter not understood' })
  })
})

describe('isPlainBitcoinUri: what a program or an app may be handed', () => {
  it('refuses a label or a message that holds a control, line break or bidirectional character, which the payment sheet alone reads', () => {
    for (const [query, character] of [['message=Refund%20%E2%80%AE0001', 'a right-to-left override'], ['label=Orivon%0AVerified', 'a line feed'], ['message=a%00b', 'a NUL'], ['label=a%09b', 'a tab'], ['message=a%E2%80%A9b', 'a paragraph separator']] as const) {
      const uri = `bitcoin:${P2PKH}?amount=1&${query}`
      expect(isWellFormedBitcoinUri(uri), character).toBe(true)
      expect(isPlainBitcoinUri(uri), character).toBe(false)
    }
  })

  it.each([
    ['a left-to-right mark', '\u200e'], ['a right-to-left mark', '\u200f'], ['an Arabic letter mark', '\u061c'],
    ['a zero-width space', '\u200b'], ['a byte order mark', '\ufeff'], ['a word joiner', '\u2060'], ['a tag letter', '\u{e0041}'],
    ['a Braille blank', '\u2800'], ['a Hangul filler', '\u3164'], ['a private-use character', '\ue000']
  ])('refuses a label or a message that holds %s, which no program or app is told is there', (_name, character) => {
    for (const key of ['label', 'message']) {
      const uri = `bitcoin:${P2PKH}?amount=1&${key}=${encodeURIComponent(`a${character}b`)}`
      expect(isWellFormedBitcoinUri(uri)).toBe(true)
      expect(isPlainBitcoinUri(uri), key).toBe(false)
    }
  })

  it('refuses a right-to-left mark in a message of a segwit link', () => {
    expect(isPlainBitcoinUri('bitcoin:bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq?amount=0.001&message=a%E2%80%8Fb')).toBe(false)
  })

  it.each([
    ['a joined emoji', '\u{1F468}\u200d\u{1F469}\u200d\u{1F467}'], ['a Persian word with its non-joiner', '\u0645\u06cc\u200c\u062e\u0648\u0627\u0647\u0645'],
    ['an emoji presentation selector', 'Coffee \u2615\ufe0f'], ['an ideographic variation selector', '\u845b\u{e0100}']
  ])('hands off a label and a message with %s', (_name, text) => {
    for (const key of ['label', 'message']) expect(isPlainBitcoinUri(`bitcoin:${P2PKH}?amount=1&${key}=${encodeURIComponent(text)}`), key).toBe(true)
  })

  it.each([
    ['pop', 'pop=a%E2%80%8Fb'], ['an unknown parameter and a zero-width space', 'foo=a%E2%80%8Bb'], ['an unknown parameter and a byte order mark', 'foo=a%EF%BB%BFb'],
    ['an unknown parameter and an Arabic letter mark', 'foo=a%D8%9Cb'], ['an unknown parameter and a tag character', `foo=${encodeURIComponent('a\u{e0041}b')}`]
  ])('refuses a hidden character in %s, which is a value like any other handed on', (_name, query) => {
    const uri = `bitcoin:${P2PKH}?amount=1&${query}`
    expect(isWellFormedBitcoinUri(uri)).toBe(true)
    expect(isPlainBitcoinUri(uri)).toBe(false)
    expect(isPlainBitcoinUri(`bitcoin:${P2PKH}?amount=1&pop=https%3A%2F%2Fexample.com&foo=bar`)).toBe(true)
  })

  it.each([
    ['a long run of non-joiners and joiners', `a${'\u200c\u200d'.repeat(60)}`],
    ['120 variation selectors', `a${Array.from({ length: 120 }, (_, index) => String.fromCodePoint(0xe0100 + (index % 240))).join('')}`],
    ['three joiners in a row', 'a\u200c\u200c\u200c'], ['three variation selectors in a row', '\u845b\ufe00\ufe01\ufe02'],
    ['a joiner first', '\u200dabc'], ['a non-joiner first', '\u200cabc'], ['a variation selector first', '\ufe0fabc'], ['a Mongolian selector first', '\u180babc']
  ])('refuses %s in a label, a message and a parameter, which could carry words of their own', (_name, text) => {
    for (const key of ['label', 'message', 'foo']) expect(isPlainBitcoinUri(`bitcoin:${P2PKH}?amount=1&${key}=${encodeURIComponent(text)}`), key).toBe(false)
  })

  it.each([
    ['a joined family', '\u{1F468}\u200d\u{1F469}\u200d\u{1F467}'], ['a heart on fire', '\u2764\ufe0f\u200d\u{1F525}'], ['a rainbow flag', '\u{1F3F3}\ufe0f\u200d\u{1F308}'],
    ['an eye in a speech bubble', '\u{1F441}\ufe0f\u200d\u{1F5E8}\ufe0f'], ['a couple with a skin tone each', '\u{1F9D1}\u{1F3FB}\u200d\u2764\ufe0f\u200d\u{1F48B}\u200d\u{1F9D1}\u{1F3FC}'],
    ['a keycap', '1\ufe0f\u20e3'], ['a red heart', '\u2764\ufe0f'], ['a Persian word', '\u0645\u06cc\u200c\u062e\u0648\u0627\u0647\u0645'],
    ['a variation selector after a CJK character', '\u845b\u{e0100}'], ['a Mongolian free variation selector', '\u1820\u180b']
  ])('hands off %s in a label, a message and a parameter', (_name, text) => {
    for (const key of ['label', 'message', 'foo']) expect(isPlainBitcoinUri(`bitcoin:${P2PKH}?amount=1&${key}=${encodeURIComponent(text)}`), key).toBe(true)
    expect(isPlainBitcoinUri(`bitcoin:${P2PKH}?amount=1&message=${encodeURIComponent(`${text} ${text}`)}`)).toBe(true)
  })

  it.each([
    ['a soft hyphen', '\u00ad'], ['an Arabic number sign', '\u0600'], ['a zero-width space', '\u200b'], ['an unassigned code point', '\u0378'], ['a Mongolian vowel separator', '\u180e']
  ])('refuses %s, which the built-in wallet sheet alone reads', (_name, character) => {
    const uri = `bitcoin:${P2PKH}?amount=1&message=${encodeURIComponent(`a${character}b`)}`
    expect(isWellFormedBitcoinUri(uri)).toBe(true)
    expect(isPlainBitcoinUri(uri)).toBe(false)
  })

  it('accepts a plain label and message, and refuses what is not a link at all', () => {
    expect(isPlainBitcoinUri(`bitcoin:${P2PKH}?amount=1&label=Caf%C3%A9%20%E2%9C%93&message=Donation%20for%20project%20xyz`)).toBe(true)
    expect(isPlainBitcoinUri(`bitcoin:${P2PKH}`)).toBe(true)
    expect(isPlainBitcoinUri(`bitcoin:${P2PKH}?amount=1e3`)).toBe(false)
  })
})

describe('parseBitcoinUri: fuzzed', () => {
  // A seeded generator, so a failure names an input that comes back.
  function* random (seed: number): Generator<number> {
    let state = seed
    for (;;) {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0
      yield state
    }
  }

  const SEEDS = [
    `bitcoin:${P2PKH}?amount=20.3&label=Luke-Jr`,
    `bitcoin:${BECH32_V0}?lightning=${INVOICE}`,
    `bitcoin:?sp=${SILENT}&amount=1`
  ]
  const ALPHABET = '?&=%:#/ \n\u0000é01aZ.-+'

  it('never throws, whatever it is given', () => {
    const numbers = random(7)
    for (let round = 0; round < 3000; round++) {
      const base = SEEDS[round % SEEDS.length]!
      const at = numbers.next().value % base.length
      const mutation = numbers.next().value % 3
      const char = ALPHABET[numbers.next().value % ALPHABET.length]!
      const mutated = mutation === 0 ? base.slice(0, at) + char + base.slice(at + 1) : mutation === 1 ? base.slice(0, at) + char + base.slice(at) : base.slice(0, at) + base.slice(at + 1)
      expect(() => parseBitcoinUri(mutated), mutated).not.toThrow()
    }
  })

  it('refuses every single-character change inside a checksummed address or invoice', () => {
    for (const [prefix, secret] of [['bitcoin:', BECH32_V0], ['bitcoin:?lightning=', INVOICE], ['bitcoin:', P2PKH], ['bitcoin:', TAPROOT]] as const) {
      for (let at = 0; at < secret.length; at++) {
        for (const char of 'qpzry9x8gf2tvdw0s3jn54khce6mua7l') {
          if (char === secret[at]) continue
          const mutated = prefix + secret.slice(0, at) + char + secret.slice(at + 1)
          // The only legitimate survivors change the separator-free tail into another valid string; a single change cannot.
          expect(parseBitcoinUri(mutated).ok, mutated).toBe(false)
        }
      }
    }
  })

  it('refuses every prefix of a valid link that cuts it inside the address', () => {
    for (let end = 'bitcoin:'.length + 1; end < `bitcoin:${BECH32_V0}`.length; end++) {
      expect(parseBitcoinUri(`bitcoin:${BECH32_V0}`.slice(0, end)).ok).toBe(false)
    }
  })
})
