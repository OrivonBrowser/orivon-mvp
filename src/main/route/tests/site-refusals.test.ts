// What a proxy's refusal of a site is called, and how long the front remembers it for the sheet over the tab. The proxy answered, so the tunnel worked: the words say the site
// refused the connection, or could not be reached, and name no site, address or proxy.

import { describe, expect, it } from 'vitest'
import { SOCKS5_REPLY } from '../../../broker/route/socks5.js'
import { createSiteRefusals, isSiteRefusalWord, SITE_REFUSAL_MEMORY_MS, SITE_REFUSAL_WORDS, SITES_REMEMBERED, siteRefusalSentence, siteWordOfReply } from '../site-refusals.js'

describe('what a proxy\'s reply to a connection means', () => {
  it('is the site refusing the connection for "connection refused", and the site out of reach for a network, a host or a time that did not answer', () => {
    expect(siteWordOfReply(SOCKS5_REPLY.ConnectionRefused)).toBe('site-refused')
    for (const reply of [SOCKS5_REPLY.NetworkUnreachable, SOCKS5_REPLY.HostUnreachable, SOCKS5_REPLY.TTLExpired]) expect(siteWordOfReply(reply), String(reply)).toBe('site-unreachable')
  })

  it('is nothing for a refusal the proxy made for itself (a failure, a rule, a command or an address it does not take), and for a code that is no reply', () => {
    for (const reply of [SOCKS5_REPLY.Failure, SOCKS5_REPLY.NotAllowed, SOCKS5_REPLY.CommandNotSupported, SOCKS5_REPLY.AddressNotSupported, 0, 9, 255, -1]) expect(siteWordOfReply(reply), String(reply)).toBeUndefined()
  })

  it('knows its own words and no other', () => {
    for (const word of SITE_REFUSAL_WORDS) expect(isSiteRefusalWord(word), word).toBe(true)
    for (const word of ['carry', 'refused', 'unreachable', 'spelling', '', 3, null, undefined]) expect(isSiteRefusalWord(word), String(word)).toBe(false)
  })
})

describe('what the sheet says for each word', () => {
  it('says the site refused the connection, and that a site that serves plain http opens with http:// in front', () => {
    const text = siteRefusalSentence('site-refused')
    expect(text).toBe('The tunnel tried to reach this site, and the site refused the connection. If the site serves its pages over plain http, open the address with http:// in front.')
  })

  it('says the tunnel could not reach the site, without saying the site is down or that the name is wrong', () => {
    const text = siteRefusalSentence('site-unreachable')
    expect(text).toBe('The tunnel could not reach this site. It may be down, or the address may have a typing mistake.')
  })

  it('never says the tunnel did not carry the page, and names no site, address, port or setting', () => {
    for (const word of SITE_REFUSAL_WORDS) {
      const text = siteRefusalSentence(word)
      expect(text, word).not.toContain('did not carry')
      expect(text, word).not.toMatch(/\d+\.\d+|:\d{2,}|Settings/)
    }
  })
})

describe('the memory of what a proxy said about a host and port', () => {
  it('is the word of the last reply noted for the host and port', () => {
    const sites = createSiteRefusals()
    sites.note('shop.example', 443, SOCKS5_REPLY.ConnectionRefused)
    sites.note('far.example', 443, SOCKS5_REPLY.HostUnreachable)
    expect(sites.reasonFor('shop.example', 443)).toBe('site-refused')
    expect(sites.reasonFor('far.example', 443)).toBe('site-unreachable')
    expect(sites.reasonFor('shop.example', 8443), 'another port is another connection').toBeUndefined()
    expect(sites.reasonFor('other.example', 443)).toBeUndefined()
    sites.note('shop.example', 443, SOCKS5_REPLY.TTLExpired)
    expect(sites.reasonFor('shop.example', 443), 'the newer reply replaces the older').toBe('site-unreachable')
  })

  it('reads a host as the sheet writes it: in any case, with or without the root dot', () => {
    const sites = createSiteRefusals()
    sites.note('Shop.Example.', 443, SOCKS5_REPLY.ConnectionRefused)
    expect(sites.reasonFor('shop.example', 443)).toBe('site-refused')
  })

  it('keeps nothing for a reply that is not about the site, and forgets a word when the connection is carried or fails another way', () => {
    const sites = createSiteRefusals()
    sites.note('shop.example', 443, SOCKS5_REPLY.NotAllowed)
    expect(sites.reasonFor('shop.example', 443)).toBeUndefined()
    sites.note('shop.example', 443, SOCKS5_REPLY.ConnectionRefused)
    sites.note('shop.example', 443, undefined)
    expect(sites.reasonFor('shop.example', 443), 'the proxy could not be used after that, or the site opened').toBeUndefined()
    sites.note('shop.example', 443, SOCKS5_REPLY.ConnectionRefused)
    sites.note('shop.example', 443, SOCKS5_REPLY.Failure)
    expect(sites.reasonFor('shop.example', 443), 'the newest answer says nothing of the site').toBeUndefined()
  })

  it('forgets a word after half a minute, and not before', () => {
    let now = 1_000
    const sites = createSiteRefusals(() => now)
    sites.note('shop.example', 443, SOCKS5_REPLY.ConnectionRefused)
    now += SITE_REFUSAL_MEMORY_MS - 1
    expect(sites.reasonFor('shop.example', 443)).toBe('site-refused')
    now += 1
    expect(sites.reasonFor('shop.example', 443)).toBeUndefined()
  })

  it('remembers a bounded number of hosts, the newest', () => {
    const sites = createSiteRefusals()
    for (let index = 0; index <= SITES_REMEMBERED; index++) sites.note(`site${String(index)}.example`, 443, SOCKS5_REPLY.ConnectionRefused)
    expect(sites.reasonFor('site0.example', 443), 'the oldest was let go').toBeUndefined()
    expect(sites.reasonFor(`site${String(SITES_REMEMBERED)}.example`, 443)).toBe('site-refused')
    expect(sites.reasonFor('site1.example', 443)).toBe('site-refused')
  })
})
