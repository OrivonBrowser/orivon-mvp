import { describe, expect, it } from 'vitest'
import { servedFeedUrl } from '../catalogue-feed-url.js'

const CID = `bafkrei${'a'.repeat(52)}`

describe('servedFeedUrl', () => {
  it('turns a feed at a content identifier into the https address the verifier serves it at', () => {
    const url = new URL(servedFeedUrl(`ipfs://${CID}`))
    expect(url.protocol).toBe('https:')
    expect(url.hostname).toBe('ipfs.orivon')
    expect(url.pathname).toBe(`/${CID}/`)
  })

  it('leaves an address that no protocol serves as it was', () => {
    expect(servedFeedUrl('mailto:someone@example.com')).toBe('mailto:someone@example.com')
  })
})
