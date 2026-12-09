import { describe, expect, it } from 'vitest'
import { parseNodeAddress } from '../address.js'
import { reachRefusal } from '../reach.js'

const ok = (text: string): ReturnType<typeof parseNodeAddress> & { ok: true } => {
  const parsed = parseNodeAddress(text)
  if (!parsed.ok) throw new Error(`expected ${text} to be accepted: ${parsed.words}`)
  return parsed
}

describe('an address on this computer or a home network is asked directly', () => {
  it.each([
    ['http://127.0.0.1:1633', 'http://127.0.0.1:1633'],
    ['http://localhost:1633/', 'http://localhost:1633'],
    ['http://[::1]:1633', 'http://[::1]:1633'],
    ['http://192.168.1.20:1633', 'http://192.168.1.20:1633'],
    ['http://10.0.0.5:1633/', 'http://10.0.0.5:1633'],
    ['http://172.16.4.2:1633', 'http://172.16.4.2:1633'],
    ['https://192.168.1.20:1633', 'https://192.168.1.20:1633'],
    ['http://[fd00::5]:1633', 'http://[fd00::5]:1633']
  ])('%s is local and is kept as %s', (text, url) => {
    const parsed = ok(text)
    expect(parsed.road).toBe('local')
    expect(parsed.url).toBe(url)
  })

  it('keeps the origin alone: a trailing slash is not a path', () => {
    expect(ok('http://192.168.1.20:8080/').url).toBe('http://192.168.1.20:8080')
    expect(ok('https://bee.example.com//').url).toBe('https://bee.example.com')
  })
})

describe('any other address goes by the person\'s route, over https', () => {
  it('takes a public name over https', () => {
    const parsed = ok('https://bee.example.com')
    expect(parsed.road).toBe('route')
    expect(parsed.url).toBe('https://bee.example.com')
  })

  it('takes a public name with a port', () => {
    expect(ok('https://bee.example.com:1635').url).toBe('https://bee.example.com:1635')
  })

  it('takes a public address literal over https', () => {
    expect(ok('https://93.184.216.34').road).toBe('route')
  })

  it.each(['http://bee.example.com', 'http://93.184.216.34:1633'])('refuses %s: a token would cross the internet in the clear', (text) => {
    const parsed = parseNodeAddress(text)
    expect(parsed.ok).toBe(false)
    if (!parsed.ok) expect(parsed.refusal).toBe('plain')
  })
})

describe('what is refused as written', () => {
  it.each([
    ['', 'not-an-address'],
    ['   ', 'not-an-address'],
    ['bee.example.com', 'not-an-address'],
    ['ftp://192.168.1.20', 'scheme'],
    ['ws://192.168.1.20:1633', 'scheme'],
    ['http://user:secret@192.168.1.20:1633', 'credentials'],
    ['http://user@192.168.1.20:1633', 'credentials'],
    ['http://192.168.1.20:1633?token=abc', 'query'],
    ['http://192.168.1.20:1633/#top', 'query'],
    ['http://192.168.1.20:1633/has space', 'not-an-address'],
    ['http://192.168.1.20:1633/bee', 'path'],
    ['https://bee.example.com/v1/7f3a9c2b1d4e', 'path'],
    ['http://127.0.0.1:1633/../x', 'path']
  ])('%j is refused as %s', (text, refusal) => {
    const parsed = parseNodeAddress(text)
    expect(parsed.ok).toBe(false)
    if (!parsed.ok) expect(parsed.refusal).toBe(refusal)
  })

  it('refuses an address too long to be one', () => {
    expect(parseNodeAddress(`https://bee.example.com/${'a'.repeat(600)}`).ok).toBe(false)
  })

  it.each([
    'http://169.254.1.1:1633',
    'http://0.0.0.0:1633',
    'http://224.0.0.1:1633',
    'http://[fe80::1]:1633',
    'http://100.64.0.1:1633',
    'http://[::ffff:7f00:1]:1633',
    'http://[::ffff:c0a8:0114]:1633'
  ])('refuses the literal %s, which is neither this computer, a home network nor the internet', (text) => {
    const parsed = parseNodeAddress(text)
    expect(parsed.ok).toBe(false)
    if (!parsed.ok) expect(parsed.refusal).toBe('not-reachable')
  })

  it.each([
    'https://bee.local',
    'https://bee.lan:1633',
    'https://nas.home.arpa',
    'https://nas',
    'https://bee.localhost',
    'https://localhost.',
    'https://something.orivon'
  ])('refuses the name %s: it means something only on a network, so the person types the address as numbers', (text) => {
    const parsed = parseNodeAddress(text)
    expect(parsed.ok).toBe(false)
    if (!parsed.ok) expect(parsed.refusal).toBe('inside-name')
  })

  it('refuses a name under a found domain, which only its carrier looks up, and takes any other', () => {
    const found = (host: string): boolean => host.endsWith('.tunnelled')
    const parsed = parseNodeAddress('https://thing.tunnelled', found)
    expect(parsed).toMatchObject({ ok: false, refusal: 'inside-name' })
    expect(parseNodeAddress('https://thing.tunnelled.example', found).ok).toBe(true)
  })

  it('reads a short spelling of the loopback address as the address it is', () => {
    expect(ok('http://127.1:1633').url).toBe('http://127.0.0.1:1633')
    expect(ok('http://2130706433:1633').road).toBe('local')
  })

  it('names no part of the address in a refusal, because it may hold a key', () => {
    for (const text of ['https://user:hunter2@bee.example.com/key-abc123', 'http://bee.example.com/key-abc123', 'https://bee.local/key-abc123?k=abc123']) {
      const parsed = parseNodeAddress(text)
      expect(parsed.ok).toBe(false)
      if (!parsed.ok) expect(parsed.words).not.toMatch(/hunter2|abc123|bee\.example|bee\.local/)
    }
  })
})

describe('how a kept address is shown', () => {
  it('hides a key-like label of the host and shows an address of numbers as it is', () => {
    expect(ok('https://k7f3a9c2b1d4e8h5j2.bee.example.com').display).toBe('https://••••.bee.example.com')
    expect(ok('http://192.168.1.20:1633').display).toBe('http://192.168.1.20:1633')
    expect(ok('https://bee.example.com:1635').display).toBe('https://bee.example.com:1635')
  })
})

describe('a name that resolves inside is refused when it is looked up', () => {
  const fence = (answers: Record<string, string[]>, farEnd = false): Parameters<typeof reachRefusal>[1] => ({
    resolveHost: async (name) => answers[name] ?? [],
    farEnd
  })

  it('lets a name that resolves to public addresses through', async () => {
    const address = ok('https://bee.example.com')
    expect(await reachRefusal(address, fence({ 'bee.example.com': ['93.184.216.34'] }))).toBeUndefined()
  })

  it.each([
    ['127.0.0.1'],
    ['192.168.1.20'],
    ['10.1.2.3'],
    ['169.254.169.254'],
    ['::1'],
    ['fd00::5']
  ])('refuses a name that resolves to %s', async (inside) => {
    const address = ok('https://bee.example.com')
    expect(await reachRefusal(address, fence({ 'bee.example.com': ['93.184.216.34', inside] }))).toBe('inside')
  })

  it('refuses a name that resolves to nothing', async () => {
    expect(await reachRefusal(ok('https://bee.example.com'), fence({}))).toBe('inside')
  })

  it('refuses a name whose lookup fails', async () => {
    const failing = { resolveHost: async (): Promise<string[]> => { throw new Error('no resolver') } }
    expect(await reachRefusal(ok('https://bee.example.com'), failing)).toBe('unresolved')
  })

  it('looks up no name through a tunnel, whose far end resolves it, and still judges the spelling', async () => {
    let asked = 0
    const through = { resolveHost: async (): Promise<string[]> => { asked += 1; return ['127.0.0.1'] }, farEnd: true }
    expect(await reachRefusal(ok('https://bee.example.com'), through)).toBeUndefined()
    expect(asked).toBe(0)
  })

  it('asks nothing of an address on this computer or a home network', async () => {
    let asked = 0
    const counting = { resolveHost: async (): Promise<string[]> => { asked += 1; return [] } }
    expect(await reachRefusal(ok('http://192.168.1.20:1633'), counting)).toBeUndefined()
    expect(asked).toBe(0)
  })

  it('allows the port the person typed, and only that one', async () => {
    const address = ok('https://bee.example.com:1635')
    expect(await reachRefusal(address, fence({ 'bee.example.com': ['93.184.216.34'] }))).toBeUndefined()
  })
})
