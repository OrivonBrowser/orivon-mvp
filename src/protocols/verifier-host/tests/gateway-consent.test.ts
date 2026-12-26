import { describe, expect, it } from 'vitest'
import { CONSENT_LIFE_MS, CONSENT_PATH, SourceConsent, consentKey } from '../gateway-consent.js'

const SITE = 'https://a.eth'
const GATEWAYS_ROW = 'a-row-set-to-ask'
const NODE_ROW = 'ipfs-node'

describe('the source consent', () => {
  it('leads to one path for every row, which the link tells the row by', () => {
    expect(CONSENT_PATH).toBe('/.orivon/load-through')
  })

  it('refuses a token made for one row when it is pressed with another row\'s source', () => {
    const consent = new SourceConsent()
    const token = consent.tokenFor(SITE, 'swarm-node')
    expect(consent.grant(SITE, 'ipfs-node', token)).toBe(false)
    expect(consent.grant(SITE, 'swarm-node', token)).toBe(true)
    expect(consent.pending(SITE)).toBe('swarm-node')
    expect(consent.take(SITE, GATEWAYS_ROW)).toBe(false)
    expect(consent.take(SITE, 'swarm-node')).toBe(true)
  })

  it('knows no site until the person says yes for it, and no request without a page', () => {
    const consent = new SourceConsent()
    expect(consent.take(SITE, GATEWAYS_ROW)).toBe(false)
    expect(consent.take(undefined, GATEWAYS_ROW)).toBe(false)
    expect(consent.pending(SITE)).toBeUndefined()
  })

  it('gives a yes for the site whose page gave the token, to one load, and to that site alone', () => {
    const consent = new SourceConsent()
    expect(consent.grant(SITE, GATEWAYS_ROW, consent.tokenFor(SITE, GATEWAYS_ROW))).toBe(true)
    expect(consent.take('https://b.eth', GATEWAYS_ROW)).toBe(false)
    expect(consent.take(SITE, GATEWAYS_ROW)).toBe(true)
    // Used up: the next load asks again.
    expect(consent.take(SITE, GATEWAYS_ROW)).toBe(false)
  })

  it('names the row a pending yes is for, and keeps it for the walk that stops at that row', () => {
    const consent = new SourceConsent()
    consent.grant(SITE, GATEWAYS_ROW, consent.tokenFor(SITE, GATEWAYS_ROW))
    expect(consent.pending(SITE)).toBe(GATEWAYS_ROW)
    expect(consent.pending('https://b.eth')).toBeUndefined()
    expect(consent.take(SITE, NODE_ROW)).toBe(false)
    expect(consent.pending(SITE)).toBe(GATEWAYS_ROW)
    expect(consent.take(SITE, GATEWAYS_ROW)).toBe(true)
    expect(consent.pending(SITE)).toBeUndefined()
  })

  it('takes a token no more once its yes has been used by a load, and the next page carries another', () => {
    const consent = new SourceConsent()
    const token = consent.tokenFor(SITE, GATEWAYS_ROW)
    const other = consent.tokenFor(SITE, NODE_ROW)
    consent.grant(SITE, GATEWAYS_ROW, token)
    // A second click before the load has taken the yes is the same yes.
    expect(consent.grant(SITE, GATEWAYS_ROW, token)).toBe(true)
    expect(consent.take(SITE, GATEWAYS_ROW)).toBe(true)
    expect(consent.grant(SITE, GATEWAYS_ROW, token)).toBe(false)
    expect(consent.tokenFor(SITE, GATEWAYS_ROW)).not.toBe(token)
    expect(consent.grant(SITE, GATEWAYS_ROW, consent.tokenFor(SITE, GATEWAYS_ROW))).toBe(true)
    // The page of another tab that offers another row keeps its own token.
    expect(consent.grant(SITE, NODE_ROW, other)).toBe(true)
  })

  it('asks again for a second press, and forgets a yes no load used', () => {
    let now = 1_000
    const consent = new SourceConsent(() => now)
    consent.grant(SITE, GATEWAYS_ROW, consent.tokenFor(SITE, GATEWAYS_ROW))
    now += CONSENT_LIFE_MS + 1
    expect(consent.pending(SITE)).toBeUndefined()
    expect(consent.take(SITE, GATEWAYS_ROW)).toBe(false)
    consent.grant(SITE, GATEWAYS_ROW, consent.tokenFor(SITE, GATEWAYS_ROW))
    expect(consent.take(SITE, GATEWAYS_ROW)).toBe(true)
  })

  it('refuses a token made for another site or another row, a forged one, a missing one and a request with no site', () => {
    const consent = new SourceConsent()
    expect(consent.grant(SITE, GATEWAYS_ROW, consent.tokenFor('https://b.eth', GATEWAYS_ROW))).toBe(false)
    expect(consent.grant(SITE, GATEWAYS_ROW, consent.tokenFor(SITE, NODE_ROW))).toBe(false)
    expect(consent.grant(SITE, NODE_ROW, consent.tokenFor(SITE, GATEWAYS_ROW))).toBe(false)
    expect(consent.grant(SITE, GATEWAYS_ROW, 'forged')).toBe(false)
    expect(consent.grant(SITE, GATEWAYS_ROW, null)).toBe(false)
    expect(consent.grant(undefined, GATEWAYS_ROW, consent.tokenFor(SITE, GATEWAYS_ROW))).toBe(false)
    expect(consent.pending(SITE)).toBeUndefined()
  })

  it('does not honour a token from another run of the host', () => {
    const earlier = new SourceConsent()
    const later = new SourceConsent()
    expect(later.grant(SITE, GATEWAYS_ROW, earlier.tokenFor(SITE, GATEWAYS_ROW))).toBe(false)
  })
})

describe('what a yes is kept under', () => {
  it('is the site on its own for a direct tab, and the route with the site for a tunnelled one', () => {
    expect(consentKey(SITE, 'direct')).toBe(SITE)
    expect(consentKey(SITE, 'nym')).not.toBe(SITE)
    expect(consentKey(SITE, 'nym')).not.toBe(consentKey(SITE, 'socks5'))
    expect(consentKey(undefined, 'nym')).toBeUndefined()
  })
})
