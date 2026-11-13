// Which addresses a bridge may dial for a host the computer's setting sends direct: every public one, and the rest only for a host the
// computer itself treats as local, which Chromium would reach as well.

import { describe, expect, it } from 'vitest'
import type { FrontTarget } from '../../front.js'
import { bypassesProxies, createDirectAddresses } from '../direct-addresses.js'

const PUBLIC = '93.184.216.34'
const OTHER_PUBLIC = '93.184.216.35'
const PRIVATE = '10.0.0.5'
const LOOPBACK = '127.0.0.1'

function targetOf (host: string, scheme: 'http' | 'https' = 'https'): FrontTarget {
  const bare = host.includes(':') ? `[${host}]` : host
  return { host, port: scheme === 'https' ? 443 : 80, url: `${scheme}://${bare}/`, signal: new AbortController().signal }
}

/** The rule over a system that answers `answers[url]`, or throws for a URL it has none for; every question is kept. */
function rig (answers: Readonly<Record<string, string>>) {
  const asked: string[] = []
  const dial = createDirectAddresses({
    systemAnswer: async (url) => {
      asked.push(url)
      const answer = answers[url]
      if (answer === undefined) throw new Error('no answer')
      return answer
    }
  })
  return { dial, asked }
}

describe('the addresses a bridge dials for a host the computer sends direct', () => {
  it('keeps every public address in the resolver\'s order and asks the computer nothing more', async () => {
    const { dial, asked } = rig({})
    expect(await dial(targetOf('shop.example'), [PUBLIC, OTHER_PUBLIC])).toEqual([PUBLIC, OTHER_PUBLIC])
    expect(asked).toEqual([])
  })

  it('drops a private or loopback address of a name the computer does not treat as local', async () => {
    const { dial } = rig({ 'https://example.com/': 'DIRECT' })
    expect(await dial(targetOf('shop.example'), [PRIVATE, PUBLIC, LOOPBACK])).toEqual([PUBLIC])
    expect(await dial(targetOf('shop.example'), [PRIVATE, LOOPBACK])).toEqual([])
  })

  it('treats an address literal as local, bracketed or not, and asks nothing', async () => {
    const { dial, asked } = rig({})
    expect(await dial(targetOf('127.0.0.1'), [LOOPBACK])).toEqual([LOOPBACK])
    expect(await dial(targetOf('10.1.2.3'), [PRIVATE])).toEqual([PRIVATE])
    expect(await dial(targetOf('::1'), ['::1'])).toEqual(['::1'])
    expect(await dial({ ...targetOf('[fd00::5]'), host: '[fd00::5]' }, ['fd00::5'])).toEqual(['fd00::5'])
    expect(asked).toEqual([])
  })

  it('treats a single label as local, with or without the root dot, and asks nothing', async () => {
    const { dial, asked } = rig({})
    expect(await dial(targetOf('intranet'), [PRIVATE])).toEqual([PRIVATE])
    expect(await dial(targetOf('intranet.'), [PRIVATE, PUBLIC])).toEqual([PRIVATE, PUBLIC])
    expect(await dial(targetOf('localhost'), [LOOPBACK])).toEqual([LOOPBACK])
    expect(asked).toEqual([])
  })

  it('treats a host the system sends direct while it sends an ordinary one to a proxy as local: an exception of the computer\'s own', async () => {
    const { dial, asked } = rig({ 'https://example.com/': 'PROXY proxy.corp:3128', 'http://example.com/': 'PROXY proxy.corp:3128' })
    expect(await dial(targetOf('wiki.corp.example'), [PRIVATE])).toEqual([PRIVATE])
    expect(asked).toEqual(['https://example.com/'])
  })

  it('asks about an ordinary host of the same scheme as the connection', async () => {
    const { dial, asked } = rig({ 'http://example.com/': 'PROXY proxy.corp:3128', 'https://example.com/': 'DIRECT' })
    expect(await dial(targetOf('wiki.corp.example', 'http'), [PRIVATE])).toEqual([PRIVATE])
    expect(await dial(targetOf('wiki.corp.example', 'https'), [PRIVATE])).toEqual([])
    expect(asked).toEqual(['http://example.com/', 'https://example.com/'])
  })

  it('does not count a direct answer as an exception when the computer sends every host direct', async () => {
    const { dial } = rig({ 'https://example.com/': 'DIRECT' })
    expect(await dial(targetOf('rebind.example'), [LOOPBACK, PUBLIC])).toEqual([PUBLIC])
  })

  it.each([
    ['a question that gets no answer', {}],
    ['an answer that is not Chromium\'s', { 'https://example.com/': 'what' }],
    ['an answer of proxies Orivon cannot speak', { 'https://example.com/': 'QUIC proxy.corp:443' }]
  ])('fails closed on %s', async (_label, answers) => {
    const { dial } = rig(answers)
    expect(await dial(targetOf('rebind.example'), [LOOPBACK, PUBLIC])).toEqual([PUBLIC])
  })

  it('judges every address of a name that mixes public and local ones the same way', async () => {
    const { dial } = rig({ 'https://example.com/': 'PROXY proxy.corp:3128' })
    expect(await dial(targetOf('wiki.corp.example'), [PRIVATE, PUBLIC])).toEqual([PRIVATE, PUBLIC])
  })

  it('treats localhost, its subdomains and the loopback and link-local literals as local whatever the system answers for an ordinary host, and asks nothing', async () => {
    const { dial, asked } = rig({ 'https://example.com/': 'DIRECT', 'http://example.com/': 'DIRECT' })
    expect(await dial(targetOf('app.localhost'), [LOOPBACK])).toEqual([LOOPBACK])
    expect(await dial(targetOf('a.b.localhost', 'http'), [LOOPBACK, '::1'])).toEqual([LOOPBACK, '::1'])
    expect(await dial(targetOf('localhost.'), [LOOPBACK])).toEqual([LOOPBACK])
    expect(await dial(targetOf('169.254.10.20'), ['169.254.10.20'])).toEqual(['169.254.10.20'])
    expect(asked).toEqual([])
  })

  it('refuses the loopback address of a name that is only a suffix of localhost, and of a multi-label local name under a setting that sends ordinary hosts direct', async () => {
    const { dial } = rig({ 'https://example.com/': 'DIRECT' })
    expect(await dial(targetOf('localhost.example'), [LOOPBACK])).toEqual([])
    expect(await dial(targetOf('nas.local'), [PRIVATE, PUBLIC])).toEqual([PUBLIC])
    expect(await dial(targetOf('fritz.box'), [PRIVATE])).toEqual([])
  })

  it('never dials an address it was not given', async () => {
    const { dial } = rig({ 'https://example.com/': 'PROXY proxy.corp:3128' })
    expect(await dial(targetOf('intranet'), [])).toEqual([])
  })
})

describe('the hosts Chromium sends to no proxy', () => {
  it('are localhost, its subdomains, and the loopback and link-local addresses, in any spelling the URL parser gives them', () => {
    for (const url of ['http://localhost/', 'https://LOCALHOST:8443/', 'http://app.localhost/', 'http://localhost./', 'http://127.0.0.1:8080/', 'http://127.1.2.3/', 'http://[::1]/', 'http://169.254.10.20/', 'http://[fe80::1]/']) {
      expect(bypassesProxies(url), url).toBe(true)
    }
  })

  it('are not any other host, address or text', () => {
    for (const url of ['http://example.com/', 'http://localhost.example.com/', 'http://10.0.0.1/', 'http://192.168.1.1/', 'http://128.0.0.1/', 'http://[2001:db8::1]/', 'http://intranet/', 'not a url']) {
      expect(bypassesProxies(url), url).toBe(false)
    }
  })
})
