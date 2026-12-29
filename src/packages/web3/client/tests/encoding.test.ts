import { describe, expect, it } from 'vitest'
import { checkContentEncoding } from '../encoding.js'
import { LIMITS } from '../limits.js'
import { thrown } from './synthetic.test-helpers.js'

describe('Content-Encoding (ERC-7618): checked, never undone', () => {
  it.each([
    ['gzip', 'gzip'],
    ['GZIP', 'gzip'],
    [' br ', 'br'],
    ['zstd', 'zstd'],
    ['deflate, gzip', 'deflate, gzip'],
    [' gzip ,Deflate', 'gzip, deflate'],
    ['identity, gzip', 'gzip']
  ])('passes %j on as %j', (header, served) => {
    expect(checkContentEncoding(header)).toBe(served)
  })

  it('serves no encoding for none, an empty value or identity', () => {
    expect(checkContentEncoding(undefined)).toBeUndefined()
    expect(checkContentEncoding('')).toBeUndefined()
    expect(checkContentEncoding('identity')).toBeUndefined()
    expect(checkContentEncoding(' , identity ,')).toBeUndefined()
  })

  it('is an unsupported-encoding error for an encoding a browser does not undo', () => {
    for (const name of ['compress', 'x-gzip', 'gzip, rot13', 'aes128gcm']) {
      const error = thrown(() => checkContentEncoding(name))
      expect(error.code, name).toBe('unsupported-encoding')
      expect(error.facts, name).toMatchObject({ reason: 'unknown' })
    }
  })

  it('refuses a list past the limit before it looks at a name in it', () => {
    expect(checkContentEncoding(Array(LIMITS.encodings).fill('gzip').join(','))).toBeDefined()
    const error = thrown(() => checkContentEncoding(Array(LIMITS.encodings + 1).fill('nonsense').join(',')))
    expect(error.facts).toMatchObject({ reason: 'too-many', limit: LIMITS.encodings })
  })
})
