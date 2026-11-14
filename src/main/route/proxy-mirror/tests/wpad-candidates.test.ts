import { describe, expect, it } from 'vitest'
import { MOST_CANDIDATES, devolved, wpadCandidates } from '../wpad-candidates.js'

describe('the suffixes of a DNS domain', () => {
  it('are the domain and each parent that keeps two labels', () => {
    expect(devolved('dept.corp.example.com')).toEqual(['dept.corp.example.com', 'corp.example.com', 'example.com'])
    expect(devolved('corp.example.com')).toEqual(['corp.example.com', 'example.com'])
    expect(devolved('example.com')).toEqual(['example.com'])
  })

  it('are the domain alone where it is one label', () => {
    expect(devolved('corp')).toEqual(['corp'])
  })

  it('are written in lower case without the dots at its ends', () => {
    expect(devolved('Corp.Example.COM.')).toEqual(['corp.example.com', 'example.com'])
  })

  it.each(['', '.', '..', '.corp.test', 'a..b', 'a b.test', 'corp.test/x', 'corp.test:8080', 'a@b.test', '-a.test', 'a-.test', 'kü.test', `${'a'.repeat(64)}.test`, `${'a.'.repeat(130)}test`])('are none for %j, which is no domain', (domain) => {
    expect(devolved(domain)).toEqual([])
  })
})

describe('where a proxy script is looked for', () => {
  it('is the address DHCP gave first, then wpad.dat under wpad in the computer\'s own domain', () => {
    expect(wpadCandidates({ dhcp: ['http://proxy.corp.test/pac'], domains: ['corp.example.com'], devolve: false })).toEqual([
      'http://proxy.corp.test/pac', 'http://wpad.corp.example.com/wpad.dat'
    ])
  })

  it('is wpad under each parent of the domain where the system devolves one', () => {
    expect(wpadCandidates({ dhcp: [], domains: ['dept.corp.example.com'], devolve: true })).toEqual([
      'http://wpad.dept.corp.example.com/wpad.dat', 'http://wpad.corp.example.com/wpad.dat', 'http://wpad.example.com/wpad.dat'
    ])
    expect(wpadCandidates({ dhcp: [], domains: ['dept.corp.example.com'], devolve: false })).toEqual(['http://wpad.dept.corp.example.com/wpad.dat'])
  })

  it('is each domain in turn, with an address named twice looked for once', () => {
    expect(wpadCandidates({ dhcp: ['http://wpad.a.test/wpad.dat'], domains: ['a.test', 'b.test', 'a.test'], devolve: false })).toEqual([
      'http://wpad.a.test/wpad.dat', 'http://wpad.b.test/wpad.dat'
    ])
    expect(wpadCandidates({ dhcp: ['http://x.test/p', 'http://x.test/p'], domains: [], devolve: false })).toEqual(['http://x.test/p'])
  })

  it('leaves out an address DHCP gave that Chromium would reach another way or that carries a credential', () => {
    expect(wpadCandidates({
      dhcp: ['https://proxy.test/pac', 'ftp://proxy.test/pac', 'file:///etc/pac', 'data:text/plain,x', 'http://user:secret@proxy.test/pac', 'http://', 'not a url', '', 'http://ok.test/pac'],
      domains: [],
      devolve: false
    })).toEqual(['http://ok.test/pac'])
  })

  it('is cut at the most that one search tries, the address DHCP gave first', () => {
    const domains = Array.from({ length: 12 }, (_unused, index) => `d${String(index)}.test`)
    const found = wpadCandidates({ dhcp: ['http://proxy.test/pac'], domains, devolve: false })
    expect(found).toHaveLength(MOST_CANDIDATES)
    expect(found[0]).toBe('http://proxy.test/pac')
    expect(found[1]).toBe('http://wpad.d0.test/wpad.dat')
  })

  it('is nothing where DHCP gave nothing and the computer names no domain', () => {
    expect(wpadCandidates({ dhcp: [], domains: [], devolve: true })).toEqual([])
    expect(wpadCandidates({ dhcp: [], domains: ['', 'no domain'], devolve: true })).toEqual([])
  })

  it('writes an address as a URL parser does, with its host in lower case', () => {
    expect(wpadCandidates({ dhcp: ['HTTP://Proxy.Corp.TEST/Pac'], domains: [], devolve: false })).toEqual(['http://proxy.corp.test/Pac'])
  })
})
