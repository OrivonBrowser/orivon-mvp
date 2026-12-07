// The link-scheme files must read every link as the strict parsers and the verdicts recorded before the files took over do, in both forms: handed out (`askableScheme`, the
// strict form) and kept (`readableScheme`). Each link is read by the gate's functions (which apply the files), by `bip321.ts` directly, and by `readLink` against each of the
// four files; any difference is reported with the link and the two verdicts. The links are the ones the parsers' and the gate's own tests use, every file's vectors, links the URL
// parser changes before they are read, and links made by changing, inserting, dropping and cutting characters of valid ones; a sweep puts every code point into a label and every
// character into a topic. A link of a corpus is held to the verdict recorded for it (`recorded-verdicts.ts`), and what a sweep reads of the magnet, nostr and mailto links
// is held to a digest of the verdicts the gate gave when each had a parser of its own: only the bitcoin parser is left to read them with.

import { createHash, type Hash } from 'node:crypto'
import { createBase58check } from '@scure/base'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { askableScheme, attachesAFile, isHandableScheme, readableScheme } from '../../../../main/sessions/external-links.js'
import { claimIpfsAndSwarm, releaseSchemes } from '../../../../protocols/tests/package-schemes.test-helpers.js'
import { LINK_SCHEMES, linkSchemeFile } from '../../../../standards/link-schemes/index.js'
import { isPlainBitcoinUri, isWellFormedBitcoinUri } from '../../links/bip321.js'
import { readLink } from '../../../../protocols/links/grammar.js'
import { bech32Of, wordsOf } from './encode.js'
import {
  BITCOIN_ACCEPTED, BITCOIN_REFUSED, GATE_LINKS, NOSTR_ACCEPTED, NOSTR_REFUSED, P2PKH, PARSER_EDGES, TEXTS_HANDED, TEXTS_NOT_HANDED
} from './link-corpus.js'
import { RECORDED_VERDICTS } from './recorded-verdicts.js'

// `ipfs://`, `ipns://` and `bzz://` are served while the packages' claims are in the address table, and no link of them goes to another program: the verdicts recorded for them hold with the claims.
beforeAll(() => { claimIpfsAndSwarm() })
afterAll(() => { releaseSchemes() })

const bitcoin = linkSchemeFile('bitcoin')!
const tally = { links: 0, comparisons: 0 }

/** Every difference between the parsers and the files on `url`, described; the gate's verdict on it is added to `seal` when there is one. */
function differences (url: string, seal?: Hash): string[] {
  const found: string[] = []
  const handedScheme = askableScheme(url)
  const keptScheme = readableScheme(url)
  seal?.update(`${handedScheme}|${keptScheme}|${attachesAFile(url)}\n`)
  tally.links += 1
  for (const file of LINK_SCHEMES) {
    for (const [form, scheme] of [['handed', handedScheme], ['kept', keptScheme]] as const) {
      tally.comparisons += 1
      const reading = readLink(url, file, form)
      if (reading.ok !== (scheme === file.scheme)) found.push(`${form} ${file.scheme} ${JSON.stringify(url)}: the file says ${reading.ok}, the code says ${scheme === file.scheme}`)
      else if (reading.ok && reading.value.asks !== attachesAFile(url)) found.push(`asks ${file.scheme} ${JSON.stringify(url)}: the file says ${reading.value.asks}, the code says ${attachesAFile(url)}`)
    }
  }
  const direct: Array<[string, boolean, boolean]> = [
    ['bitcoin handed', isPlainBitcoinUri(url), readLink(url, bitcoin, 'handed').ok],
    ['bitcoin kept', isWellFormedBitcoinUri(url), readLink(url, bitcoin, 'kept').ok]
  ]
  for (const [what, code, file] of direct) if (code !== file) found.push(`${what} ${JSON.stringify(url)}: the file says ${file}, the parser says ${code}`)
  return found
}

function compareAll (links: Iterable<string>, seal?: Hash): string[] {
  const found: string[] = []
  for (const url of links) found.push(...differences(url, seal))
  return found.slice(0, 20)
}

/** The digest the verdicts added to `seal` come to. */
const digest = (seal: Hash): string => seal.digest('hex')

/** What the gate answered for each sweep's links when the magnet and nostr links had parsers of their own (the code-point sweep seals only the magnet and mailto links, whose files have no text rule that a Unicode table could change). */
const SEALS = {
  codePoints: '9c28fb48f2871fe91fc6f493779298ad4c2dda97a08667830f5f1931146ee229',
  mutations: 'fc3ee5bd2006792e938b6866cb261a473effcd438a47d4daf2f14c5fd9735308',
  checksums: 'a60808034b6f50b7e1914beb4399a7f0e57c2608329b76727fa78e4c498d28dd'
}

/** Legacy addresses of every version byte the file lists and some it does not, with the shortest the text can be (a checksum that starts with a zero byte). */
function legacyAddresses (): string[] {
  const base58check = createBase58check((data) => createHash('sha256').update(data).digest())
  const addresses: string[] = []
  for (const version of [0x00, 0x05, 0x6f, 0xc4, 0x01, 0x80, 0xff]) {
    for (const fill of [0x00, 0x01, 0x7f, 0xff]) addresses.push(base58check.encode(Uint8Array.from([version, ...Array.from({ length: 20 }, () => fill)])))
    addresses.push(base58check.encode(Uint8Array.from([version, ...Array.from({ length: 19 }, () => 0x01)])))
    addresses.push(base58check.encode(Uint8Array.from([version, ...Array.from({ length: 21 }, () => 0x01)])))
  }
  // Payloads of all zero bytes but the last few, searched until the checksum starts with a zero byte too: the text then has the most leading ones and is the shortest.
  for (const version of [0x00, 0x05]) {
    for (let tail = 0; tail < 3000; tail++) {
      const payload = Uint8Array.from([version, ...Array.from({ length: 17 }, () => 0), tail >> 16, (tail >> 8) & 255, tail & 255])
      const text = base58check.encode(payload)
      if (text.length <= 27 && !addresses.some((one) => one.length === text.length)) addresses.push(text)
    }
  }
  return addresses
}

/** Every combination of the parts that name a network, in the kinds a payment link may carry. */
function networkCombinations (): string[] {
  const words = (n: number): number[] => wordsOf(Array.from({ length: n }, (_, index) => index))
  const segwit = (hrp: string, version: number, bytes: number): string => bech32Of(hrp, [version, ...words(bytes)], version === 0 ? 'bech32' : 'bech32m')
  const addresses = ['', ...legacyAddresses().slice(0, 42).filter((_, index) => index % 6 < 2), ...['bc', 'tb', 'bcrt', 'ltc'].flatMap((hrp) => [segwit(hrp, 0, 20), segwit(hrp, 0, 32), segwit(hrp, 1, 32), segwit(hrp, 16, 2), segwit(hrp, 0, 19)])]
  const invoice = (hrp: string, count: number): string => bech32Of(hrp, Array.from({ length: count }, (_, index) => (index * 3) % 32))
  const invoices = ['', ...['lnbc', 'lntb', 'lntbs', 'lnbcrt', 'lnbc2500u', 'lntbs10p', 'lnbcrt5m', 'lnbc1x'].flatMap((hrp) => [invoice(hrp, 111), invoice(hrp, 110)])]
  const silent = ['', ...['sp', 'tsp', 'bsp'].flatMap((hrp) => [0, 1, 30, 31].flatMap((version) => [106, 107, 108].map((count) => bech32Of(hrp, [version, ...wordsOf(Array.from({ length: Math.ceil((count - 1) * 5 / 8) }, (_, index) => index)).slice(0, count - 1)], 'bech32m'))))]
  const params = ['', segwit('bc', 0, 20), segwit('tb', 1, 32), segwit('bcrt', 0, 20)]
  const links: string[] = []
  for (const [index, address] of addresses.entries()) {
    for (const [at, lightning] of invoices.entries()) {
      if ((index + at) % 3 !== 0 && index > 3 && at > 3) continue
      for (const sp of silent.filter((_, one) => one % 5 === (index + at) % 5)) {
        for (const param of params) {
          const query = [lightning === '' ? '' : `lightning=${lightning}`, sp === '' ? '' : `sp=${sp}`, param === '' ? '' : `${param.startsWith('tb') ? 'tb' : param.startsWith('bcrt') ? 'bcrt' : 'bc'}=${param}`].filter((part) => part !== '').join('&')
          links.push(`bitcoin:${address}${query === '' ? '' : `?${query}`}`)
        }
      }
    }
  }
  return links
}

function* random (seed: number): Generator<number> {
  let state = seed
  for (;;) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    yield state
  }
}

const VECTORS = LINK_SCHEMES.flatMap((file) => [...file.vectors.handed, ...file.vectors.kept, ...file.vectors.refused, ...file.vectors.asks])

describe('the link-scheme files read links as the strict parser and the recorded verdicts do', () => {
  it('names the four schemes in page order, and each is one the browser may hand on', () => {
    expect(LINK_SCHEMES.map((file) => file.scheme)).toEqual(['magnet', 'bitcoin', 'nostr', 'mailto'])
    for (const file of LINK_SCHEMES) expect(isHandableScheme(file.scheme), file.scheme).toBe(true)
  })

  it('reads the links of bip321.test.ts, accepted and refused, as bip321.ts does', () => {
    expect(compareAll([...BITCOIN_REFUSED.map(([, uri]) => uri), ...BITCOIN_ACCEPTED])).toEqual([])
  })

  it('accepts every nostr link the strict nostr parser accepted, in both forms, and offers none it refused', () => {
    expect(compareAll([...NOSTR_REFUSED.map(([, uri]) => uri), ...NOSTR_ACCEPTED])).toEqual([])
    for (const url of NOSTR_ACCEPTED) expect([askableScheme(url), readableScheme(url)], url).toEqual(['nostr', 'nostr'])
    for (const [name, url] of NOSTR_REFUSED) expect([askableScheme(url), readableScheme(url)], name).not.toContain('nostr')
  })

  it('reads the links of external-links.test.ts, every scheme of them, as the gate does', () => {
    expect(compareAll(GATE_LINKS)).toEqual([])
  })

  it('answers every link of the corpus as the gate answered it when the magnet and nostr links had parsers of their own', () => {
    const recorded = new Set(RECORDED_VERDICTS.map(([url]) => url))
    expect([...GATE_LINKS, ...PARSER_EDGES].filter((url) => !recorded.has(url))).toEqual([])
    for (const [url, handed, kept, asks] of RECORDED_VERDICTS) expect([askableScheme(url), readableScheme(url), attachesAFile(url)], url).toEqual([handed, kept, asks])
  })

  it('reads every vector of every file as the code does, and as its own list says', () => {
    expect(compareAll(VECTORS)).toEqual([])
    for (const file of LINK_SCHEMES) {
      const { handed, kept, refused, asks } = file.vectors
      for (const url of handed) expect([readLink(url, file, 'handed'), readLink(url, file, 'kept')], url).toMatchObject([{ ok: true, value: { asks: false } }, { ok: true, value: { asks: false } }])
      for (const url of kept) expect([readLink(url, file, 'handed').ok, readLink(url, file, 'kept').ok], url).toEqual([false, true])
      for (const url of refused) expect([readLink(url, file, 'handed').ok, readLink(url, file, 'kept').ok], url).toEqual([false, false])
      for (const url of asks) expect([readLink(url, file, 'handed'), readLink(url, file, 'kept')], url).toMatchObject([{ ok: true, value: { asks: true } }, { ok: true, value: { asks: true } }])
    }
  })

  it('reads the links the URL parser changes before it reads them, and the characters that fold to a letter, as the code does', () => {
    expect(compareAll(PARSER_EDGES)).toEqual([])
  })

  it('reads a label, a message, a pop and an unknown parameter holding each text of bip321.test.ts as the code does', () => {
    const links = [...TEXTS_HANDED, ...TEXTS_NOT_HANDED].flatMap((text) =>
      ['label', 'message', 'pop', 'foo'].flatMap((key) => [`bitcoin:${P2PKH}?amount=1&${key}=${encodeURIComponent(text)}`, `bitcoin:${P2PKH}?amount=1&${key}=a${text}b`]))
    expect(compareAll(links)).toEqual([])
  })

  it('reads links that name a network in every kind and every combination as the code does', { timeout: 120_000 }, () => {
    const links = networkCombinations()
    expect(links.length).toBeGreaterThan(1000)
    expect(compareAll(links)).toEqual([])
    const addresses = legacyAddresses()
    expect(Math.min(...addresses.map((address) => address.length))).toBeLessThanOrEqual(26)
    expect(compareAll(addresses.map((address) => `bitcoin:${address}`))).toEqual([])
  })

  it('reads every code point in a label, and every character in a magnet topic, as the code does', { timeout: 300_000 }, () => {
    const found: string[] = []
    const seal = createHash('sha256')
    const points: number[] = []
    for (let point = 0; point <= 0xffff; point++) if (point < 0xd800 || point > 0xdfff) points.push(point)
    for (const [from, to] of [[0xe0000, 0xe0fff], [0x1f000, 0x1ffff], [0x10000, 0x1007f], [0x10fff0, 0x10ffff]] as const) for (let point = from; point <= to; point++) points.push(point)
    for (let point = 0x10080; point < 0x110000; point += 389) points.push(point)
    for (const point of points) {
      const text = String.fromCodePoint(point)
      const escaped = encodeURIComponent(`a${text}b`)
      found.push(...differences(`bitcoin:${P2PKH}?amount=1&label=${escaped}`))
      if (point < 0x3000 || point >= 0xfe00) found.push(...differences(`bitcoin:${P2PKH}?amount=1&foo=${escaped}`))
      if (point < 0x3000 || point > 0xfff0) {
        found.push(...differences(`magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef0123456${text}`, seal))
        found.push(...differences(`magnet:?xt=urn:btih:ABCDEFGHIJKLMNOPQRSTUVWXYZ23456${text}`, seal))
        found.push(...differences(`magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567&dn=${text}&tr=${escaped}`, seal))
        found.push(...differences(`mailto:a@b.example?${text}ttach=1&attach${text}=2`, seal))
      }
      if (found.length > 20) break
    }
    expect(found.slice(0, 20)).toEqual([])
    expect(digest(seal)).toBe(SEALS.codePoints)
  })

  const SEEDS = [...BITCOIN_ACCEPTED, ...NOSTR_ACCEPTED, ...GATE_LINKS.filter((url) => /^(magnet|mailto):/i.test(url)), ...VECTORS].filter((url) => url.length < 400)
  const ALPHABET = ['?', '&', '=', '%', ':', '#', '/', ' ', '\n', '\u0000', '\u00e9', '0', 'A', 'a', '1', 'Z', 'q', '.', '-', '+', ';', '\u212a', '\u017f', '\u200b', '\u202e', '\u{1F600}', '\u0130', '%2', '%41', '%E2%84%AA']

  it('reads every link a character changed, inserted, dropped or cut off of a valid one as the code does', { timeout: 300_000 }, () => {
    const numbers = random(17)
    const links: string[] = []
    for (let round = 0; round < 12_000; round++) {
      const base = SEEDS[round % SEEDS.length]!
      const at = numbers.next().value % base.length
      const char = ALPHABET[numbers.next().value % ALPHABET.length]!
      const mutation = numbers.next().value % 4
      links.push(mutation === 0 ? base.slice(0, at) + char + base.slice(at + 1) : mutation === 1 ? base.slice(0, at) + char + base.slice(at) : mutation === 2 ? base.slice(0, at) + base.slice(at + 1) : base.slice(0, at))
    }
    const seal = createHash('sha256')
    expect(compareAll(links, seal)).toEqual([])
    expect(digest(seal)).toBe(SEALS.mutations)
  })

  it('reads every single-character change inside a checksummed part as the code does', { timeout: 300_000 }, () => {
    const links: string[] = []
    for (const seed of SEEDS.filter((url) => /^(bitcoin|nostr):/i.test(url)).filter((_, index) => index % 4 === 0).slice(0, 16)) {
      for (let at = 0; at < seed.length; at++) {
        for (const char of 'qpzry9x8gf2tvdw0s3jn54khce6mua7lQPZ1') if (char !== seed[at]) links.push(seed.slice(0, at) + char + seed.slice(at + 1))
      }
    }
    const seal = createHash('sha256')
    expect(compareAll(links, seal)).toEqual([])
    expect(digest(seal)).toBe(SEALS.checksums)
  })

  it('counts what it compared', () => {
    // Printed for the record of the lane: links read, and link-by-file-by-form comparisons made.
    console.info(`link-scheme parity: ${tally.links} links, ${tally.comparisons} file-form comparisons, 4 files, 2 forms, differences listed above`)
    expect(tally.links).toBeGreaterThan(100_000)
  })
})

describe('the one link a file refuses that bip321.ts reads', () => {
  // `lno` is checked by `isBech32Data` on text that percent-decoding may have given a character that lower-cases to an ASCII letter: the Kelvin sign U+212A
  // lower-cases to `k`. An upper-case offer written with that sign passes `bip321.ts` and is refused by the file, which reads the letters as written, and so by the gate.
  // The file is the stricter of the two: nothing `bip321.ts` refuses is accepted by it.
  const OFFER = `LNO1${'QPZRY9X8GF2TVDW0S3JN54%E2%84%AAHCE6MUA7L'}`
  const link = `bitcoin:?lno=${OFFER}`

  it('is accepted by bip321.ts and refused by the file, in both forms, and so by the gate', () => {
    expect(isWellFormedBitcoinUri(link)).toBe(true)
    expect(isPlainBitcoinUri(link)).toBe(true)
    expect(readLink(link, bitcoin, 'handed').ok).toBe(false)
    expect(readLink(link, bitcoin, 'kept').ok).toBe(false)
    expect(askableScheme(link)).toBeNull()
    expect(readableScheme(link)).toBeNull()
  })
})
