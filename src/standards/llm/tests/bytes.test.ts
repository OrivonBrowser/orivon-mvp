import { createHash, createHmac } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { base64, hmac, joined, sha256, utf8 } from '../bytes.js'

describe('the byte work of a page', () => {
  const text = 'h\u00e9llo \ud83d\ude00 {"a":1}'
  const key = new Uint8Array(32).fill(9)

  it('hashes and signs as Node does, so a hash made here is the one made there', async () => {
    expect(await sha256(text)).toBe(createHash('sha256').update(text).digest('base64url'))
    expect(await hmac(key, text)).toBe(createHmac('sha256', key).update(text).digest('base64url'))
  })

  it('writes base64 as Node does, past the size one call of fromCharCode takes', () => {
    const bytes = Uint8Array.from({ length: 200_003 }, (_value, at) => at % 251)
    expect(base64(bytes)).toBe(Buffer.from(bytes).toString('base64'))
  })

  it('joins the chunks of a body in order', () => {
    expect(joined([utf8('ab'), utf8(''), utf8('cd')])).toEqual(utf8('abcd'))
  })
})
