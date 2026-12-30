import { afterEach, describe, expect, it } from 'vitest'
import { checkConnect } from '../../../broker/policy/connect.js'
import { setNameOutcomeAsker } from '../../verifier/name-outcome-asker.js'
import { NAME_ROUTER } from '../../../protocols/name-router.js'
import { chromiumResolvers } from '../chromium-resolver.js'
import type { ChromiumResolveHost } from '../chromium-resolver.js'

type Endpoint = Awaited<ReturnType<ChromiumResolveHost>>['endpoints'][number]

const answering = (endpoints: readonly Endpoint[]): ChromiumResolveHost => async () => ({ endpoints: [...endpoints] })
const failing = (message: string): ChromiumResolveHost => async () => { throw new Error(message) }

describe('chromiumResolvers: the broker\'s names resolved by Chromium', () => {
  it('hands the dial every address in the order Chromium answered, without sorting or reducing them', async () => {
    const { resolveHost } = chromiumResolvers(answering([
      { address: '2606:4700::6810:84e5', family: 'ipv6' },
      { address: '104.16.132.229', family: 'ipv4' },
      { address: '104.16.133.229', family: 'ipv4' }
    ]))
    expect(await resolveHost('example.com')).toEqual(['2606:4700::6810:84e5', '104.16.132.229', '104.16.133.229'])
  })

  it('asks Chromium for the very name it was given', async () => {
    const asked: string[] = []
    const { resolveHost, resolveLookup } = chromiumResolvers(async (host) => { asked.push(host); return { endpoints: [{ address: '9.9.9.9', family: 'ipv4' }] } })
    await resolveHost('one.example')
    await resolveLookup('two.example')
    expect(asked).toEqual(['one.example', 'two.example'])
  })

  it('maps Chromium\'s families to the contract\'s, keeping order', async () => {
    const { resolveLookup } = chromiumResolvers(answering([
      { address: '2001:db8::1', family: 'ipv6' },
      { address: '203.0.113.7', family: 'ipv4' }
    ]))
    expect(await resolveLookup('example.com')).toEqual([
      { address: '2001:db8::1', family: 'IPv6' },
      { address: '203.0.113.7', family: 'IPv4' }
    ])
  })

  it('reads the family of an "unspec" answer from the address itself, and drops what is not an address', async () => {
    const { resolveHost, resolveLookup } = chromiumResolvers(answering([
      { address: '203.0.113.7', family: 'unspec' },
      { address: '2001:db8::1', family: 'unspec' },
      { address: 'not-an-address', family: 'unspec' }
    ]))
    expect(await resolveHost('example.com')).toEqual(['203.0.113.7', '2001:db8::1'])
    expect(await resolveLookup('example.com')).toEqual([
      { address: '203.0.113.7', family: 'IPv4' },
      { address: '2001:db8::1', family: 'IPv6' }
    ])
  })

  it('answers "unreachable" when Chromium finds no address, for the dial and the lookup alike', async () => {
    const { resolveHost, resolveLookup } = chromiumResolvers(answering([]))
    await expect(resolveHost('gone.example')).rejects.toMatchObject({ code: 'unreachable', message: 'could not resolve gone.example', platformCode: 'net::ERR_NAME_NOT_RESOLVED' })
    await expect(resolveLookup('gone.example')).rejects.toMatchObject({ code: 'unreachable', message: 'could not resolve gone.example', platformCode: 'net::ERR_NAME_NOT_RESOLVED' })
  })

  it('answers "unreachable" when Chromium fails, and carries its error as the platform code', async () => {
    const { resolveHost, resolveLookup } = chromiumResolvers(failing('net::ERR_NAME_NOT_RESOLVED'))
    await expect(resolveHost('gone.example')).rejects.toMatchObject({ code: 'unreachable', message: 'could not resolve gone.example', platformCode: 'net::ERR_NAME_NOT_RESOLVED' })
    await expect(resolveLookup('gone.example')).rejects.toMatchObject({ code: 'unreachable', message: 'could not resolve gone.example', platformCode: 'net::ERR_NAME_NOT_RESOLVED' })
  })

  it.each(['net::ERR_INTERNET_DISCONNECTED', 'net::ERR_DNS_TIMED_OUT', 'net::ERR_NAME_RESOLUTION_FAILED'])('a lookup that did not finish (%s) is one to try again, not a name that does not exist', async (said) => {
    const { resolveHost, resolveLookup } = chromiumResolvers(failing(said))
    await expect(resolveHost('there.example')).rejects.toMatchObject({ code: 'unreachable', platformCode: 'EAI_AGAIN' })
    await expect(resolveLookup('there.example')).rejects.toMatchObject({ code: 'unreachable', platformCode: 'EAI_AGAIN' })
  })

  it('leaves the connect policy in charge of the answers: a public name Chromium resolves to loopback or a private address is still refused', async () => {
    for (const address of ['127.0.0.1', '10.0.0.5', '192.168.1.50', '169.254.169.254', '::1']) {
      const { resolveHost } = chromiumResolvers(answering([{ address, family: address.includes(':') ? 'ipv6' : 'ipv4' }]))
      for (const patterns of [['evil.example:443'], ['*:443']]) {
        const decision = await checkConnect(patterns, 'evil.example', 443, resolveHost)
        expect(decision.allowed, `${patterns.join()} -> ${address}`).toBe(false)
      }
    }
  })

  it('still lets a name Chromium resolves to a public address through the same policy', async () => {
    const { resolveHost } = chromiumResolvers(answering([{ address: '104.16.132.229', family: 'ipv4' }]))
    const decision = await checkConnect(['api.example.com:443'], 'api.example.com', 443, resolveHost)
    expect(decision).toMatchObject({ allowed: true, addresses: ['104.16.132.229'] })
  })
})

describe('chromiumResolvers: a name under a found domain', () => {
  const found = (host: string): boolean => host.toLowerCase().replace(/\.$/, '').endsWith('.tunnelled')

  it('is refused before Chromium is asked, so no resolver hears of it, in the words of a name that does not resolve', async () => {
    const asked: string[] = []
    const { resolveHost, resolveLookup } = chromiumResolvers(async (host) => { asked.push(host); return { endpoints: [{ address: '127.0.0.1', family: 'ipv4' }] } }, { found })
    for (const name of ['shop.tunnelled', 'SHOP.TUNNELLED.']) {
      await expect(resolveHost(name), name).rejects.toMatchObject({ code: 'unreachable', message: `could not resolve ${name}`, platformCode: 'net::ERR_NAME_NOT_RESOLVED' })
      await expect(resolveLookup(name), name).rejects.toMatchObject({ code: 'unreachable', message: `could not resolve ${name}` })
    }
    expect(asked).toEqual([])
  })

  it('leaves every other name to Chromium', async () => {
    const asked: string[] = []
    const { resolveHost } = chromiumResolvers(async (host) => { asked.push(host); return { endpoints: [{ address: '93.184.216.34', family: 'ipv4' }] } }, { found })
    expect(await resolveHost('shop.tunnelled.example')).toEqual(['93.184.216.34'])
    expect(asked).toEqual(['shop.tunnelled.example'])
  })
})

// A name under a domain the router puts on the integration path is dialled by a front, never by an app's own connection from here, and Chromium
// would look it up in DNS (or in the Secure DNS provider's) and tell it which site an app means. The refusal says what a name that does not
// resolve says, so an app learns nothing of the domains the person has installed resolvers for.
describe('chromiumResolvers: a name the verifier serves', () => {
  const LIVE = 'fixturens'
  const onPath = (): void => { NAME_ROUTER.setGroups([{ key: 'eth', rows: [{ kind: 'integration', id: 'ens', state: 'on' }] }, { key: LIVE, rows: [{ kind: 'integration', id: 'resolver', state: 'on' }] }]) }

  afterEach(() => { NAME_ROUTER.setGroups([]) })

  it('is refused before Chromium is asked, in every spelling', async () => {
    onPath()
    const asked: string[] = []
    const { resolveHost, resolveLookup } = chromiumResolvers(async (host) => { asked.push(host); return { endpoints: [{ address: '93.184.216.34', family: 'ipv4' }] } })
    for (const name of [`site.${LIVE}`, `SITE.${LIVE.toUpperCase()}.`, `site.${LIVE}..`, `a..${LIVE}`, `site.${LIVE}..x`, 'vitalik.eth', 'vitalik.eth.', 'a..eth', 'abc.ipfs.orivon']) {
      await expect(resolveHost(name), name).rejects.toMatchObject({ code: 'unreachable' })
      await expect(resolveLookup(name), name).rejects.toMatchObject({ code: 'unreachable' })
    }
    expect(asked).toEqual([])
  })

  it('is refused in the words of a name that does not resolve, so the refusal tells an app nothing about which domains are installed', async () => {
    onPath()
    const { resolveHost } = chromiumResolvers(async (host) => host === 'site.unclaimed' ? { endpoints: [] } : { endpoints: [{ address: '93.184.216.34', family: 'ipv4' }] })
    const held = await resolveHost(`site.${LIVE}`).catch((error: unknown) => error as Error)
    const unknown = await resolveHost('site.unclaimed').catch((error: unknown) => error as Error)
    expect(held).toMatchObject({ code: 'unreachable', message: `could not resolve site.${LIVE}` })
    expect(unknown).toMatchObject({ code: 'unreachable', message: 'could not resolve site.unclaimed' })
  })

  it('is refused with the platform code Chromium gives a name it cannot resolve, so an app cannot tell the two apart', async () => {
    onPath()
    const { resolveHost, resolveLookup } = chromiumResolvers(failing('net::ERR_NAME_NOT_RESOLVED'))
    const endOf = async (resolve: (host: string) => Promise<unknown>, host: string): Promise<{ code?: string, message?: string, platformCode?: string | undefined }> => {
      const refused = await resolve(host).then(() => undefined, (error: unknown) => error as { code: string, message: string, platformCode?: string })
      return refused === undefined ? {} : { code: refused.code, message: refused.message.replace(host, '<name>'), platformCode: refused.platformCode }
    }
    for (const resolve of [resolveHost, resolveLookup]) {
      const held = await endOf(resolve, `site.${LIVE}`)
      expect(held).toEqual({ code: 'unreachable', message: 'could not resolve <name>', platformCode: 'net::ERR_NAME_NOT_RESOLVED' })
      expect(held).toEqual(await endOf(resolve, 'site.gone'))
    }
  })

  it('leaves every other name to Chromium, and a domain is asked again once the router no longer holds it', async () => {
    const asked: string[] = []
    const { resolveHost } = chromiumResolvers(async (host) => { asked.push(host); return { endpoints: [{ address: '93.184.216.34', family: 'ipv4' }] } })
    onPath()
    for (const name of ['example.com', `${LIVE}.example.com`, LIVE, 'eth.example.com']) expect(await resolveHost(name), name).toEqual(['93.184.216.34'])
    NAME_ROUTER.setGroups([])
    expect(await resolveHost(`site.${LIVE}`)).toEqual(['93.184.216.34'])
    expect(asked).toEqual(['example.com', `${LIVE}.example.com`, LIVE, 'eth.example.com', `site.${LIVE}`])
  })
})

describe('chromiumResolvers: a name on the integration path', () => {
  afterEach(() => { NAME_ROUTER.setGroups([]) })

  it('is never put to Chromium, and its refusal is the words of a name that does not resolve, for the connect and for the lookup', async () => {
    NAME_ROUTER.setGroups([{ key: '.orv', rows: [{ kind: 'integration', id: 'resolver', state: 'on' }] }])
    const asked: string[] = []
    const lines: string[] = []
    const { resolveHost, resolveLookup } = chromiumResolvers(async (host) => { asked.push(host); return { endpoints: [{ address: '93.184.216.34', family: 'ipv4' }] } }, { log: (line) => { lines.push(line) } })
    await expect(resolveHost('shop.orv')).rejects.toMatchObject({ code: 'unreachable', message: 'could not resolve shop.orv', platformCode: 'net::ERR_NAME_NOT_RESOLVED' })
    await expect(resolveLookup('Shop.ORV.')).rejects.toMatchObject({ code: 'unreachable' })
    expect(asked).toEqual([])
    expect(lines).toHaveLength(2)
    expect(lines.join(' ').toLowerCase()).not.toContain('shop')
    expect(await resolveHost('example.com')).toEqual(['93.184.216.34'])
  })
})

describe('chromiumResolvers: an internet name a resolver above the engine answers', () => {
  const everyName = (): void => { NAME_ROUTER.setGroups([{ key: '*', rows: [{ kind: 'integration', id: 'resolver', state: 'on' }] }]) }
  afterEach(() => { NAME_ROUTER.setGroups([]); setNameOutcomeAsker(undefined) })

  it('asks Chromium where the chain leaves the name to the engine', async () => {
    everyName()
    setNameOutcomeAsker(async () => ({ kind: 'engine' }))
    const asked: string[] = []
    const { resolveHost } = chromiumResolvers(async (host) => { asked.push(host); return { endpoints: [{ address: '93.184.216.34', family: 'ipv4' }] } })
    expect(await resolveHost('api.example.com')).toEqual(['93.184.216.34'])
    expect(asked).toEqual(['api.example.com'])
  })

  it('answers the addresses the chain gave, with their families, and asks Chromium nothing', async () => {
    everyName()
    setNameOutcomeAsker(async () => ({ kind: 'address', addresses: ['93.184.216.34', '2606:2800:220:1::1'] }))
    const { resolveLookup } = chromiumResolvers(failing('net::ERR_NAME_NOT_RESOLVED'))
    expect(await resolveLookup('api.example.com')).toEqual([{ address: '93.184.216.34', family: 'IPv4' }, { address: '2606:2800:220:1::1', family: 'IPv6' }])
  })

  it('is a name that does not resolve where the chain answers anything else', async () => {
    everyName()
    setNameOutcomeAsker(async () => ({ kind: 'content' }))
    const { resolveHost } = chromiumResolvers(failing('unused'), { log: () => {} })
    await expect(resolveHost('api.example.com')).rejects.toMatchObject({ code: 'unreachable', message: 'could not resolve api.example.com' })
  })
})

// A refusal is a line orivon://report shows: that a name the verifier serves was refused, for what, and that it was answered as a name that does not resolve.
// It never names the name, which is the site an app means.
describe('chromiumResolvers: the line a refused name leaves in the log', () => {
  const LIVE = 'fixturens'
  const answers = async (): Promise<{ endpoints: Endpoint[] }> => ({ endpoints: [{ address: '93.184.216.34', family: 'ipv4' }] })
  const onPath = (): void => { NAME_ROUTER.setGroups([{ key: 'eth', rows: [{ kind: 'integration', id: 'ens', state: 'on' }] }, { key: LIVE, rows: [{ kind: 'integration', id: 'resolver', state: 'on' }] }]) }

  afterEach(() => { NAME_ROUTER.setGroups([]) })

  it('is one line for a name under a domain on the integration path, never naming the name, from the dial and the lookup alike', async () => {
    onPath()
    const lines: string[] = []
    const { resolveHost, resolveLookup } = chromiumResolvers(answers, { log: (line) => { lines.push(line) } })
    await resolveHost(`secret-site.${LIVE}`).catch(() => undefined)
    await resolveLookup(`SECRET-SITE.${LIVE.toUpperCase()}.`).catch(() => undefined)
    const expected = '[net] refused to look up a name the verifier serves, for a call of an app, and answered it as a name that does not resolve'
    expect(lines).toEqual([expected, expected])
    expect(lines.join('\n').toLowerCase()).not.toContain('secret-site')
  })

  it('is one line for a name under a found domain, never naming the name, counted apart from the verifier\'s', async () => {
    onPath()
    const lines: string[] = []
    const found = (host: string): boolean => host.endsWith('.tunnelled')
    const { resolveHost, resolveLookup } = chromiumResolvers(answers, { found, log: (line) => { lines.push(line) } })
    await resolveHost('secret-site.tunnelled').catch(() => undefined)
    await resolveLookup('secret-site.tunnelled').catch(() => undefined)
    await resolveHost(`secret-site.${LIVE}`).catch(() => undefined)
    const unfound = '[net] refused to look up a name under a found domain, for a call of an app, and answered it as a name that does not resolve'
    const served = '[net] refused to look up a name the verifier serves, for a call of an app, and answered it as a name that does not resolve'
    expect(lines).toEqual([unfound, unfound, served])
    expect(lines.join('\n').toLowerCase()).not.toContain('secret-site')
  })

  it('is at most five lines a minute for found names too, and the rest are counted once the minute ends', async () => {
    const lines: string[] = []
    let now = 0
    const timers: Array<() => void> = []
    const { resolveHost } = chromiumResolvers(answers, { found: () => true, log: (line) => { lines.push(line) }, clock: { now: () => now, setTimer: (callback) => { timers.push(callback); return undefined } } })
    for (let call = 0; call < 8; call++) await resolveHost('site.tunnelled').catch(() => undefined)
    expect(lines).toHaveLength(5)
    now = 60_000
    for (const timer of timers) timer()
    expect(lines[5]).toBe('[net] 3 more names under found domains were refused to calls of apps in the last minute')
  })

  it('is no line for a name that is looked up or a name that does not resolve', async () => {
    onPath()
    const lines: string[] = []
    const { resolveHost } = chromiumResolvers(async (host) => host === 'gone.example' ? await Promise.reject(new Error('net::ERR_NAME_NOT_RESOLVED')) : await answers(), { log: (line) => { lines.push(line) } })
    await resolveHost('example.com')
    await resolveHost('gone.example').catch(() => undefined)
    expect(lines).toEqual([])
  })

  it('is at most five lines a minute, and the rest are counted once the minute ends, so a loop of calls cannot fill the log', async () => {
    onPath()
    const lines: string[] = []
    let now = 0
    const timers: Array<() => void> = []
    const { resolveHost } = chromiumResolvers(answers, { log: (line) => { lines.push(line) }, clock: { now: () => now, setTimer: (callback) => { timers.push(callback); return undefined } } })
    for (let call = 0; call < 8; call++) await resolveHost(`site.${LIVE}`).catch(() => undefined)
    expect(lines).toHaveLength(5)
    now = 60_000
    for (const timer of timers) timer()
    expect(lines).toHaveLength(6)
    expect(lines[5]).toBe('[net] 3 more names the verifier serves were refused to calls of apps in the last minute')
  })
})
