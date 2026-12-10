import { describe, expect, it } from 'vitest'
import { decodeSwarmPublish } from '../decoders/swarm-publish.js'

const text = (value: string): Uint8Array => new TextEncoder().encode(value)

describe('the swarm-publish decoder', () => {
  it('says a feed is made under the label a site chose', () => {
    expect(decodeSwarmPublish(Uint8Array.from([3, ...text('site')]))).toBe('Make a feed named "site" for this site on Swarm')
  })

  it('refuses a payload it does not understand, a label it cannot show and anything of the wrong length', () => {
    expect(decodeSwarmPublish(Uint8Array.from([9]))).toBeNull()
    expect(decodeSwarmPublish(Uint8Array.from([1, 2, 3]))).toBeNull()
    expect(decodeSwarmPublish(Uint8Array.from([2, 2, 3]))).toBeNull()
    expect(decodeSwarmPublish(new Uint8Array())).toBeNull()
    expect(decodeSwarmPublish(Uint8Array.from([3]))).toBeNull()
    expect(decodeSwarmPublish(Uint8Array.from([3, ...text('bad\nlabel')]))).toBeNull()
    expect(decodeSwarmPublish(Uint8Array.from([3, ...text('x'.repeat(65))]))).toBeNull()
  })
})
