import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { INTEGRATION_LIMITS, PACKAGE_LIMITS } from '../../../contracts/index.js'
import { BUILTIN_MARK_FILES } from '../builtins/mark-digests.js'
import { MAX_FRAGMENT_REFERENCES, builtInNamesOf, digestOf, ownMarkWords, shippedMarkWords, takesBuiltInPlace, vetIcon } from '../icon-vetting.js'
import { icoOf, pngOf, svgOf, text, webpOf } from './icon-fixtures.js'
import { shippedMarkIds } from './marked-rows.js'

const MARK_IDS = shippedMarkIds()

const refusal = (bytes: Uint8Array): string | undefined => {
  const verdict = vetIcon(bytes)
  return verdict.ok ? undefined : verdict.reason
}

describe('vetIcon: what is drawn', () => {
  it('draws a PNG as a data URL of the same bytes', () => {
    const png = pngOf(32, 32)
    const verdict = vetIcon(png)
    expect(verdict.ok).toBe(true)
    if (verdict.ok) expect(verdict.url).toBe(`data:image/png;base64,${Buffer.from(png).toString('base64')}`)
  })

  it.each(['VP8X', 'VP8L', 'VP8 '] as const)('draws a WebP in the %s layout', (layout) => {
    const verdict = vetIcon(webpOf(layout, 64, 48))
    expect(verdict.ok && verdict.url.startsWith('data:image/webp;base64,')).toBe(true)
  })

  it('draws an ICO, and one that holds a PNG', () => {
    const bitmap = vetIcon(icoOf(new Uint8Array(40).fill(1)))
    expect(bitmap.ok && bitmap.url.startsWith('data:image/x-icon;base64,')).toBe(true)
    expect(vetIcon(icoOf(pngOf(16, 16))).ok).toBe(true)
  })

  it('draws a plain SVG, with a prolog, a comment, a gradient and a reference to a shape of its own', () => {
    const svg = `<?xml version="1.0"?><!-- made by hand --><svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 8 8"><defs><linearGradient id="g"><stop offset="0" stop-color="#fff"/></linearGradient><rect id="r" width="8" height="8" fill="url(#g)" style="stroke:url( '#g' )"/></defs><use xlink:href="#r"/><text>Common = 5, on = off</text></svg>`
    const verdict = vetIcon(text(svg))
    expect(verdict.ok && verdict.url.startsWith('data:image/svg+xml;base64,')).toBe(true)
  })

  it('draws an SVG whose DOCTYPE names no file', () => {
    expect(vetIcon(text(`<!DOCTYPE svg>${svgOf()}`)).ok).toBe(true)
  })
})

describe('vetIcon with the size of a picture', () => {
  const big = (bytes: number): Uint8Array => text(svgOf(`<desc>${'x'.repeat(bytes - svgOf('<desc></desc>').length)}</desc>`))

  it('draws a file past the icon\'s size when the size it is given allows it, and refuses one past that', () => {
    const banner = big(INTEGRATION_LIMITS.iconBytes + 1)
    expect(refusal(banner)).toBe('too-large')
    expect(vetIcon(banner, PACKAGE_LIMITS.pictureBytes).ok).toBe(true)
    const verdict = vetIcon(big(PACKAGE_LIMITS.pictureBytes + 1), PACKAGE_LIMITS.pictureBytes)
    expect(verdict.ok ? undefined : verdict.reason).toBe('too-large')
  })

  it('holds a picture to every other check an icon is held to', () => {
    expect(vetIcon(text(svgOf('<script>alert(1)</script>')), PACKAGE_LIMITS.pictureBytes).ok).toBe(false)
    expect(vetIcon(pngOf(50_000, 50_000), PACKAGE_LIMITS.pictureBytes).ok).toBe(false)
    expect(vetIcon(text('<html>no</html>'), PACKAGE_LIMITS.pictureBytes).ok).toBe(false)
  })
})

describe('vetIcon: what is refused', () => {
  it('refuses a file over the size the contract allows, and draws one exactly at it', () => {
    const wide = svgOf(`<desc>${'x'.repeat(INTEGRATION_LIMITS.iconBytes)}</desc>`)
    expect(refusal(text(wide))).toBe('too-large')
    const filler = INTEGRATION_LIMITS.iconBytes - svgOf('<desc></desc>').length
    expect(vetIcon(text(svgOf(`<desc>${'x'.repeat(filler)}</desc>`))).ok).toBe(true)
  })

  it('refuses what is not an image, whatever it is called', () => {
    for (const bytes of [new Uint8Array(0), text('hello'), text('<html><body>x</body></html>'), text('<svgx/>'), new Uint8Array(64)]) expect(refusal(bytes)).toBe('not-an-image')
  })

  it('refuses the image types the contract does not name', () => {
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10])
    const gif = text('GIF89a\u0001\u0000\u0001\u0000')
    const bmp = text('BM\u0000\u0000\u0000\u0000')
    for (const bytes of [jpeg, gif, bmp]) expect(refusal(bytes)).toBe('not-an-image')
  })

  it('refuses an SVG that is not UTF-8 text', () => {
    const bytes = new Uint8Array([...text('<svg xmlns="http://www.w3.org/2000/svg"><!-- '), 0xff, 0xfe, ...text(' --></svg>')])
    expect(refusal(bytes)).toBe('not-an-image')
  })

  it('refuses a bitmap that declares more pixels than it is safe to decode', () => {
    expect(refusal(pngOf(100_000, 100_000))).toBe('too-many-pixels')
    expect(refusal(pngOf(1025, 8))).toBe('too-many-pixels')
    expect(refusal(pngOf(1024, 8))).toBeUndefined()
    expect(refusal(webpOf('VP8X', 16_000, 16_000))).toBe('too-many-pixels')
    expect(refusal(webpOf('VP8L', 16_000, 16_000))).toBe('too-many-pixels')
    expect(refusal(webpOf('VP8 ', 16_000, 16_000))).toBe('too-many-pixels')
    expect(refusal(icoOf(pngOf(100_000, 100_000)))).toBe('too-many-pixels')
  })

  it('refuses a bitmap whose header cannot be read, and an ICO whose image lies outside the file', () => {
    expect(refusal(pngOf(8, 8).subarray(0, 20))).toBe('too-many-pixels')
    expect(refusal(webpOf('VP8X', 8, 8).subarray(0, 26))).toBe('too-many-pixels')
    expect(refusal(icoOf(new Uint8Array(40).fill(1), 400))).toBe('too-many-pixels')
    expect(refusal(icoOf(new Uint8Array(40).fill(1), 0))).toBe('too-many-pixels')
  })

  it.each([
    ['a script', svgOf('<script>alert(1)</script>')],
    ['a script in a namespace', svgOf('<x:script xmlns:x="http://www.w3.org/2000/svg">alert(1)</x:script>')],
    ['a script in a CDATA section', svgOf('<style><![CDATA[ @import "x.css"; ]]></style>')],
    ['foreign content', svgOf('<foreignObject width="8" height="8"><div xmlns="http://www.w3.org/1999/xhtml">x</div></foreignObject>')],
    ['a frame', svgOf('<iframe src="https://a.example/"/>')],
    ['an event attribute', svgOf('', ' onload="alert(1)"')],
    ['an event attribute in capitals', svgOf('<rect width="1" height="1" ONCLICK="x()"/>')],
    ['a link to an address', svgOf('<a href="https://a.example/"><rect width="1" height="1"/></a>')],
    ['a link to a script', svgOf('<a xlink:href="javascript:alert(1)"><rect width="1" height="1"/></a>')],
    ['an embedded picture', svgOf('<image href="data:image/png;base64,AAAA" width="4" height="4"/>')],
    ['a picture from a file', svgOf('<image xlink:href="other.png" width="4" height="4"/>')],
    ['a reference whose value does not begin at a fragment', svgOf('<use href=" x.svg#a"/>')],
    ['a style that fetches', svgOf('<rect style="fill:url(https://a.example/p.svg)" width="1" height="1"/>')],
    ['a style that fetches through a data URL', svgOf('<rect style="fill:url(data:image/svg+xml;base64,AAAA)" width="1" height="1"/>')],
    ['a style that imports', svgOf('<style>@import url(#a);</style>')],
    ['a CSS escape', svgOf('<rect style="fill:u\\72l(x)" width="1" height="1"/>')],
    ['a character reference that spells a url', svgOf('<rect style="fill:&#117;rl(https://a.example/p.svg)" width="1" height="1"/>')],
    ['a hexadecimal character reference that spells a url', svgOf('<rect style="fill:&#x75;rl(https://a.example/p.svg)" width="1" height="1"/>')],
    ['a style sheet instruction', `<?xml version="1.0"?><?xml-stylesheet href="a.css"?>${svgOf()}`],
    ['a script under a prefix that is not ASCII', '<svg xmlns="http://www.w3.org/2000/svg" xmlns:\u00e9="http://www.w3.org/2000/svg"><\u00e9:script>alert(1)</\u00e9:script></svg>'],
    ['foreign content under a prefix that is not ASCII', '<svg xmlns="http://www.w3.org/2000/svg" xmlns:\u00e9="http://www.w3.org/2000/svg"><\u00e9:foreignObject/></svg>'],
    ['an animation of a link under another prefix', svgOf('<image width="4" height="4"><set attributeName="x:href" to="https://a.example/p.png"/></image>')],
    ['a style that fetches through a string', svgOf('<rect style="fill:image-set(\'https://a.example/p.png\' 1x)" width="1" height="1"/>')],
    ['an animation of a link', svgOf('<animate attributeName="href" to="https://a.example/"/>')],
    ['a DOCTYPE that names a file', `<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd">${svgOf()}`],
    ['an entity', `<!DOCTYPE svg [ <!ENTITY a "aaaaaaaaaa"> <!ENTITY b "&a;&a;&a;&a;"> ]>${svgOf('<text>&b;</text>')}`]
  ])('refuses an SVG with %s', (_label, svg) => {
    expect(refusal(text(svg))).toMatch(/^(active-content|not-an-image)$/)
  })

  it('names what is active in an SVG that is otherwise sound', () => {
    expect(refusal(text(svgOf('<script>1</script>')))).toBe('active-content')
    expect(refusal(text(svgOf('', ' onload="x()"')))).toBe('active-content')
    expect(refusal(text(svgOf('<image href="https://a.example/x.png"/>')))).toBe('active-content')
  })

  it('refuses a nest of <use> that fans out into more shapes than a file could hold', () => {
    const levels = Array.from({ length: 10 }, (_, level) => `<g id="g${level + 1}">${`<use href="#g${level}"/>`.repeat(10)}</g>`).join('')
    const bomb = svgOf(`<defs><g id="g0"><rect width="1" height="1"/></g>${levels}</defs><use href="#g10"/>`)
    expect(bomb.length).toBeLessThan(2048)
    expect(refusal(text(bomb))).toBe('too-complex')
  })

  it('reads a file of many unclosed style tags in time that grows with its size', () => {
    const many = svgOf('<style>'.repeat(9000))
    const started = performance.now()
    vetIcon(text(many))
    expect(performance.now() - started).toBeLessThan(100)
  })

  it('refuses the elements that draw their content again for each element that names them', () => {
    for (const element of ['<pattern id="p" width="2" height="2"><rect width="1" height="1"/></pattern>', '<filter id="f"><feGaussianBlur stdDeviation="2"/></filter>', '<mask id="m"><rect width="8" height="8" fill="#fff"/></mask>', '<marker id="k"><path d="M0 0"/></marker>', '<image href="#a" width="4" height="4"/>']) {
      expect(refusal(text(svgOf(`<defs>${element}</defs>`))), element).toBe('too-complex')
    }
    expect(refusal(text(svgOf('<defs><PATTERN id="p" width="2" height="2"/></defs>')))).toBe('too-complex')
    expect(refusal(text(svgOf('<defs><s:filter xmlns:s="http://www.w3.org/2000/svg" id="f"/></defs>')))).toBe('too-complex')
  })

  it('counts every reference to something in the file, whichever way it is spelled, and draws a file at the limit', () => {
    const shapes = (count: number, spell: (index: number) => string): string => `<defs><rect id="r" width="1" height="1"/><linearGradient id="g"><stop offset="0" stop-color="#fff"/></linearGradient></defs>${Array.from({ length: count }, (_, index) => spell(index)).join('')}`
    const spellings: Array<[string, (index: number) => string]> = [
      ['a use', () => '<use href="#r"/>'],
      ['a use under the older name', () => '<use xlink:href="#r"/>'],
      ['a fill', () => '<rect width="1" height="1" fill="url(#g)"/>'],
      ['a fill in a style attribute', () => `<rect width="1" height="1" style="fill:url( '#g' )"/>`],
      ['a clip', () => '<g clip-path="url(#g)"/>']
    ]
    for (const [label, spell] of spellings) {
      expect(vetIcon(text(svgOf(shapes(MAX_FRAGMENT_REFERENCES, spell)))).ok, `${label} at the limit`).toBe(true)
      expect(refusal(text(svgOf(shapes(MAX_FRAGMENT_REFERENCES + 1, spell)))), `${label} past it`).toBe('too-complex')
    }
    const mixed = [...Array.from({ length: MAX_FRAGMENT_REFERENCES / 2 }, () => '<use href="#r"/>'), ...Array.from({ length: MAX_FRAGMENT_REFERENCES / 2 + 1 }, () => '<rect width="1" height="1" fill="url(#g)"/>')].join('')
    expect(refusal(text(svgOf(`<defs><rect id="r" width="1" height="1"/><linearGradient id="g"/></defs>${mixed}`)))).toBe('too-complex')
  })

  it('refuses a style sheet that names something in the file, because one rule names it for every element it matches', () => {
    expect(refusal(text(svgOf('<style>.a{mask:url(#m)} .b{clip-path:url(#c)}</style><rect class="a" width="1" height="1"/>')))).toBe('too-complex')
    expect(refusal(text(svgOf('<STYLE>.a{fill:url( "#g" )}</STYLE>')))).toBe('too-complex')
    expect(vetIcon(text(svgOf('<style>.a{fill:#c33;stroke:#000}</style><rect class="a" width="1" height="1"/>'))).ok).toBe(true)
  })

  it('refuses an entity bomb before anything reads it', () => {
    expect(refusal(text(`<!DOCTYPE svg [<!ENTITY a "x">]><svg xmlns="http://www.w3.org/2000/svg"/>`))).toBe('not-an-image')
  })
})

describe('digestOf', () => {
  it('reads an SVG without its whitespace, so a re-indented copy is the same mark', () => {
    expect(digestOf(text('<svg xmlns="http://www.w3.org/2000/svg">\n  <rect width="1"/>\n</svg>'))).toBe(digestOf(text('<svg xmlns="http://www.w3.org/2000/svg"><rect width="1"/></svg>')))
  })

  it('reads anything else as it is', () => {
    expect(digestOf(pngOf(8, 8))).toBe(createHash('sha256').update(pngOf(8, 8)).digest('hex'))
    expect(digestOf(pngOf(8, 8))).not.toBe(digestOf(pngOf(8, 9)))
  })
})

describe('the marks the build bundles', () => {
  const folders = [new URL('../../../renderer/assets/integrations/', import.meta.url), new URL('../../../renderer/assets/tunnels/', import.meta.url)]
  const files = folders.flatMap((folder) => readdirSync(folder).filter((name) => !name.endsWith('.md')).map((name) => ({ name, bytes: readFileSync(new URL(name, folder)) })))

  it('are each in the table an installed icon is compared with, and none is there for nothing', () => {
    const table = Object.fromEntries(files.map(({ name, bytes }) => [name, digestOf(bytes)]))
    expect(BUILTIN_MARK_FILES).toEqual(table)
  })

  it('are never drawn beside an installed integration, byte for byte or re-indented', () => {
    for (const { name, bytes } of files) {
      const verdict = vetIcon(bytes)
      if (!verdict.ok) continue
      expect(takesBuiltInPlace('Some feed', verdict.digest, builtInNamesOf([], [])), name).toBe(true)
    }
  })
})

describe('takesBuiltInPlace', () => {
  // The reading is of whatever names it is given. The marks core lists are the ones it draws itself; Bitcoin, Ethereum, Ledger and IPFS are marks a package carries, named here as a list that holds them would.
  const builtIns = builtInNamesOf([{ name: 'Helios' }, { name: 'Boltz swaps' }, { name: "Orivon's ENS resolver" }], [...MARK_IDS, 'bitcoin', 'ethereum', 'ledger', 'ipfs', 'boltz', 'uniswap'])
  const own = digestOf(pngOf(16, 16))

  it('lets a name and an icon of its own be drawn', () => {
    expect(takesBuiltInPlace('Acme feed', own, builtIns)).toBe(false)
  })

  it('keeps the name of a built-in, however it is spelled, from an installed integration', () => {
    for (const name of ['Helios', 'helios', ' H e l i o s ', 'HELIOS!', 'Boltz-swaps', "orivon's ENS resolver", 'ＨＥＬＩＯＳ']) expect(takesBuiltInPlace(name, own, builtIns), name).toBe(true)
  })

  it('keeps the name of a service or feature a mark stands for, and the names Orivon reads records from', () => {
    for (const name of ['IPFS', 'Ethereum', 'Bitcoin', 'Orivon', 'ENS', 'DNS', 'Test fixture']) expect(takesBuiltInPlace(name, own, builtIns), name).toBe(true)
  })

  it('keeps a name that only looks like a built-in\'s: another alphabet, a capital i for an l, an accent, a width, a zero-width gap', () => {
    for (const name of ['H\u0435lios', 'HELI\u041eS', 'B\u043eltz swaps', 'Orivon\u2019s \u0415NS resolver', 'B\u043eltz', '\u0399PFS', 'H\u00e9lios', 'He\u200Blios', 'H.e.l.i.o.s', 'Hel\u0131os', 'He|ios', 'L\u0435dger', 'Iedger']) {
      expect(takesBuiltInPlace(name, own, builtIns), name).toBe(true)
    }
  })

  it('keeps a name that holds a built-in\'s name as a word, or as a run of words, and not one that holds its letters inside a longer word', () => {
    for (const name of ['Helios Connect', 'My Helios', 'L\u0435dger Connect', 'Ledger Live Connect', 'ENS Tools', 'Swapping by Boltz swaps', 'H\u0435lios-lite', 'He|ios Connect', 'Nym (beta)', 'L.e.d.g.e.r Pro']) {
      expect(takesBuiltInPlace(name, own, builtIns), name).toBe(true)
    }
    for (const name of ['Lens', 'Sensors', 'Heliosphere', 'Densities', 'Nymph', 'Dnsmasq', 'Hello', 'Acme feed', 'Bolt swaps']) {
      expect(takesBuiltInPlace(name, own, builtIns), name).toBe(false)
    }
  })

  it('keeps the name of a service a mark stands for when a trade mark, a modifier letter, a case change or a digit is all that joins it to the rest', () => {
    const marked = ['Ledger\u2122', 'ledger\u2122', 'LEDGER\u2120', 'Ledger\u2120', 'Ledger\u00ae', 'Ledger\u1d39', 'Ledger\u1d40\u1d39', 'Helios\u1d39', 'Helios\u02b0', 'Helios\u2122 Pro', 'Heli\u2122os']
    const joined = ['LedgerConnect', 'MyLedger', 'UniswapV4', 'Ledger2', 'Uniswap4', 'LEDGERConnect', 'ENSTools', 'MyENS', 'MyHeliosApp', '\uff2c\uff45\uff44\uff47\uff45\uff52\uff23\uff4f\uff4e\uff4e\uff45\uff43\uff54', 'L\u0435dgerConnect']
    const letters = ['Hel\u2071os', 'He\u02e1ios', 'Ledg\u1d49r', 'Ledge\u02b3', 'Ledg\u1d31r', 'L\u1d31dger', 'Ledg\u2091r']
    const unseen = ['Ledger\u00adConnect', 'Uniswap\u00adV4', 'Ledger\ufe0fConnect']
    for (const name of [...marked, ...joined, ...letters, ...unseen]) expect(takesBuiltInPlace(name, own, builtIns), name).toBe(true)
  })

  it('keeps a symbol that draws as a letter inside its word, in whatever width it is typed', () => {
    for (const name of ['He|ios', 'He\uff5cios', 'He|ios\u2122']) expect(takesBuiltInPlace(name, own, builtIns), name).toBe(true)
  })

  it('reads a circled or a parenthesised letter as the letter, and not as a mark beside the word', () => {
    for (const name of ['\u24bd\u24ba\u24c1\u24be\u24c4\u24c8', '\u24a3\u24a0\u24a7\u24a4\u24aa\u24ae', 'Ledg\u24d4r']) expect(takesBuiltInPlace(name, own, builtIns), name).toBe(true)
  })

  it('does not take a word for a built-in\'s because of the case or the digits around the letters of another', () => {
    for (const name of ['EnsembleApp', 'MyLensApp', 'iPhone', 'Hello2', 'DenseNet', 'Dnsmasq2', 'Heliosphere\u2122', 'Lens\u2122']) {
      expect(takesBuiltInPlace(name, own, builtIns), name).toBe(false)
    }
  })

  it('holds a built-in row\'s whole name however a mark or a modifier letter is added to it, and no other', () => {
    const rows = builtInNamesOf([{ name: 'Account' }, { name: 'Torrent' }], MARK_IDS)
    for (const name of ['Account\u2122', 'Torrent\u1d39', 'Account\u00ae']) expect(takesBuiltInPlace(name, own, rows), name).toBe(true)
    for (const name of ['TrezorAccount', 'Trezor Account\u2122', 'TorrentSearch', 'Torrent2', 'HandshakeNames', 'ArweaveGateway']) expect(takesBuiltInPlace(name, own, rows), name).toBe(false)
  })

  it('keeps its own icon for a name that only shares a word with the title of a built-in row', () => {
    const rows = builtInNamesOf([{ name: 'Account' }, { name: 'Names' }, { name: 'Torrent' }], MARK_IDS)
    for (const name of ['Trezor Account', 'Handshake Names', 'Torrent search', 'Arweave gateway']) expect(takesBuiltInPlace(name, own, rows), name).toBe(false)
    for (const name of ['Account', 'N\u0430mes', 'Torrent']) expect(takesBuiltInPlace(name, own, rows), name).toBe(true)
  })

  it('reads the names of the sources Orivon reads records from the same way', () => {
    for (const name of ['Th\u0435 Address', 'DN\u0405', 'Test f\u0456xture', 'The Address app']) expect(takesBuiltInPlace(name, own, builtIns), name).toBe(true)
  })

  it('holds a built-in\'s name in the lookalike alphabet no differently from the plain one', () => {
    const lookalike = builtInNamesOf([{ name: 'L\u0435dger Live' }], [])
    expect(takesBuiltInPlace('Ledger Live', own, lookalike)).toBe(true)
    expect(takesBuiltInPlace('Ledger', own, lookalike)).toBe(false)
  })

  it('reads a name of the longest length the contract allows, made of the shortest words', () => {
    const name = Array.from({ length: 30 }, (_, index) => String.fromCharCode(97 + (index % 26))).join(' ')
    expect(name.length).toBeLessThanOrEqual(INTEGRATION_LIMITS.nameLength)
    expect(takesBuiltInPlace(name, own, builtIns)).toBe(false)
    expect(takesBuiltInPlace(`${name.slice(0, 40)} E N S`, own, builtIns)).toBe(true)
  })
})

describe('takesBuiltInPlace against the packages the build ships', () => {
  const marked = digestOf(pngOf(24, 24, [200, 40, 40]))
  const own = digestOf(pngOf(16, 16))
  const shipped = builtInNamesOf([], MARK_IDS, { names: ['Bitcoin', 'Ledger', 'Nostr', 'Wallet account'], marks: [marked] })

  it('refuses the whole name of a shipped package, as it draws, beside any icon', () => {
    for (const name of ['Bitcoin', 'BITCOIN', ' B i t c o i n ', 'Ledg\u0435r', 'Bitco\u0456n', 'L\u0435dger\u2122', 'Wallet account', 'W\u0430llet Account']) expect(takesBuiltInPlace(name, own, shipped), name).toBe(true)
  })

  it('refuses a whole name in the ASCII lookalikes of a shipped one, and of the browser\'s own: l, i and 1, 0 and o, rn and m, vv and w', () => {
    for (const name of ['N0str', 'Bltcoin', 'B1tcoin', 'Vvallet account', 'Orlvon', 'ORIVON', 'Or1von']) expect(takesBuiltInPlace(name, own, shipped), name).toBe(true)
    expect(takesBuiltInPlace('rnaker', own, builtInNamesOf([], [], { names: ['Maker'], marks: [] }))).toBe(true)
  })

  it('never refuses a name that only holds a shipped name or its lookalike', () => {
    for (const name of ['N0str Relay Picker', 'Bltcoin Price Feed', 'Wallet accounts']) expect(takesBuiltInPlace(name, own, shipped), name).toBe(false)
  })

  it('never refuses a name that only holds a shipped package\'s, or one that is another word', () => {
    for (const name of ['Bitcoin Price Feed', 'Nostr Relay Picker', 'Ledger Connect', 'Bitcoins', 'Acme wallet']) expect(takesBuiltInPlace(name, own, shipped), name).toBe(false)
  })

  it('refuses the mark of a shipped package byte for byte, beside any name, and only that file', () => {
    expect(takesBuiltInPlace('Acme feed', marked, shipped)).toBe(true)
    expect(takesBuiltInPlace('Acme feed', digestOf(new Uint8Array([...pngOf(24, 24, [200, 40, 40]), 0])), shipped)).toBe(false)
  })

  it('reads nothing of a package when none is shipped', () => {
    const none = builtInNamesOf([], MARK_IDS)
    expect(takesBuiltInPlace('Ledg\u0435r', own, none)).toBe(false)
    expect(takesBuiltInPlace('Acme feed', marked, none)).toBe(false)
  })
})

describe('shippedMarkWords', () => {
  const names = ['Orivon Wallet', 'Orivon Bitcoin', 'Ledger Live path', 'Nostr (NIP-06)', 'ENS', 'Helios', 'Lens', 'Default search']

  it('is the stem of each bundled mark that a name the build ships holds as a word, and nothing for a service no name holds', () => {
    expect(shippedMarkWords(names).sort()).toEqual(['bitcoin', 'ens', 'ledger', 'nostr', 'orivon'])
    expect(shippedMarkWords(['Default search'])).toEqual([])
    expect(shippedMarkWords([])).toEqual([])
  })

  it('reads a name by the words it draws: lookalike letters, a cut by case or a mark, and no word that only holds a stem', () => {
    expect(shippedMarkWords(['L\u0435dger Live', 'BitcoinPay', 'Nostr\u2122'])).toEqual(['bitcoin', 'ledger', 'nostr'])
    expect(shippedMarkWords(['Bitcoins', 'Ledgerlike', 'Lens'])).toEqual([])
  })

  it('reads a run of words as one word: a name holds a stem across a space or a change of case, and no stem a run only contains', () => {
    expect(shippedMarkWords(['OpenRouter', 'Open AI']).sort()).toEqual(['openai', 'openrouter'])
    expect(shippedMarkWords(['Open Router models']).sort()).toEqual(['openrouter'])
    expect(shippedMarkWords(['Orivon Wallet'])).toEqual(['orivon'])
    expect(shippedMarkWords(['Open AIs', 'Open Routers'])).toEqual([])
  })

  it('has no word for a service with no bundled mark, and gives each stem of the bundled list when the build names them all', () => {
    expect(shippedMarkWords(['Helios'])).toEqual([])
    const stems = Object.keys(BUILTIN_MARK_FILES).map((file) => file.replace(/\.[^.]+$/, '')).sort()
    expect(shippedMarkWords(stems.map((stem) => `${stem.toUpperCase()} service`)).sort()).toEqual(stems)
  })
})

describe('ownMarkWords', () => {
  it('is the stem of an icon or picture file the package ships that the package\'s own name holds as a word', () => {
    expect(ownMarkWords('Acme', ['acme.png'])).toEqual(['acme'])
    expect(ownMarkWords('Acme Pay', ['icons/ACME.svg', undefined])).toEqual(['acme'])
    expect(ownMarkWords('Acm\u0435', ['icons/acme.webp'])).toEqual(['acme'])
    expect(ownMarkWords('AcmePay', ['acmepay.png'])).toEqual(['acmepay'])
    expect(ownMarkWords('Acme Pay', ['acmepay.png'])).toEqual(['acmepay'])
  })

  it('is one word for a file that several integrations of the package name, and for two files of one stem', () => {
    expect(ownMarkWords('Acme Wallet', ['icons/acme.png', 'icons/coin.png', 'icons/acme.png'])).toEqual(['acme'])
    expect(ownMarkWords('Acme', ['acme.png', 'icons/acme.svg'])).toEqual(['acme'])
  })

  it('is nothing for a file named for one integration of the package, for nothing, or for another word the name only starts with', () => {
    expect(ownMarkWords('Default feeds', ['icons/beta.png', 'icons/gamma.svg'])).toEqual([])
    expect(ownMarkWords('Acme', ['icon.svg', 'picture.png', '', 'icons/'])).toEqual([])
    expect(ownMarkWords('Acmeville', ['acme.png'])).toEqual([])
    expect(ownMarkWords('Acme', [])).toEqual([])
  })
})
