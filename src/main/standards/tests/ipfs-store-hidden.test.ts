import { describe, expect, it } from 'vitest'
import { decodeBuiltin } from '../builtin-decoders.js'
import { hasHidden } from '../../../standards/decoders/hidden-characters.js'

function add (name: string): Uint8Array {
  const header = new Uint8Array(5)
  header[0] = 1
  new DataView(header.buffer).setUint32(1, 10)
  return Uint8Array.from([...header, ...new TextEncoder().encode(name)])
}

describe('the ipfs-store decoder in the built-in set', () => {
  it('spells a name made of characters that draw as blank instead of refusing it', () => {
    for (const name of ['notes ❤️.txt', '⠀'.repeat(40)]) {
      const outcome = decodeBuiltin('ipfs-store', add(name))
      expect(outcome.ok, name).toBe(true)
      if (!outcome.ok) continue
      const text = outcome.facts
      expect(text).toContain('\\u{')
      expect(hasHidden(text)).toBe(false)
    }
  })
})
