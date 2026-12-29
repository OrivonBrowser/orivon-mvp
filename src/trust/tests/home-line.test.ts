import { describe, expect, it } from 'vitest'
import { homeLine, originHost } from '../home-line.js'

describe('originHost', () => {
  it('is the host of an origin, lower case, with no port', () => {
    expect(originHost('https://thelounge.orivonstack.eth')).toBe('thelounge.orivonstack.eth')
    expect(originHost('http://localhost:8080')).toBe('localhost')
  })

  it('is empty for text that is no origin', () => {
    expect(originHost('not an origin')).toBe('')
  })
})

describe('homeLine', () => {
  it('names the home a Web3site gives when it is not this address', () => {
    expect(homeLine('bafy.ipfs.orivon', 'app.eth')).toBe('This Web3site names app.eth as its home.')
  })

  it('says nothing at the home itself or for a Web3site that names none', () => {
    expect(homeLine('app.eth', 'app.eth')).toBeUndefined()
    expect(homeLine('app.eth', undefined)).toBeUndefined()
  })
})
