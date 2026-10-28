import { describe, expect, it } from 'vitest'
import type { SiteTrust } from '../../main/browsing/site-trust.js'
import { connectionLabel, showsCertificate } from '../site-info/main-view.js'

// The words and the rows the popover's main page decides; the DOM is covered by the end-to-end specs that open the popover.

const trustOf = (connection: SiteTrust['connection']): SiteTrust => ({ connection }) as unknown as SiteTrust

describe('connectionLabel', () => {
  it('reads secure, cached and not secure', () => {
    expect(connectionLabel('secure', true)).toBe('Connection is secure')
    expect(connectionLabel('cached', true)).toBe('Running from local cache, pinned')
    expect(connectionLabel('insecure', false)).toBe('Connection is not secure')
  })

  it('says why a page at an https origin is not secure: it came over plain HTTP', () => {
    expect(connectionLabel('insecure', true)).toBe('Connection is not secure: this page came over plain HTTP')
  })
})

describe('showsCertificate', () => {
  it('shows it for a page that came over https, before the trust has arrived and for an app run from its cache', () => {
    expect(showsCertificate('https://site.eth', trustOf('secure'))).toBe(true)
    expect(showsCertificate('https://site.eth', null)).toBe(true)
    expect(showsCertificate('https://site.eth', trustOf('cached'))).toBe(true)
  })

  it('hides it for a page served over plain HTTP under an https name: the certificate would be Orivon\'s, not the server\'s', () => {
    expect(showsCertificate('https://shop.eth', trustOf('insecure'))).toBe(false)
  })

  it('has none for an origin that is not https', () => {
    expect(showsCertificate('http://127.0.0.1:8875', trustOf('insecure'))).toBe(false)
    expect(showsCertificate('http://127.0.0.1:8875', null)).toBe(false)
  })
})
