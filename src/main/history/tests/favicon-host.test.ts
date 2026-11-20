import { describe, expect, it } from 'vitest'
import { faviconHost } from '../favicon-host.js'

describe('faviconHost', () => {
  it('is the lower-cased host, with a port that is not the usual one and without a path: two servers on one machine are two sites', () => {
    expect(faviconHost('https://Docs.Example.com:8443/a/b?q=1#x')).toBe('docs.example.com:8443')
    expect(faviconHost('http://127.0.0.1:3000/')).toBe('127.0.0.1:3000')
    expect(faviconHost('http://127.0.0.1:9291/app')).not.toBe(faviconHost('http://127.0.0.1:3000/'))
    expect(faviconHost('https://docs.example.com:443/')).toBe('docs.example.com')
  })

  it('names the site of a dweb address the way the person sees it', () => {
    expect(faviconHost('ipfs://bafybeigdyrzt/readme')).toBe('bafybeigdyrzt')
    expect(faviconHost('ipns://docs.eth/')).toBe('docs.eth')
  })

  it('names the site of a name the bar shows with no scheme as its own https site', () => {
    expect(faviconHost('vitalik.eth')).toBe('vitalik.eth')
    expect(faviconHost('Vitalik.eth/blog/a?x=1#top')).toBe('vitalik.eth')
    expect(faviconHost('vitalik.eth')).toBe(faviconHost('https://vitalik.eth/'))
  })

  it('is null for a page history does not keep, and for what is not an address', () => {
    for (const address of ['orivon://settings/', 'file:///etc/passwd', 'about:blank', 'data:text/plain,hi', 'not a url', '']) {
      expect(faviconHost(address)).toBeNull()
    }
  })
})
