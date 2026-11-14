import { describe, expect, it } from 'vitest'
import { parseLocalDomain, parseResolvConf, parseScutilDns } from '../read-wpad-dns.js'
import { RESOLV_CONF_STUB, SCUTIL_DNS_BARE, SCUTIL_DNS_JOINED, SCUTIL_DNS_VPN } from './wpad-output.test-helpers.js'

describe('the search domains of LOCALDOMAIN', () => {
  it('are the words it holds, in order, with the root and every entry past the sixth left out', () => {
    expect(parseLocalDomain('corp.example.com')).toEqual(['corp.example.com'])
    expect(parseLocalDomain(' a.test\tb.test  . c.test ')).toEqual(['a.test', 'b.test', 'c.test'])
    expect(parseLocalDomain('a.test b.test c.test d.test e.test f.test g.test')).toEqual(['a.test', 'b.test', 'c.test', 'd.test', 'e.test', 'f.test'])
  })

  it('are none where it is not set or names nothing', () => {
    expect(parseLocalDomain(undefined)).toEqual([])
    expect(parseLocalDomain('')).toEqual([])
    expect(parseLocalDomain(' . ')).toEqual([])
  })
})

describe('the search domains of resolv.conf', () => {
  it('are the one the stub of systemd-resolved lists', () => {
    expect(parseResolvConf(RESOLV_CONF_STUB)).toEqual(['corp.example.com'])
  })

  it('are every entry of a search line, in order', () => {
    expect(parseResolvConf('nameserver 10.0.0.1\nsearch corp.example.com lab.example.com\t example.net\n')).toEqual(['corp.example.com', 'lab.example.com', 'example.net'])
  })

  it('are the domain line when there is no search line', () => {
    expect(parseResolvConf('domain corp.example.com\nnameserver 10.0.0.1\n')).toEqual(['corp.example.com'])
  })

  it('are those of the last search or domain line, as the resolver takes them', () => {
    expect(parseResolvConf('search a.test\nsearch b.test\n')).toEqual(['b.test'])
    expect(parseResolvConf('search a.test\ndomain b.test\n')).toEqual(['b.test'])
    expect(parseResolvConf('domain b.test\nsearch a.test\n')).toEqual(['a.test'])
  })

  it('are none where the file names none, or is empty', () => {
    expect(parseResolvConf('')).toEqual([])
    expect(parseResolvConf('nameserver 10.0.0.1\noptions edns0\n')).toEqual([])
    expect(parseResolvConf('search\n')).toEqual([])
  })

  it('leave out comments, the root, and every entry past the sixth', () => {
    expect(parseResolvConf('# search commented.test\n; search other.test\nsearch . a.test\n')).toEqual(['a.test'])
    expect(parseResolvConf('search a.test b.test c.test d.test e.test f.test g.test h.test\n')).toEqual(['a.test', 'b.test', 'c.test', 'd.test', 'e.test', 'f.test'])
  })

  it('are read from lines that end in CRLF, and a keyword with no space after it is no keyword', () => {
    expect(parseResolvConf('search corp.example.com\r\nnameserver 10.0.0.1\r\n')).toEqual(['corp.example.com'])
    expect(parseResolvConf('searchx corp.example.com\n')).toEqual([])
  })
})

describe('the search domains of `scutil --dns`', () => {
  it('are those of the default resolver on a Mac in a network with a domain', () => {
    expect(parseScutilDns(SCUTIL_DNS_JOINED)).toEqual(['corp.example.com'])
  })

  it('are every search domain of the default resolver, in the order of their index, and never the domain of a resolver that answers that domain alone', () => {
    expect(parseScutilDns(SCUTIL_DNS_VPN)).toEqual(['lan', 'home.example.net'])
  })

  it('are none where the default resolver has no search domain', () => {
    expect(parseScutilDns(SCUTIL_DNS_BARE)).toEqual([])
  })

  it('are those of the scoped section when the other one has no default resolver with a search domain', () => {
    const scopedOnly = SCUTIL_DNS_JOINED.replace('resolver #1\n  search domain[0] : corp.example.com\n  nameserver[0] : 10.1.1.1\n  nameserver[1] : 10.1.1.2\n  if_index : 14 (en0)\n  flags    : Request A records\n  reach    : 0x00020002 (Reachable,Directly Reachable Address)\n\n', '')
    expect(scopedOnly).not.toBe(SCUTIL_DNS_JOINED)
    expect(parseScutilDns(scopedOnly)).toEqual(['corp.example.com'])
  })

  it('leave out the multicast domains', () => {
    expect(parseScutilDns('DNS configuration\n\nresolver #1\n  search domain[0] : local\n  search domain[1] : 254.169.in-addr.arpa\n  search domain[2] : corp.example.com\n  nameserver[0] : 10.1.1.1\n')).toEqual(['corp.example.com'])
  })

  it('are none for text that is not the program\'s output, or is empty', () => {
    expect(parseScutilDns('')).toEqual([])
    expect(parseScutilDns('No DNS configuration available\n')).toEqual([])
    expect(parseScutilDns('  search domain[0] : corp.example.com\n')).toEqual([])
  })

  it('are read from CRLF lines, and an index that is no number is no domain', () => {
    expect(parseScutilDns(SCUTIL_DNS_JOINED.replace(/\n/g, '\r\n'))).toEqual(['corp.example.com'])
    expect(parseScutilDns('DNS configuration\n\nresolver #1\n  search domain[x] : corp.example.com\n')).toEqual([])
  })
})
