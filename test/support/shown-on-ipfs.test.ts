// shownOnIpfs: the address the bar shows for a fixture name once the page has loaded from IPFS, for a name under a domain only the resolvers a build carries serve.
import { describe, expect, it } from 'vitest'
import { shownOnIpfs } from './e2e-helpers.js'

describe('shownOnIpfs', () => {
  it('shows a .eth name under ipfs://, whatever the path and the query', () => {
    expect(shownOnIpfs('https://tunnelled.eth/')).toBe('ipfs://tunnelled.eth/')
    expect(shownOnIpfs('https://tunnelled.eth/a/b?c=1#d')).toBe('ipfs://tunnelled.eth/a/b?c=1#d')
  })

  it('shows a .og name the same way', () => {
    expect(shownOnIpfs('https://fixture.og/')).toBe('ipfs://fixture.og/')
  })

  it('leaves an address no resolver serves as it is', () => {
    expect(shownOnIpfs('https://example.com/')).toBe('https://example.com/')
  })
})
