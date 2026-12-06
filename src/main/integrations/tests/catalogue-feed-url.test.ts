import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ipfsClaims } from '../../../packages/ipfs/integration/tests/host-world.test-helpers.js'
import { BUILTIN_ADDRESSES } from '../../../protocols/builtin.js'
import { servedFeedUrl } from '../catalogue-feed-url.js'

const CID = `bafkrei${'a'.repeat(52)}`

describe('servedFeedUrl', () => {
  // `ipfs://` is served while the IPFS package's reader claims the scheme, as it does in a running browser.
  beforeAll(() => { BUILTIN_ADDRESSES.claimSchemes(ipfsClaims()) })
  afterAll(() => { BUILTIN_ADDRESSES.claimSchemes([]) })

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
