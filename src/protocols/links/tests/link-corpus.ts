// The links of the strict `bitcoin:` parser's own tests (bip321.test.ts) and the links the strict `nostr:` parser was tested with, written out as lists so the grammar-parity
// test can read each one through the gate and through the link-scheme files. Built links are built the way those tests built them.
import { asciiBytes, bech32Of, hexBytes, nip19, tlv, wordsOf } from './encode.js'

export const E_ACUTE = String.fromCharCode(233)

// Addresses written out as BIP-173, BIP-350 and the Bitcoin wiki publish them.
export const P2PKH = '1BoatSLRHtKNngkdXEeobR76b53LETtpyT'
export const GENESIS = '1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa'
export const P2SH = '3J98t1WpEZ73CNmQviecrnyiWrnqRhWNLy'
export const TESTNET_P2PKH = 'mipcBbFg9gMiCh81Kj8tqqdgoZub1ZJRfn'
export const BECH32_V0 = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4'
export const BECH32_V0_TESTNET = 'tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx'
export const BECH32_V0_32 = 'bc1qrp33g0q5c5txsp9arysrx4k6zdkfs4nce4xj0gdcccefvpysxf3qccfmv3'
export const TAPROOT = 'bc1p0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7vqzk5jj0'

// Built, not copied: a spec only describes their length and prefix.
export const INVOICE = bech32Of('lnbc2500u', Array.from({ length: 120 }, (_, i) => (i * 7) % 32))
export const TESTNET_INVOICE = bech32Of('lntb1u', Array.from({ length: 120 }, (_, i) => (i * 5) % 32))
export const OFFER = `lno1${'qpzry9x8gf2tvdw0s3jn54khce6mua7l'.repeat(2)}`
export const SILENT = bech32Of('sp', [0, ...wordsOf(Array.from({ length: 66 }, (_, i) => i))], 'bech32m')
export const TESTNET_SILENT = bech32Of('tsp', [0, ...wordsOf(Array.from({ length: 66 }, (_, i) => i))], 'bech32m')

const SHORT_INVOICE = bech32Of('lnbc1u', [1, 2, 3])
const WRONG_VARIANT_V0 = bech32Of('bc', [0, ...wordsOf(Array.from({ length: 20 }, () => 1))], 'bech32m')
const WRONG_VARIANT_V1 = bech32Of('bc', [1, ...wordsOf(Array.from({ length: 32 }, () => 1))])
const BAD_V0_LENGTH = bech32Of('bc', [0, ...wordsOf(Array.from({ length: 21 }, () => 1))])
const OVERSIZED_V1 = bech32Of('bc', [1, ...wordsOf(Array.from({ length: 41 }, () => 1))], 'bech32m')
const V17 = bech32Of('bc', [17, ...wordsOf(Array.from({ length: 20 }, () => 1))], 'bech32m')
const SHORT_SILENT = bech32Of('sp', [0, ...wordsOf(Array.from({ length: 60 }, () => 1))], 'bech32m')
const SILENT_V31 = bech32Of('sp', [31, ...wordsOf(Array.from({ length: 66 }, () => 1))], 'bech32m')
const BECH32_SILENT = bech32Of('sp', [0, ...wordsOf(Array.from({ length: 66 }, () => 1))])
export const flip = (text: string, at: number): string => text.slice(0, at) + (text[at] === 'q' ? 'p' : 'q') + text.slice(at + 1)

/** What bip321.test.ts refuses, with the name it gives each. */
export const BITCOIN_REFUSED: Array<[string, string]> = [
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

// The two public keys NIP-19 publishes with their npub strings.
export const PUBKEY_A = '7e7e9c42a91bfef19fa929e5fda1b72e0ebc1a4c1141673e2794234d86addf4e'
export const NPUB_A = 'npub10elfcs4fr0l0r8af98jlmgdh9c8tcxjvz9qkw038js35mp4dma8qzvjptg'
export const PUBKEY_B = '3bf0c63fcb93463407af97a5e5ee64fa883d107ef9e558472c4eb9aaaefa459d'
export const NPUB_B = 'npub180cvv07tjdrrgpa0j7j7tmnyl2yr6yr7l8j4s3evf6u64th6gkwsyjh6w6'
export const EVENT_ID = 'aa'.repeat(32)
export const RELAY = 'wss://relay.example/path'

export const special = (hex: string): number[] => tlv(0, hexBytes(hex))
export const relay = (url: string): number[] => tlv(1, asciiBytes(url))
export const author = (hex: string): number[] => tlv(2, hexBytes(hex))
export const kind = (n: number): number[] => tlv(3, [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255])

export const NPROFILE = nip19('nprofile', [...special(PUBKEY_B), ...relay(RELAY), ...relay('wss://two.example')])
export const NEVENT = nip19('nevent', [...special(EVENT_ID), ...relay(RELAY), ...author(PUBKEY_A), ...kind(1)])
export const NADDR = nip19('naddr', [...tlv(0, asciiBytes('my-article')), ...relay(RELAY), ...author(PUBKEY_A), ...kind(30023)])

export const NSEC = nip19('nsec', hexBytes(PUBKEY_A))
const BECH32M_NPUB = bech32Of('npub', wordsOf(hexBytes(PUBKEY_A)), 'bech32m')
const NO_PADDING_ZERO = bech32Of('npub', [...wordsOf(hexBytes(PUBKEY_A)).slice(0, -1), 31])
const tlvOnly = (hrp: string, ...parts: number[][]): string => `nostr:${nip19(hrp, parts.flat())}`

/** The nostr links the strict parser refused, with the name each had. */
export const NOSTR_REFUSED: Array<[string, string]> = [
  ['an empty string', ''],
  ['no scheme', NPUB_A],
  ['another scheme', `web+nostr:${NPUB_A}`],
  ['no identifier', 'nostr:'],
  ['a private key', `nostr:${NSEC}`],
  ['a private key in capitals', `nostr:${NSEC.toUpperCase()}`],
  ['a retired nrelay', `nostr:${nip19('nrelay', asciiBytes('wss://r.example'))}`],
  ['a made-up prefix', `nostr:${nip19('nfoo', hexBytes(PUBKEY_A))}`],
  ['a hex public key', `nostr:${PUBKEY_A}`],
  ['a bech32m checksum', `nostr:${BECH32M_NPUB}`],
  ['non-zero padding bits', `nostr:${NO_PADDING_ZERO}`],
  ['a checksum off by one character', `nostr:${flip(NPUB_A, 30)}`],
  ['a mixed-case identifier', `nostr:${NPUB_A.slice(0, 20).toUpperCase()}${NPUB_A.slice(20)}`],
  ['a path after the identifier', `nostr:${NPUB_A}/`],
  ['a query after the identifier', `nostr:${NPUB_A}?relay=wss://r.example`],
  ['a fragment', `nostr:${NPUB_A}#x`],
  ['whitespace around', ` nostr:${NPUB_A}`],
  ['a newline after', `nostr:${NPUB_A}\n`],
  ['a double slash', `nostr://${NPUB_A}`],
  ['an npub of 31 bytes', `nostr:${nip19('npub', hexBytes(PUBKEY_A).slice(1))}`],
  ['an npub of 33 bytes', `nostr:${nip19('npub', [...hexBytes(PUBKEY_A), 0])}`],
  ['a note of 33 bytes', `nostr:${nip19('note', [...hexBytes(EVENT_ID), 0])}`],
  ['an nprofile with no special entry', tlvOnly('nprofile', relay(RELAY))],
  ['an nprofile with two special entries', tlvOnly('nprofile', special(PUBKEY_A), special(PUBKEY_B))],
  ['an nprofile whose key is 31 bytes', tlvOnly('nprofile', tlv(0, hexBytes(PUBKEY_A).slice(1)))],
  ['an entry cut short', `nostr:${nip19('nprofile', [...special(PUBKEY_A), 1, 9, 65])}`],
  ['a length byte with no value', `nostr:${nip19('nprofile', [...special(PUBKEY_A), 1])}`],
  ['a relay that is a web address', tlvOnly('nprofile', special(PUBKEY_A), relay('https://relay.example'))],
  ['a relay with credentials', tlvOnly('nprofile', special(PUBKEY_A), relay('wss://user:pass@relay.example'))],
  ['a relay that is not a URL', tlvOnly('nprofile', special(PUBKEY_A), relay('relay.example'))],
  ['a relay with a space', tlvOnly('nprofile', special(PUBKEY_A), relay('wss://relay example'))],
  ['a relay with a fragment', tlvOnly('nprofile', special(PUBKEY_A), relay('wss://relay.example/#a'))],
  ['a relay with a non-ASCII byte', tlvOnly('nprofile', special(PUBKEY_A), tlv(1, [0x77, 0xc3, 0xa9]))],
  ['an nprofile naming 33 relays', tlvOnly('nprofile', special(PUBKEY_A), ...Array.from({ length: 33 }, (_, i) => relay(`wss://r${i}.example`)))],
  ['an nevent with a 16-byte id', tlvOnly('nevent', tlv(0, hexBytes(EVENT_ID).slice(16)))],
  ['an nevent with two authors', tlvOnly('nevent', special(EVENT_ID), author(PUBKEY_A), author(PUBKEY_B))],
  ['an nevent with a 3-byte kind', tlvOnly('nevent', special(EVENT_ID), tlv(3, [0, 0, 1]))],
  ['an nevent with a 5-byte kind', tlvOnly('nevent', special(EVENT_ID), tlv(3, [0, 0, 0, 0, 1]))],
  ['an nevent with a short author', tlvOnly('nevent', special(EVENT_ID), tlv(2, hexBytes(PUBKEY_A).slice(1)))],
  ['an naddr with no author', tlvOnly('naddr', tlv(0, asciiBytes('a')), kind(30023))],
  ['an naddr with no kind', tlvOnly('naddr', tlv(0, asciiBytes('a')), author(PUBKEY_A))],
  ['an naddr with no identifier', tlvOnly('naddr', author(PUBKEY_A), kind(30023))],
  ['an naddr with two identifiers', tlvOnly('naddr', tlv(0, asciiBytes('a')), tlv(0, asciiBytes('b')), author(PUBKEY_A), kind(30023))],
  ['an naddr whose identifier is not UTF-8', tlvOnly('naddr', tlv(0, [0xff, 0xfe]), author(PUBKEY_A), kind(30023))],
  ['a link of 4097 characters', `nostr:${NPUB_A}${'q'.repeat(4097)}`]
]

export const NOSTR_NPUB_LINKS = (): string[] => [`nostr:${NPUB_A}`, `nostr:${NPUB_B}`, `NOSTR:${NPUB_A}`, `nostr:${NPUB_A.toUpperCase()}`]

/** What bip321.test.ts accepts (strictly), written out. */
export const BITCOIN_ACCEPTED: string[] = [
  `bitcoin:${P2PKH}`,
  `bitcoin:${GENESIS}?amount=20.3&label=Luke-Jr`,
  `bitcoin:${GENESIS}?amount=50&label=Luke-Jr&message=Donation%20for%20project%20xyz`,
  ...[P2PKH, P2SH, TESTNET_P2PKH, BECH32_V0, BECH32_V0_32, TAPROOT, BECH32_V0_TESTNET].map((address) => `bitcoin:${address}`),
  `BITCOIN:${BECH32_V0.toUpperCase()}?AMOUNT=1&Label=a`,
  `BiTcOiN:${P2PKH}`,
  `bitcoin:?lightning=${INVOICE}`,
  `bitcoin:?lno=${OFFER}`,
  `bitcoin:?sp=${SILENT}`,
  `bitcoin:?bc=${BECH32_V0}&amount=0.001`,
  `bitcoin:?tb=${BECH32_V0_TESTNET}`,
  `bitcoin:?sp=${TESTNET_SILENT}`,
  `bitcoin:${BECH32_V0}?amount=0.01&lightning=${INVOICE}&lno=${OFFER}&sp=${SILENT}`,
  `bitcoin:${P2PKH}?pj=https%3A%2F%2Fpay.example%2Fpj&label=Caf%C3%A9%2B%20x`,
  ...[['a line feed', '%0A'], ['a tab', '%09'], ['a line separator', '%E2%80%A8'], ['a right-to-left override', '%E2%80%AE'], ['a control character', '%00']]
    .map(([, escape]) => `bitcoin:${P2PKH}?label=a${escape}b&message=c${escape}d`),
  `bitcoin:?bc=${BECH32_V0}&bc=${TAPROOT}`,
  `BITCOIN:?BC=${BECH32_V0.toUpperCase()}&BC=${TAPROOT.toUpperCase()}`,
  `bitcoin:${P2PKH}?x=1&x=2`,
  `bitcoin:?pay=${bech32Of('pay', [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], 'bech32m')}`,
  `bitcoin:?lightning=${INVOICE}&lightning=${INVOICE}`,
  ...['0', '0.00000001', '21000000', '20999999.99999999', '1.5', '100'].map((amount) => `bitcoin:${P2PKH}?amount=${amount}`)
]

/** The nostr links the strict parser accepted, written out. */
export const NOSTR_ACCEPTED: string[] = [
  ...NOSTR_NPUB_LINKS(),
  `nostr:${nip19('note', hexBytes(EVENT_ID))}`,
  `nostr:${NPROFILE}`,
  `nostr:${nip19('nprofile', special(PUBKEY_B))}`,
  `nostr:${NEVENT}`,
  `nostr:${nip19('nevent', special(EVENT_ID))}`,
  `nostr:${NADDR}`,
  `nostr:${nip19('naddr', [...tlv(0, []), ...author(PUBKEY_A), ...kind(0xffffffff)])}`,
  `nostr:${nip19('nprofile', [...special(PUBKEY_A), ...author(PUBKEY_B)])}`,
  `nostr:${nip19('nprofile', [...special(PUBKEY_A), ...kind(1), ...tlv(3, [1])])}`,
  `nostr:${nip19('nprofile', [...special(PUBKEY_B), ...tlv(9, [1, 2, 3])])}`
]

/** Texts a label or a message may not hold when the link is handed to a program or an app, from bip321.test.ts. */
export const TEXTS_NOT_HANDED: string[] = [
  '\u200e', '\u200f', '\u061c', '\u200b', '\ufeff', '\u2060', '\u{e0041}', '\u2800', '\u3164', '\ue000',
  '\u00ad', '\u0600', '\u0378', '\u180e', '\u2028', '\u2029', '\u202e', '\n', '\t', '\u0000',
  `\u200c${'\u200d\u200c'.repeat(60)}`, Array.from({ length: 120 }, (_, index) => String.fromCodePoint(0xe0100 + (index % 240))).join(''),
  'a\u200c\u200c\u200c', '\u845b\ufe00\ufe01\ufe02', '\u200dabc', '\u200cabc', '\ufe0fabc', '\u180babc'
]

/** Texts that go to a program or an app, from bip321.test.ts. */
export const TEXTS_HANDED: string[] = [
  'Luke-Jr', 'Donation for project xyz', `Caf${E_ACUTE} \u2713`, '\u{1F468}\u200d\u{1F469}\u200d\u{1F467}', '\u0645\u06cc\u200c\u062e\u0648\u0627\u0647\u0645',
  'Coffee \u2615\ufe0f', '\u845b\u{e0100}', '\u2764\ufe0f\u200d\u{1F525}', '\u{1F3F3}\ufe0f\u200d\u{1F308}', '\u{1F441}\ufe0f\u200d\u{1F5E8}\ufe0f',
  '\u{1F9D1}\u{1F3FB}\u200d\u2764\ufe0f\u200d\u{1F48B}\u200d\u{1F9D1}\u{1F3FC}', '1\ufe0f\u20e3', '\u2764\ufe0f', '\u1820\u180b'
]

const HEX = '0123456789abcdef0123456789abcdef01234567'
const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
const MAIL = 'mailto:someone@example.com?subject=hi'
const ADDRESS = 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq'

/** The links of external-links.test.ts (the askableScheme cases and the mailto cases): every scheme there is. */
export const GATE_LINKS: string[] = [
  'mailto:someone@example.com?subject=hi', 'tel:+15555550100', `magnet:?xt=urn:btih:${HEX}`, 'bitcoin:1BoatSLRHtKNngkdXEeobR76b53LETtpyT?amount=1',
  'ethereum:0x0000000000000000000000000000000000000000', 'sms:+15555550100', 'zoommtg://zoom.us/join?confno=1', 'MAILTO:someone@example.com',
  'javascript:alert(1)', 'file:///etc/passwd', 'data:text/html,hi', 'blob:https://a.example/uuid', 'chrome://settings', 'about:blank', 'http://a.example', 'https://a.example',
  'orivon://settings', 'orivon-app://x', 'orvint://GUI/orivon.ipfs', 'orvint://settings', 'orvint:GUI/orivon.ipfs', 'orvints://x',
  'ipfs://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi/', 'ipns://docs.ipfs.tech', 'IPFS://not-even-a-cid',
  '', 'not a url', '://x', '1abc:x', 'vbscript:x', 'ms-msdt:x', 'search-ms:x',
  'bitcoin:1BoatSLRHtKNngkdXEeobR76b53LETtpyT', 'BITCOIN:bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4?amount=0.01&label=Shop', `nostr:${NPUB_A}`,
  'bitcoin:bc1qexample?amount=1', 'bitcoin:1BoatSLRHtKNngkdXEeobR76b53LETtpyT?req-pay=1', 'bitcoin:1BoatSLRHtKNngkdXEeobR76b53LETtpyT?amount=1e3', 'bitcoin:?amount=1',
  `nostr:${NPUB_A.slice(0, -1)}q`, `nostr:${NPUB_A}/extra`, 'nostr:nsec1vl029mgpspedva04g90vltkh6fvh240zqtv9k0t9af8935ke9laqsnlfe5',
  ...['message=Refund%20%E2%80%AE0001', 'label=Orivon%0AVerified', 'message=a%00b', 'label=a%E2%80%A8b', 'message=a%09b', 'message=a%E2%80%8Fb', 'label=a%E2%80%8Bb', 'message=a%EF%BB%BFb', 'pop=a%E2%80%8Fb', 'foo=a%D8%9Cb', 'message=a%E2%80%8C%E2%80%8D%E2%80%8C%E2%80%8Db']
    .map((query) => `bitcoin:${ADDRESS}?amount=0.001&${query}`),
  `bitcoin:${ADDRESS}?amount=0.001&label=Orivon&message=Refund%20for%20order%2042`,
  `bitcoin:${ADDRESS}?amount=0.001&message=${encodeURIComponent('Coffee \u2615\ufe0f \u{1F468}\u200d\u{1F469} \u0645\u06cc\u200c\u062e')}`,
  `bitcoin:${ADDRESS}?amount=1e3&label=a%0Ab`, 'mailto:someone@example.com',
  `magnet:?xt=urn:btih:${HEX.toUpperCase()}`, `magnet:?xt=urn:btih:${BASE32}`, `magnet:?xt=urn:btih:${BASE32.toLowerCase()}`,
  `magnet:?xt=urn:btih:${HEX}&dn=Movie&tr=https://tracker.example/announce&tr=udp://tracker2.example:80`,
  `magnet:?xt=urn:btmh:1220${HEX}${HEX.slice(0, 24)}`,
  `magnet:?xt=urn:btih:${HEX}&xt=urn:btmh:1220${HEX}${HEX.slice(0, 24)}&x.pe=192.0.2.1:6881`,
  'magnet:?xt=urn:btih:00', `magnet:?xt=urn:btih:${'g'.repeat(40)}`, 'magnet:?dn=Movie', `magnet:?xt=urn:btih:${HEX}&xt=urn:btih:${HEX}`,
  `magnet:?xt=urn:btmh:1220${HEX}`, `magnet:?xt=urn:sha1:${HEX}`, `magnet:foo?xt=urn:btih:${HEX}`, `magnet:?xt=urn:btih:${HEX}&exec=rm+-rf+/`,
  ...['attach', 'attachment', 'insert'].flatMap((field) => {
    const hidden = `%${field.charCodeAt(0).toString(16)}${field.slice(1)}`
    return [
      `${MAIL}&${field}=/home/me/.ssh/id_rsa`, `${MAIL}&${field.toUpperCase()}=/etc/hosts`, `${MAIL}&${hidden}=/etc/hosts`, `mailto:someone@example.com?${field}=%2Fetc%2Fhosts`,
      `${MAIL}&body=x&${field}=a&${field}=b`, `mailto:someone@example.com?${field}%20=/etc/hosts`, `mailto:someone@example.com;${field}=/etc/hosts`, `${MAIL}&${field}=%E0%A4%A`
    ]
  }),
  `${MAIL}&ATTACHMENT=/etc/hosts`, `${MAIL}&%61ttach=/etc/hosts`, MAIL, 'mailto:someone@example.com?body=attached%20is%20the%20file&cc=a@b.example',
  'mailto:someone@example.com?body=please%20insert%20this%20and%20attach%20that', 'mailto:insert@example.com?subject=insert', 'mailto:someone@example.com?inserted=1&attached=2&xattach=3'
]

/** Links whose reading depends on how the URL parser normalises them, and the ones with a character that folds to an ASCII letter. */
export const PARSER_EDGES: string[] = [
  `magnet:?xt=urn:btih:${HEX}\n`, ` magnet:?xt=urn:btih:${HEX}`, `magnet:?xt=urn:btih:${HEX.slice(0, 20)}\t${HEX.slice(20)}`, `magnet://x?xt=urn:btih:${HEX}`, `magnet://?xt=urn:btih:${HEX}`,
  `magnet:///?xt=urn:btih:${HEX}`, `magnet:?xt=urn:btih:${HEX}#frag`, `magnet:?xt=urn:btih:${HEX}#`, `magnet:?#xt=urn:btih:${HEX}`, `magnet:??xt=urn:btih:${HEX}`, `magnet:?&&xt=urn:btih:${HEX}`,
  `magnet:?xt=urn:btih:${HEX}&dn`, `magnet:?xt=urn:btih:${HEX}&=x`, `magnet:?xt=urn:btih:${HEX}&dn=a%00b&tr=%E0%A4%A`, `magnet:?xt=urn:btih:${HEX.slice(0, 39)}\u212a`, `magnet:?xt=urn:btih:${HEX.slice(0, 39)}\u017f`,
  `magnet:?xt=urn:btih:${BASE32.slice(0, 31)}\u212a`, `magnet:?xt=urn:btih:${BASE32.slice(0, 31)}\u017f`, `magnet:?xt=URN:BTIH:${HEX}`, `magnet:?xt=urn%3Abtih%3A${HEX}`, `magnet:?xt=urn:btih:${HEX}&xt=urn:btmh:1220${HEX}${HEX.slice(0, 24)}&xt=urn:btmh:1220${HEX}${HEX.slice(0, 24)}`,
  'mailto://[', 'mailto://[::1]?attach=1', ` mailto:a@b.example?attach=1`, 'mailto:a@b.example?attach=1\n', 'mailto:a@b.example?subject=x%26attach=1', 'mailto:a@b.example?attach %3d1', 'mailto:a@b.example?attach\t=1',
  `bitcoin:${P2PKH}\n`, ` bitcoin:${P2PKH}`, `bitcoin:${P2PKH}?label=%EF%BF%BD`, `bitcoin:${P2PKH}?%4Cabel=x`, `bitcoin:${P2PKH}?%E2%84%AAey=1`, `bitcoin:${P2PKH}?label=a+b`, `bitcoin:${P2PKH}?label=a;b`,
  `nostr:${NPUB_A}\n`, ` nostr:${NPUB_A}`, `no\u017ftr:${NPUB_A}`, `nostr:${NPUB_A}\u0000`
]
