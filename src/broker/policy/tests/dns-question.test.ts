import { describe, expect, it } from 'vitest'
import { checkQuestion, questionName, typeNumber } from '../dns-question.js'

const none = (): boolean => false
const ask = (patterns: string[], name: string, type = 1): unknown => checkQuestion(patterns, name, type, none)
const DENIED = { allowed: false }
const HOST = ['db.example.com:443']

describe('typeNumber', () => {
  it('takes the names of the contract and any other record set number', () => {
    expect([typeNumber('A'), typeNumber('MX'), typeNumber('CAA'), typeNumber('HTTPS'), typeNumber(99), typeNumber(65535)]).toEqual([1, 15, 257, 65, 99, 65535])
  })

  it.each([0, 41, 249, 250, 251, 252, 253, 254, 255, 65536, -1, 1.5, Number.NaN, 'ANY', 'AXFR', 'a', 'toString', null, undefined, {}])('refuses %s', (type) => {
    expect(typeNumber(type)).toBeUndefined()
  })
})

describe('questionName', () => {
  it('lower-cases and drops the final dot', () => {
    expect(questionName('_SIP._Tcp.Example.COM.')).toBe('_sip._tcp.example.com')
  })

  it.each(['', '.', 'a..b', 'a b.com', 'a\\.b.com', 'café.com', 'a\u0000.com', '10.0.0.1', '1.1', '::1', 'fe80::1', `${'a'.repeat(64)}.com`, `${'abcdefgh.'.repeat(32)}com`, 7, undefined])('refuses %j', (name) => {
    expect(questionName(name)).toBeUndefined()
  })
})

describe('checkQuestion', () => {
  it('covers a granted host and the service names in front of it, and nothing else', () => {
    expect(ask(HOST, 'db.example.com')).toEqual({ allowed: true, name: 'db.example.com', exists: true })
    expect(ask(HOST, '_mongodb._tcp.db.example.com')).toMatchObject({ allowed: true })
    for (const name of ['example.com', 'x.db.example.com', '_tcp.example.com', 'a._tcp.db.example.com', 'db.example.com.evil.net']) expect(ask(HOST, name)).toEqual(DENIED)
    expect(ask([], 'db.example.com')).toEqual(DENIED)
  })

  it('asks a reverse name only under a "*" pattern, for PTR', () => {
    const reverse = '34.216.184.93.in-addr.arpa'
    expect(ask([`${reverse}:443`], reverse, 12)).toEqual(DENIED)
    expect(ask(['*:443'], reverse, 12)).toMatchObject({ allowed: true, exists: true })
    expect(ask(['_dns-sd.example.com:1'], '_dns-sd.example.com', 12)).toMatchObject({ allowed: true })
  })

  it.each([
    '1.0.0.127.in-addr.arpa', '1.1.168.192.in-addr.arpa', '5.0.0.10.in-addr.arpa', '1.1.254.169.in-addr.arpa', '168.192.in-addr.arpa', 'in-addr.arpa', 'x.216.184.93.in-addr.arpa',
    `1.${'0.'.repeat(31)}ip6.arpa`, `1.${'0.'.repeat(28)}0.8.e.f.ip6.arpa`, 'd.f.ip6.arpa',
    'printer.local', 'nas.home.arpa', 'home.arpa', 'a.localhost', 'svc.internal', 'router.lan', 'a.home', 'intra.corp', 'a.test', 'a.invalid', 'a.example', 'intranet', 'localhost', 'abc.onion', 'onion'
  ])('never asks %s', (name) => {
    expect(ask(['*:*'], name, name.endsWith('.arpa') ? 12 : 1)).toEqual({ allowed: true, name, exists: false })
  })

  it('asks a public reverse name of an IPv6 address', () => {
    const name = `${'2001:4860:4860:0000:0000:0000:0000:8888'.replaceAll(':', '').split('').reverse().join('.')}.ip6.arpa`
    expect(ask(['*:*'], name, 12)).toMatchObject({ exists: true })
  })

  it('never asks a name Orivon serves itself, and a public suffix like it is asked', () => {
    expect(checkQuestion(['*:*'], 'vitalik.eth', 16, (name) => name.endsWith('.eth'))).toMatchObject({ exists: false })
    expect(ask(['*:*'], 'www.example.com', 16)).toMatchObject({ exists: true })
  })
})
