import { describe, expect, it, vi } from 'vitest'
import { checkEgressAnswers, directEgress, egressReaches, egressTarget, MAX_EGRESS_ANSWERS } from '../egress-reach.js'
import type { EgressRefused, EgressTarget } from '../egress-reach.js'

function accepted (host: string, port = 443, options = {}): EgressTarget {
  const request = egressTarget(host, port, options)
  if (!request.ok) throw new Error(`${host} was refused: ${request.reason}`)
  return request
}

function refusal (host: string, port: number | undefined = 443, options = {}): EgressRefused {
  const request = egressTarget(host, port, options)
  if (request.ok) throw new Error(`${host} was accepted as ${request.host}`)
  return request
}

describe('egressTarget: what an integration may name', () => {
  it('takes a public address or a plain name on any port', () => {
    for (const port of [1, 22, 25, 53, 80, 443, 8333, 9735, 65_535]) {
      expect(accepted('93.184.216.34', port).host).toBe('93.184.216.34')
      expect(accepted('node.example', port).host).toBe('node.example')
    }
    expect(accepted('[2606:4700:4700::1111]')).toEqual({ ok: true, host: '2606:4700:4700::1111', isLiteral: true })
    expect(accepted('Node.Example.')).toEqual({ ok: true, host: 'node.example', isLiteral: false })
  })

  it.each([
    ['loopback', '127.0.0.1'], ['loopback v6', '::1'], ['mapped loopback', '::ffff:127.0.0.1'],
    ['unspecified', '0.0.0.0'], ['unspecified v6', '::'],
    ['10/8', '10.0.0.1'], ['172.16/12', '172.16.5.5'], ['192.168/16', '192.168.1.1'], ['mapped 192.168/16', '[::ffff:192.168.1.1]'],
    ['carrier-grade NAT', '100.64.0.1'], ['link-local', '169.254.169.254'], ['link-local v6', 'fe80::1'], ['unique local', 'fc00::1'],
    ['multicast', '224.0.0.1'], ['multicast v6', 'ff02::1'], ['broadcast', '255.255.255.255'], ['documentation', '192.0.2.1']
  ])('refuses %s by address', (_name, host) => {
    expect(refusal(host)).toMatchObject({ code: 'denied', reason: 'non-public-address' })
  })

  it('refuses an address spelled in a way a resolver might read as another', () => {
    for (const host of ['0177.0.0.1', '2130706433', '0x7f.0.0.1', '127.1', 'fe80::1%eth0', 'node.example.0x7f', 'node.123']) {
      expect(refusal(host)).toMatchObject({ code: 'denied' })
    }
  })

  it('refuses the localhost names, which resolve to this machine without a lookup', () => {
    for (const host of ['localhost', 'LOCALHOST.', 'app.localhost', 'a.b.localhost']) {
      expect(refusal(host)).toMatchObject({ code: 'denied', reason: 'local-name' })
    }
  })

  it('refuses a host that is not plain DNS characters', () => {
    for (const host of ['', ' ', 'a b.example', 'a..example', '.example', 'a:b', 'exämple.com', 'a/b.example', 'a@b.example', 'x'.repeat(254), 'node.example/', '1.2.3.4:80']) {
      expect(refusal(host)).toMatchObject({ code: 'denied' })
    }
    expect(refusal(42 as unknown as string)).toMatchObject({ reason: 'bad-host' })
  })

  it('refuses a port that is not 1 to 65535, and a lookup names none', () => {
    for (const port of [0, -1, 65_536, 1.5, Number.NaN, '443' as unknown as number]) expect(refusal('node.example', port)).toMatchObject({ reason: 'bad-port' })
    expect(accepted('node.example', undefined as unknown as number).host).toBe('node.example')
    expect(egressTarget('node.example', undefined)).toMatchObject({ ok: true })
  })

  describe('with the test seam', () => {
    const seam = { allowLoopback: true }

    it('adds this machine and nothing else', () => {
      expect(accepted('127.0.0.1', 8080, seam)).toMatchObject({ host: '127.0.0.1', isLiteral: true })
      expect(accepted('[::1]', 8080, seam).host).toBe('::1')
      expect(accepted('localhost', 8080, seam)).toMatchObject({ host: 'localhost', isLiteral: false })
      expect(accepted('app.localhost', 8080, seam).host).toBe('app.localhost')
    })

    it('still refuses the local network, link-local, unspecified and multicast', () => {
      for (const host of ['10.0.0.1', '192.168.1.1', '172.16.0.1', '169.254.169.254', '[::ffff:192.168.1.1]', '0.0.0.0', '::', 'fe80::1', 'fc00::1', '224.0.0.1', '100.64.0.1']) {
        expect(refusal(host, 80, seam)).toMatchObject({ reason: 'non-public-address' })
      }
    })
  })
})

describe('egressReaches', () => {
  it('is true for public unicast only, in any spelling it can read, and false for what does not parse', () => {
    expect(egressReaches('93.184.216.34')).toBe(true)
    expect(egressReaches('::ffff:93.184.216.34')).toBe(true)
    expect(egressReaches('2606:4700:4700::1111')).toBe(true)
    for (const address of ['127.0.0.1', '::ffff:10.0.0.1', '', 'node.example', '1.2.3.4.5', '300.1.1.1']) expect(egressReaches(address)).toBe(false)
    expect(egressReaches(undefined as unknown as string)).toBe(false)
  })

  it('adds loopback with the seam, and not the unspecified address', () => {
    expect(egressReaches('127.0.0.1', { allowLoopback: true })).toBe(true)
    expect(egressReaches('::1', { allowLoopback: true })).toBe(true)
    expect(egressReaches('0.0.0.0', { allowLoopback: true })).toBe(false)
    expect(egressReaches('192.168.1.1', { allowLoopback: true })).toBe(false)
  })
})

describe('checkEgressAnswers: a name is checked as a whole', () => {
  it('canonicalises, deduplicates and keeps the order of public answers', () => {
    expect(checkEgressAnswers(['93.184.216.34', '2606:4700:4700:0:0:0:0:1111', '93.184.216.34'])).toEqual({ allowed: true, addresses: ['93.184.216.34', '2606:4700:4700::1111'] })
  })

  it('refuses the whole name when any one answer is not reachable', () => {
    for (const bad of ['10.0.0.1', '127.0.0.1', '169.254.169.254', '192.168.1.1', '::1', 'fe80::1', '224.0.0.1', '::ffff:10.0.0.1']) {
      expect(checkEgressAnswers(['93.184.216.34', bad])).toEqual({ allowed: false, code: 'unreachable', reason: 'non-public-address' })
      expect(checkEgressAnswers([bad, '93.184.216.34'])).toEqual({ allowed: false, code: 'unreachable', reason: 'non-public-address' })
    }
  })

  it('says unreachable for no answer, for an answer that is no address and for more answers than it holds, as for a name that does not exist', () => {
    expect(checkEgressAnswers([])).toEqual({ allowed: false, code: 'unreachable', reason: 'empty-resolution' })
    expect(checkEgressAnswers(['93.184.216.34', 'node.example'])).toEqual({ allowed: false, code: 'unreachable', reason: 'bad-answer' })
    const many = Array.from({ length: MAX_EGRESS_ANSWERS + 1 }, (_, i) => `93.184.${String(i >> 8)}.${String(i & 255)}`)
    expect(checkEgressAnswers(many)).toEqual({ allowed: false, code: 'unreachable', reason: 'too-many-answers' })
  })

  it('accepts a loopback answer only with the seam', () => {
    expect(checkEgressAnswers(['127.0.0.1'])).toMatchObject({ allowed: false })
    expect(checkEgressAnswers(['127.0.0.1'], { allowLoopback: true })).toEqual({ allowed: true, addresses: ['127.0.0.1'] })
    expect(checkEgressAnswers(['127.0.0.1', '192.168.1.1'], { allowLoopback: true })).toMatchObject({ allowed: false })
  })
})

describe('directEgress: resolve once, check every answer, dial what was checked', () => {
  const name = accepted('node.example')
  const never = vi.fn(async (): Promise<readonly string[]> => { throw new Error('probed') })

  it('hands back only the first resolution, so a name that answers public and then private is dialled at the public list', async () => {
    const resolve = vi.fn<(host: string) => Promise<readonly string[]>>()
      .mockResolvedValueOnce(['93.184.216.34'])
      .mockResolvedValue(['192.168.1.1'])

    const reached = await directEgress(name, 443, { resolve, proxyConfigured: async () => false })

    expect(reached).toEqual({ allowed: true, addresses: ['93.184.216.34'] })
    expect(resolve).toHaveBeenCalledTimes(1)
    expect(resolve).toHaveBeenCalledWith('node.example')
  })

  it('refuses a name whose answers mix public and private ones, and a name that answers private first', async () => {
    for (const answers of [['93.184.216.34', '10.0.0.5'], ['10.0.0.5', '93.184.216.34'], ['169.254.169.254']]) {
      expect(await directEgress(name, 443, { resolve: async () => answers, proxyConfigured: async () => false })).toMatchObject({ allowed: false, code: 'unreachable' })
    }
  })

  it('needs no resolver for an address literal', async () => {
    const reached = await directEgress(accepted('93.184.216.34'), 8333, { resolve: never, proxyConfigured: async () => false })
    expect(reached).toEqual({ allowed: true, addresses: ['93.184.216.34'] })
    expect(never).not.toHaveBeenCalled()
  })

  it('asks the system-proxy probe first and resolves nothing when a proxy applies (T20)', async () => {
    const probe = vi.fn(async () => true)
    const reached = await directEgress(name, 443, { resolve: never, proxyConfigured: probe })

    expect(reached).toEqual({ allowed: false, code: 'denied', reason: 'proxy-configured' })
    expect(probe).toHaveBeenCalledWith('https://node.example:443/')
    expect(never).not.toHaveBeenCalled()
  })

  it('skips the probe for a routed caller reaching only this machine', async () => {
    const probe = vi.fn(async () => true)
    const reached = await directEgress(accepted('127.0.0.1', 80, { allowLoopback: true }), 80, { resolve: never, proxyConfigured: null }, { allowLoopback: true })
    expect(reached).toEqual({ allowed: true, addresses: ['127.0.0.1'] })
    expect(probe).not.toHaveBeenCalled()
  })

  it('lets a resolver failure reach the caller to be mapped, not as a denial', async () => {
    await expect(directEgress(name, 443, { resolve: async () => { throw Object.assign(new Error('nxdomain'), { code: 'ENOTFOUND' }) }, proxyConfigured: async () => false })).rejects.toMatchObject({ code: 'ENOTFOUND' })
  })

  it('says unreachable when the name resolves to nothing', async () => {
    expect(await directEgress(name, 443, { resolve: async () => [], proxyConfigured: async () => false })).toEqual({ allowed: false, code: 'unreachable', reason: 'empty-resolution' })
  })
})
