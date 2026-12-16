import { describe, expect, it } from 'vitest'
import { checkFilename, inFolder } from '../filename.js'
import { EthfsRefused } from '../refused.js'

function reason (fn: () => unknown): string | undefined {
  try {
    fn()
  } catch (error) {
    return error instanceof EthfsRefused ? error.reason : 'other'
  }
  return undefined
}

describe('checkFilename', () => {
  it('accepts a name the chain keeps as written', () => {
    expect(reason(() => checkFilename('p5-v1.5.0.min.js.gz'))).toBeUndefined()
    expect(reason(() => checkFilename('folder/ünïcode 日本.txt'))).toBeUndefined()
    expect(reason(() => checkFilename('😀.txt'))).toBeUndefined()
  })

  it('refuses an empty name, a control character, a lone surrogate and a name over the limit', () => {
    expect(reason(() => checkFilename(''))).toBe('bad-name')
    expect(reason(() => checkFilename('a\nb'))).toBe('bad-name')
    expect(reason(() => checkFilename('a\u0000b'))).toBe('bad-name')
    expect(reason(() => checkFilename('a\u007fb'))).toBe('bad-name')
    expect(reason(() => checkFilename('a\ud800b'))).toBe('bad-name')
    expect(reason(() => checkFilename('a\udc00'))).toBe('bad-name')
    expect(reason(() => checkFilename('x'.repeat(1024)))).toBeUndefined()
    expect(reason(() => checkFilename('x'.repeat(1025)))).toBe('bad-name')
    expect(reason(() => checkFilename('日'.repeat(342)))).toBe('bad-name')
  })
})

describe('inFolder', () => {
  it('puts a path under a folder', () => {
    expect(inFolder('0xabc', 'index.html')).toBe('0xabc/index.html')
    expect(inFolder('me/site', 'css/app.css')).toBe('me/site/css/app.css')
  })

  it('refuses an empty, dot or dot-dot segment and a backslash in either part', () => {
    for (const bad of ['', '/a', 'a/', 'a//b', '.', '..', 'a/../b', 'a/./b', 'a\\b']) {
      expect(reason(() => inFolder(bad, 'x'))).toBe('bad-name')
      expect(reason(() => inFolder('me', bad))).toBe('bad-name')
    }
  })

  it('checks the whole name', () => {
    expect(reason(() => inFolder('a'.repeat(600), 'b'.repeat(600)))).toBe('bad-name')
  })
})
