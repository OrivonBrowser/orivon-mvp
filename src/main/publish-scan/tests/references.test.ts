import { describe, expect, it } from 'vitest'
import { referenceFileOf, scanReferences } from '../references.js'
import { sourceMapComments, sourceMapFile } from '../source-maps.js'

const origins = (text: string, path: string): string[] => {
  const file = referenceFileOf(path)
  return file === undefined ? [] : scanReferences(text, path, file).map((finding) => finding.reason.slice(finding.reason.lastIndexOf(' ') + 1))
}

describe('source maps', () => {
  it('flags a .map file by its name', () => {
    expect(sourceMapFile('assets/app.js.map')).toMatchObject({ kind: 'source-map', severity: 'block', path: 'assets/app.js.map' })
    expect(sourceMapFile('assets/app.js')).toBeUndefined()
  })

  it('flags a sourceMappingURL comment in a script and a style sheet, on its line, in either spelling', () => {
    const script = sourceMapComments('const a = 1\n//# sourceMappingURL=app.js.map\n', 'app.js')
    expect(script).toEqual([expect.objectContaining({ kind: 'source-map', line: 2, severity: 'block' })])
    expect(sourceMapComments('a{}\n/*# sourceMappingURL=a.css.map */', 'a.css')).toHaveLength(1)
    expect(sourceMapComments('//@ sourceMappingURL=old.js.map', 'old.js')).toHaveLength(1)
    expect(sourceMapComments('//# sourceMappingURL=data:application/json;base64,e30=', 'inline.mjs')[0]?.reason).toContain('inside the file')
  })

  it('does not flag the words in a page, or a script that has none', () => {
    expect(sourceMapComments('//# sourceMappingURL=a.map', 'page.html')).toEqual([])
    expect(sourceMapComments('const x = 1', 'a.js')).toEqual([])
  })
})

describe('references to other servers', () => {
  it('lists each origin a page loads, by origin and as a warning', () => {
    const page = '<link rel="stylesheet" href="https://fonts.example.org/css?family=x"><script src="//cdn.example.net/lib.js"></script><img src="https://img.example.org:8443/a.png?x=1" srcset="https://img2.example.org/a.png 1x, /local.png 2x"><iframe src="http://frame.example.org/"></iframe>'
    expect(origins(page, 'index.html')).toEqual(['https://fonts.example.org', '//cdn.example.net', 'https://img.example.org:8443', 'https://img2.example.org', 'http://frame.example.org'])
    expect(scanReferences(page, 'index.html', 'markup')[0]).toMatchObject({ kind: 'other-server', severity: 'warn', path: 'index.html' })
  })

  it('does not count a link the visitor follows, a relative address, or an XML namespace', () => {
    const page = '<a href="https://elsewhere.example.org/page">link</a><svg xmlns="http://www.w3.org/2000/svg"><use href="#a"/></svg><img src="/a.png"><form action="/post">'
    expect(origins(page, 'index.html')).toEqual([])
  })

  it('counts a form that posts elsewhere and a style attribute that loads', () => {
    expect(origins('<form action="https://forms.example.org/submit"></form>', 'a.html')).toEqual(['https://forms.example.org'])
    expect(origins('<div style="background:url(https://bg.example.org/x.png)"></div>', 'a.html')).toEqual(['https://bg.example.org'])
  })

  it('reads url() and @import in a style sheet, quoted or not', () => {
    const css = '@import "https://css.example.org/base.css";\n.a{background:url(https://img.example.org/a.png)}\n.b{background:url( "//img3.example.org/b.png" )}\n.c{background:url(local.png)}'
    expect(origins(css, 'site.css')).toEqual(['https://css.example.org', 'https://img.example.org', '//img3.example.org'])
  })

  it('reads the strings of a script that are an address, and the inline scripts of a page, and leaves comments alone', () => {
    const script = '// see https://comment.example.org/docs\nfetch("https://api.example.org/v1/items")\nconst ws = \'//sock.example.org/live\'\nconst ns = "http://www.w3.org/2000/svg"'
    expect(origins(script, 'app.js')).toEqual(['https://api.example.org', '//sock.example.org'])
    expect(origins('<script>fetch("https://inline.example.org/x")</script>', 'a.html')).toEqual(['https://inline.example.org'])
  })

  it('gives an origin once per file, with the line it first appears on, and keeps a username out of it', () => {
    const text = 'a\nfetch("https://user:pw@api.example.org/a")\nfetch("https://api.example.org/b")'
    const found = scanReferences(text, 'app.js', 'script')
    expect(found).toHaveLength(1)
    expect(found[0]).toMatchObject({ line: 2, reason: "a visitor's browser would load https://api.example.org" })
    expect(JSON.stringify(found)).not.toContain('pw')
  })

  it('reads a file by its extension, and not a text file or an image', () => {
    expect(referenceFileOf('a.html')).toBe('markup')
    expect(referenceFileOf('a.svg')).toBe('markup')
    expect(referenceFileOf('a.css')).toBe('style')
    expect(referenceFileOf('a.mjs')).toBe('script')
    expect(referenceFileOf('notes.txt')).toBeUndefined()
  })
})

describe('a large page of signs that close nothing', () => {
  const SIZE = 512 * 1024
  const filled = (unit: string): string => unit.repeat(Math.ceil(SIZE / unit.length))

  it.each(['if a <b then c\n', '<script>x\n', '<style>x\n', '<script x\n'])('is read in time that grows with its size: %j', (unit) => {
    const started = performance.now()
    expect(origins(filled(unit), 'log.html')).toEqual([])
    expect(performance.now() - started).toBeLessThan(2000)
  }, 120_000)

  it('still reads the tags and blocks that are closed', () => {
    const page = '<p>a <b then c</p><img alt="x<3" src="https://img.example/a.png"><SCRIPT type=module>load("https://js.example/x")</SCRIPT><style>a{}</style><script>fetch("https://late.example/")</script><script>unclosed "https://not.example/"'
    expect(origins(page, 'a.html')).toEqual(['https://img.example', 'https://js.example', 'https://late.example'])
  })
})
