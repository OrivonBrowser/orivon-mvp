import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { INTEGRATION_LIMITS } from '../../../contracts/index.js'
import { BUILTIN_MARK_FILES } from '../builtins/mark-digests.js'
import { MARK_IDS } from '../builtins/marks.js'
import { builtInNamesOf, comparableName, digestOf, takesBuiltInPlace, vetIcon } from '../icon-vetting.js'
import { icoOf, pngOf, svgOf, text, webpOf } from './icon-fixtures.js'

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
      expect(takesBuiltInPlace('Some feed', verdict.digest, new Set()), name).toBe(true)
    }
  })
})

describe('takesBuiltInPlace', () => {
  const builtIns = builtInNamesOf([{ name: 'Helios' }, { name: 'Chainlink prices' }, { name: "Orivon's ENS resolver" }], MARK_IDS)
  const own = digestOf(pngOf(16, 16))

  it('lets a name and an icon of its own be drawn', () => {
    expect(takesBuiltInPlace('Acme feed', own, builtIns)).toBe(false)
  })

  it('keeps the name of a built-in, however it is spelled, from an installed integration', () => {
    for (const name of ['Helios', 'helios', ' H e l i o s ', 'HELIOS!', 'Chainlink-prices', "orivon's ENS resolver", 'ＨＥＬＩＯＳ']) expect(takesBuiltInPlace(name, own, builtIns), name).toBe(true)
  })

  it('keeps the name of a service or feature a mark stands for, and the names Orivon reads records from', () => {
    for (const name of ['IPFS', 'Ethereum', 'Bitcoin', 'Orivon', 'ENS', 'DNS', 'Test fixture']) expect(takesBuiltInPlace(name, own, builtIns), name).toBe(true)
  })

  it('compares names by their letters and digits', () => {
    expect(comparableName(' Ａcme  Feed-2 ')).toBe('acmefeed2')
  })
})
