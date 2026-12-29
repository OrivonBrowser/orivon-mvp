import { describe, expect, it } from 'vitest'
import { parseManifest } from '../manifest.js'

// A declared path names the file that is fetched and held. What a URL would read differently is refused.

const parse = (over: Record<string, unknown>): boolean => parseManifest(JSON.stringify({
  orivonApiVersion: 0, id: 'app.orivon.example', name: 'Example', version: '1.0.0', entry: 'index.html', capabilities: {}, ...over
})).ok

describe('entry and assets paths', () => {
  it('refuses a name a URL would cut short', () => {
    for (const path of ['C# notes.md', 'what?.html', 'a?b.html', 'docs#1/a.js', 'a\tb.js', 'a\nb.js']) {
      expect(parse({ assets: [path] }), JSON.stringify(path)).toBe(false)
      expect(parse({ entry: path }), JSON.stringify(path)).toBe(false)
    }
  })

  it('accepts a query or fragment written after a file name, and the encoded characters', () => {
    expect(parse({ entry: 'index.html#/home', assets: ['app.js?v=2', 'C%23 notes.md', 'what%3F.html'] })).toBe(true)
  })

  it('counts two spellings of one file as the same file', () => {
    expect(parse({ assets: ['lib.wasm?1', 'lib.wasm?2'] })).toBe(false)
    expect(parse({ assets: ['index.html?x'] })).toBe(false)
    expect(parse({ assets: ['.well-known/orivon.json?x'] })).toBe(false)
  })
})
