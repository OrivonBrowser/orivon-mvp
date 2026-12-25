import { describe, expect, it } from 'vitest'
import { browserProof, isBrowserProof } from '../browser-proof.js'

describe('the proof that the browser made a request', () => {
  it('holds for the host it was made for, under the secret it was made with, and for nothing else', () => {
    const proof = browserProof('secret', 'a.eth')
    expect(isBrowserProof('secret', 'a.eth', proof)).toBe(true)
    expect(isBrowserProof('secret', 'b.eth', proof)).toBe(false)
    expect(isBrowserProof('another run', 'a.eth', proof)).toBe(false)
    expect(isBrowserProof('secret', 'a.eth', undefined)).toBe(false)
    expect(isBrowserProof('secret', 'a.eth', 'made up')).toBe(false)
    expect(isBrowserProof('secret', 'a.eth', [proof])).toBe(false)
  })
})
