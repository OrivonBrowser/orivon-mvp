import { describe, expect, it } from 'vitest'
import { handOnAddress } from '../tab-address.js'

describe('handOnAddress', () => {
  it('is the address the bar shows when it names a scheme', () => {
    expect(handOnAddress({ displayUrl: 'ipfs://bafy/x', url: 'https://bafy.ipfs.orivon/x' })).toBe('ipfs://bafy/x')
    expect(handOnAddress({ displayUrl: 'web3://vitalik.eth/', url: 'https://vitalik.eth/' })).toBe('web3://vitalik.eth/')
    expect(handOnAddress({ displayUrl: 'https://example.com/', url: 'https://example.com/' })).toBe('https://example.com/')
  })

  it('is the tab\'s own URL when the bar shows a name with no scheme', () => {
    expect(handOnAddress({ displayUrl: 'vitalik.eth', url: 'https://vitalik.eth/' })).toBe('https://vitalik.eth/')
    expect(handOnAddress({ displayUrl: 'vitalik.eth/blog/a?x=1#top', url: 'https://vitalik.eth/blog/a?x=1#top' })).toBe('https://vitalik.eth/blog/a?x=1#top')
  })

  it('is empty when the bar shows nothing', () => {
    expect(handOnAddress({ displayUrl: '', url: 'about:blank' })).toBe('')
  })
})
