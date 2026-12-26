import { describe, expect, it } from 'vitest'
import { parseManifestJson } from '../manifest-json.js'

describe('parseManifestJson', () => {
  it('reads past a byte-order mark and comments, and leaves strings as they are', () => {
    const text = '\uFEFF{\n  // the name\n  "name": "a // b /* c */ \\"d\\"", /* over\n two lines */\n  "url": "https://a.test/*" // end\n}'
    expect(parseManifestJson(text, 'manifest.json')).toEqual({ name: 'a // b /* c */ "d"', url: 'https://a.test/*' })
  })

  it('says which file is not JSON', () => {
    expect(() => parseManifestJson('{ "name": }', 'manifest.json')).toThrow('manifest.json is not valid JSON')
  })
})
