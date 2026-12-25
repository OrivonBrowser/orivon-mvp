import { afterEach, describe, expect, it, vi } from 'vitest'
import { holdsText } from '../id-tripwire.js'

const ID = 'site-id-0123456789abcdef'
const bytes = new TextEncoder().encode(`before ${ID} after`)

describe('the search of an answer for the id of a site', () => {
  afterEach(() => { vi.restoreAllMocks() })

  it('finds the id in bytes read through a view or as a buffer, outside a view\'s window too', () => {
    expect(holdsText({ data: bytes }, ID)).toBe(true)
    expect(holdsText([bytes.buffer], ID)).toBe(true)
    expect(holdsText(bytes.subarray(0, 2), ID)).toBe(true)
    expect(holdsText([new Uint8Array(64), new DataView(new ArrayBuffer(8))], ID)).toBe(false)
  })

  it('reads a buffer once however many views share it', () => {
    const buffer = new ArrayBuffer(1024)
    const decode = vi.spyOn(TextDecoder.prototype, 'decode')
    expect(holdsText(Array.from({ length: 500 }, (_, at) => new Uint8Array(buffer, at)), ID)).toBe(false)
    expect(decode).toHaveBeenCalledOnce()
  })
})
