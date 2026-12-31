import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { loadRefusals } from '../load-refusals.js'
import { trackProxySet } from '../proxy-answers.js'
import { forgetSystemSettings, systemSettingsAre } from './mirror-status.test-helpers.js'
import type { MirrorStatus } from '../proxy-mirror/mirror-status.js'
import {
  createRefusalNotes, guardOfSession, namesVerifierHost, noteRefusal, PLAIN_NAME_REFUSED, PROXY_NEEDS_SIGN_IN, PROXY_NOT_KNOWN, PROXY_WOULD_SEE_NAME, refusalOfAnswer,
  refuseWhenProxySees, refusesPlain, refusingProxiedNames, setBridgeAnswer, setNameFrontAnswer, setOwnFrontAnswer, verifierNameFilter, verifierNameGuard
} from '../verifier-name-guard.js'
import { routeDomains, routeNothing } from '../../../protocols/tests/name-router.test-helpers.js'
import type { NameRefusal, VerifierNameGuard } from '../verifier-name-guard.js'
import { NAME_FORMS } from '../../../protocols/name-forms.js'

beforeEach(() => { systemSettingsAre(); routeDomains('eth') })
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); forgetSystemSettings(); routeNothing() })

const none = (): boolean => false

/** Whether the guard refuses `answer` as the answer for a name on the integration path that is no developer name. */
const proxyWouldCarry = (answer: string): boolean => refusalOfAnswer(answer, 'name.eth', none) !== undefined

describe('which requests name a host the verifier serves', () => {
  it('takes a name under a protocol\'s suffix, in any scheme a proxy can carry, with or without the root dot', () => {
    for (const url of ['https://name.eth/', 'http://name.eth/a?b=c', 'wss://a.b.eth/socket', 'ws://name.eth:8080/', 'https://NAME.ETH./x', 'https://x.ipfs.orivon/', 'https://x.bzz.orivon/path', 'https://a..eth/']) expect(namesVerifierHost(url), url).toBe(true)
  })

  it('leaves every other host alone', () => {
    for (const url of ['https://example.com/', 'https://name.eth.example.com/', 'https://eth/', 'https://notorivon/', 'http://127.0.0.1:8080/', 'https://example.com/name.eth', 'not a url', '']) expect(namesVerifierHost(url), url).toBe(false)
  })

  it('takes the root-dot spelling however many dots end the host, and leaves a host that merely holds a suffix alone', () => {
    for (const url of ['https://vitalik.eth./', 'https://vitalik.eth../', 'https://x.ipfs.orivon./']) expect(namesVerifierHost(url), url).toBe(true)
    for (const scheme of ['http', 'https', 'ws', 'wss']) for (const dots of ['', '.', '..', '...']) expect(namesVerifierHost(`${scheme}://vitalik.eth${dots}/`), `${scheme} ${dots}`).toBe(true)
    for (const url of ['https://eth./', 'https://vitalik.eth.example.com./', 'https://example.com./']) expect(namesVerifierHost(url), url).toBe(false)
  })

  it('hands Electron every request of a scheme a proxy can carry, whatever its host, and leaves the host to the predicate above, so no number of trailing dots depends on a pattern', () => {
    expect(verifierNameFilter().urls).toEqual(['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'])
  })
})

describe('what the guard makes of a session\'s answer for a name on the integration path', () => {
  it('refuses every answer when no listener of Orivon\'s own is set: exactly DIRECT is a lookup on this computer, and any other is a proxy that would see the name', () => {
    for (const answer of ['DIRECT', ' DIRECT ']) expect(refusalOfAnswer(answer, 'name.eth', none), answer).toEqual({ kind: 'unsure' })
    for (const answer of ['PROXY 127.0.0.1:3128', 'SOCKS5 127.0.0.1:9050', 'HTTPS proxy.test:443', 'PROXY p:1; DIRECT', 'DIRECT; PROXY p:1', '', 'direct']) expect(refusalOfAnswer(answer, 'name.eth', none), answer).toMatchObject({ kind: 'would-see' })
  })

  it('accepts the answer of a front of Orivon\'s own, which carries the name through the router or refuses it, and no other proxy', () => {
    setOwnFrontAnswer((answer) => answer === 'PROXY 127.0.0.1:4100')
    try {
      expect(refusalOfAnswer('PROXY 127.0.0.1:4100', 'name.eth', none)).toBeUndefined()
      expect(refusalOfAnswer('PROXY 127.0.0.1:4100; DIRECT', 'name.eth', none)).toMatchObject({ kind: 'would-see' })
      expect(refusalOfAnswer('PROXY 127.0.0.1:4101', 'name.eth', none)).toMatchObject({ kind: 'would-see' })
    } finally {
      setOwnFrontAnswer(undefined)
    }
  })

  it('accepts DIRECT only for a developer name, which a resolver rule answers on this computer, in either spelling of the root dot', () => {
    const developer = (host: string): boolean => host === 'clipboardprobe.eth'
    expect(refusalOfAnswer('DIRECT', 'clipboardprobe.eth', developer)).toBeUndefined()
    expect(refusalOfAnswer('DIRECT', 'clipboardprobe.eth.', developer)).toBeUndefined()
    expect(refusalOfAnswer('DIRECT', 'other.eth', developer)).toEqual({ kind: 'unsure' })
    expect(refusalOfAnswer('PROXY p:1', 'clipboardprobe.eth', developer)).toMatchObject({ kind: 'would-see' })
  })
})

describe('a name the name front carries', () => {
  const FRONT = 'PROXY 127.0.0.1:4321'
  afterEach(() => { setNameFrontAnswer(undefined) })

  it('is not one a proxy would carry when the answer is exactly the front\'s: Orivon\'s own listener sees what it is sent and no proxy does', () => {
    setNameFrontAnswer(() => FRONT)
    expect(proxyWouldCarry(FRONT)).toBe(false)
    expect(proxyWouldCarry(` ${FRONT} `)).toBe(false)
    expect(refusalOfAnswer('DIRECT', 'name.eth', none), 'DIRECT stays a lookup on this computer').toEqual({ kind: 'unsure' })
  })

  it('still is for every other answer: the front\'s with a fallback after it, another port, another address, a list', () => {
    setNameFrontAnswer(() => FRONT)
    for (const answer of [`${FRONT}; DIRECT`, `DIRECT; ${FRONT}`, 'PROXY 127.0.0.1:4322', 'PROXY 127.0.0.2:4321', 'PROXY proxy.test:4321', 'HTTPS 127.0.0.1:4321', 'SOCKS5 127.0.0.1:4321', `${FRONT}; PROXY p:1`, '']) expect(proxyWouldCarry(answer), answer).toBe(true)
  })

  it('is one a proxy would carry while there is no front, and when it has gone', () => {
    expect(proxyWouldCarry(FRONT)).toBe(true)
    let port: number | undefined = 4321
    setNameFrontAnswer(() => port === undefined ? undefined : `PROXY 127.0.0.1:${String(port)}`)
    expect(proxyWouldCarry(FRONT)).toBe(false)
    port = undefined
    expect(proxyWouldCarry(FRONT)).toBe(true)
    port = 4400
    expect(proxyWouldCarry(FRONT)).toBe(true)
    expect(proxyWouldCarry('PROXY 127.0.0.1:4400')).toBe(false)
  })

  it('is let through by the guard of a session on a composed script, and cancelled where the session\'s proxy is anything else', async () => {
    setNameFrontAnswer(() => FRONT)
    const details = { url: 'https://name.eth/', resourceType: 'subFrame', webContentsId: 3 }
    expect(await verifierNameGuard({ followsSystem: () => true, ask: async () => FRONT, allowsPlain: none, note: vi.fn() })(details, {})).toEqual({})
    expect(await verifierNameGuard({ followsSystem: () => true, ask: async () => `${FRONT}; DIRECT`, allowsPlain: none, note: vi.fn() })(details, {})).toEqual({ cancel: true })
    expect(await verifierNameGuard({ followsSystem: () => true, ask: async () => 'PROXY proxy.test:3128', allowsPlain: none, note: vi.fn() })(details, {})).toEqual({ cancel: true })
  })

  it('does not open plain http for a name, whoever carries it', async () => {
    setNameFrontAnswer(() => FRONT)
    const details = { url: 'http://name.eth/', resourceType: 'subFrame', webContentsId: 3 }
    expect(await verifierNameGuard({ followsSystem: () => true, ask: async () => FRONT, allowsPlain: none, note: vi.fn() })(details, {})).toEqual({ cancel: true })
  })
})

describe('which requests are never sent whatever the proxy says', () => {
  it('are those over plain http and ws, unless the host is allowed', () => {
    for (const url of ['http://name.eth/', 'ws://name.eth/socket', 'http://NAME.eth./x']) expect(refusesPlain(url, none), url).toBe(true)
    for (const url of ['https://name.eth/', 'wss://name.eth/socket', 'not a url']) expect(refusesPlain(url, none), url).toBe(false)
    expect(refusesPlain('http://dev.eth:8080/', (host) => host === 'dev.eth')).toBe(false)
    expect(refusesPlain('http://dev.eth./', (host) => host === 'dev.eth')).toBe(false)
    expect(refusesPlain('http://other.eth/', (host) => host === 'dev.eth')).toBe(true)
  })
})

describe('the guard of a session', () => {
  const FRONT = 'PROXY 127.0.0.1:4321'
  const quiet = (): void => {}
  const details = (url: string, resourceType = 'mainFrame', webContentsId = 3): { url: string, resourceType: string, webContentsId: number } => ({ url, resourceType, webContentsId })
  afterEach(() => { setNameFrontAnswer(undefined) })

  it('lets a request go when the session\'s proxy is the name front\'s, which opens the name through the router', async () => {
    setNameFrontAnswer(() => FRONT)
    const note = vi.fn()
    const handler = verifierNameGuard({ followsSystem: () => true, ask: async () => FRONT, allowsPlain: none, note })
    expect(await handler(details('https://name.eth/'), {})).toEqual({})
    expect(note).not.toHaveBeenCalled()
  })

  it('cancels a request when the session\'s proxy is DIRECT, a lookup on this computer, and says it could not tell', async () => {
    const note = vi.fn()
    const handler = verifierNameGuard({ followsSystem: () => true, ask: async () => 'DIRECT', allowsPlain: none, note })
    expect(await handler(details('https://name.eth/', 'mainFrame', 8), {})).toEqual({ cancel: true })
    expect(loadRefusals.claims(8, 'https://name.eth/')).toBe('unsure')
    expect(note).toHaveBeenCalledExactlyOnceWith('https://name.eth/', { kind: 'unsure' })
  })

  it('cancels a request when the proxy would carry it, and remembers a main-frame load so the sheet can say why', async () => {
    const note = vi.fn()
    const handler = verifierNameGuard({ followsSystem: () => true, ask: async () => 'PROXY 127.0.0.1:3128', allowsPlain: none, note })
    expect(await handler(details('https://refused.eth/'), {})).toEqual({ cancel: true })
    expect(loadRefusals.claims(3, 'https://refused.eth/')).toBe('would-see')
    expect(loadRefusals.claims(3, 'https://refused.eth/')).toBeUndefined()
    expect(note).toHaveBeenCalledExactlyOnceWith('https://refused.eth/', { kind: 'would-see', answer: 'PROXY 127.0.0.1:3128' })
  })

  it('cancels a subresource without marking a sheet for it', async () => {
    const handler = verifierNameGuard({ followsSystem: () => true, ask: async () => 'PROXY 127.0.0.1:3128', allowsPlain: none, note: quiet })
    expect(await handler(details('https://sub.eth/a.js', 'script', 5), {})).toEqual({ cancel: true })
    expect(loadRefusals.claims(5, 'https://sub.eth/a.js')).toBeUndefined()
  })

  it('cancels a plain http or ws request whatever the proxy answers, and never asks it', async () => {
    const ask = vi.fn(async () => 'DIRECT')
    const note = vi.fn()
    const handler = verifierNameGuard({ followsSystem: () => true, ask, allowsPlain: none, note })
    expect(await handler(details('http://plain-refused.eth/', 'mainFrame', 4), {})).toEqual({ cancel: true })
    expect(loadRefusals.claims(4, 'http://plain-refused.eth/')).toBe('plain')
    expect(await handler(details('ws://plain-refused.eth/socket', 'webSocket', 4), {})).toEqual({ cancel: true })
    expect(ask).not.toHaveBeenCalled()
    expect(note).toHaveBeenCalledWith('http://plain-refused.eth/', { kind: 'plain' })
  })

  it('lets a developer name be asked for over plain http, and asks the proxy about it like any other', async () => {
    const direct = verifierNameGuard({ followsSystem: () => true, ask: async () => 'DIRECT', allowsPlain: (host) => host === 'dev.eth', note: quiet })
    expect(await direct(details('http://dev.eth:8080/'), {})).toEqual({})
    const proxied = verifierNameGuard({ followsSystem: () => true, ask: async () => 'PROXY p:1', allowsPlain: (host) => host === 'dev.eth', note: quiet })
    expect(await proxied(details('http://dev.eth:8080/', 'mainFrame', 9), {})).toEqual({ cancel: true })
    expect(loadRefusals.claims(9, 'http://dev.eth:8080/')).toBe('would-see')
  })

  it('cancels when the proxy cannot be asked, and says it could not tell rather than that the proxy would see the name', async () => {
    const note = vi.fn()
    const handler = verifierNameGuard({ followsSystem: () => true, ask: async () => { throw new Error('gone') }, allowsPlain: none, note })
    expect(await handler(details('https://failed.eth/', 'mainFrame', 6), {})).toEqual({ cancel: true })
    expect(loadRefusals.claims(6, 'https://failed.eth/')).toBe('unsure')
    expect(note).toHaveBeenCalledExactlyOnceWith('https://failed.eth/', { kind: 'unsure' })
  })

  it('leaves a session that is pointed at a tunnel or held shut alone, and does not ask it', async () => {
    const ask = vi.fn(async () => 'PROXY 127.0.0.1:3128')
    const note = vi.fn()
    const handler = verifierNameGuard({ followsSystem: () => false, ask, allowsPlain: none, note })
    const current = { redirectURL: 'https://elsewhere.test/' }
    expect(await handler(details('https://tunnelled.eth/', 'mainFrame', 7), current)).toBe(current)
    expect(await handler(details('http://tunnelled.eth/', 'mainFrame', 7), current)).toBe(current)
    expect(ask).not.toHaveBeenCalled()
    expect(note).not.toHaveBeenCalled()
  })

  it('cancels whatever goes wrong while it decides, so a failure never lets a request out', async () => {
    const failures: Array<[string, Partial<Parameters<typeof verifierNameGuard>[0]>]> = [
      ['the session cannot say whether it follows the system', { followsSystem: () => { throw new Error('no controller') } }],
      ['the wait for a change of its proxy fails', { settled: async () => { throw new Error('still being set') } }],
      ['the epoch cannot be read', { epoch: () => { throw new Error('no epoch') } }],
      ['the question throws before it returns a promise', { ask: () => { throw new Error('sync') } }]
    ]
    for (const [label, broken] of failures) {
      const handler = verifierNameGuard({ followsSystem: () => true, ask: async () => 'DIRECT', allowsPlain: none, note: quiet, ...broken })
      expect(await handler(details('https://broken.eth/'), {}), label).toEqual({ cancel: true })
    }
  })

  it('cancels even when saying why fails', async () => {
    const handler = verifierNameGuard({ followsSystem: () => true, ask: async () => 'PROXY p:1', allowsPlain: none, note: () => { throw new Error('the log is gone') } })
    expect(await handler(details('https://silent.eth/', 'mainFrame', 12), {})).toEqual({ cancel: true })
  })

  it('waits for a change of the session\'s proxy to end before it asks, and judges the session as it is then', async () => {
    let onTunnel = true
    let end: () => void = () => {}
    const ask = vi.fn(async () => 'PROXY p:1')
    const handler = verifierNameGuard({ followsSystem: () => !onTunnel, ask, allowsPlain: none, note: quiet, settled: async () => { await new Promise<void>((done) => { end = done }) } })
    const decided = handler(details('https://moving.eth/'), {})
    await Promise.resolve()
    expect(ask).not.toHaveBeenCalled()
    onTunnel = false
    end()
    expect(await decided).toEqual({ cancel: true })
    expect(ask).toHaveBeenCalledTimes(1)
  })

  it('lets a request go that waited for a session to settle on a tunnel', async () => {
    let onTunnel = false
    const ask = vi.fn(async () => 'PROXY p:1')
    let end: () => void = () => {}
    const handler = verifierNameGuard({ followsSystem: () => !onTunnel, ask, allowsPlain: none, note: quiet, settled: async () => { await new Promise<void>((done) => { end = done }) } })
    const decided = handler(details('https://entering.eth/'), {})
    await Promise.resolve()
    onTunnel = true
    end()
    expect(await decided).toEqual({})
    expect(ask).not.toHaveBeenCalled()
  })

  it('asks again when the session\'s proxy was set while it asked, and cancels when that keeps happening', async () => {
    let epoch = 0
    const answers = vi.fn<() => Promise<string>>().mockImplementationOnce(async () => { epoch += 1; return 'DIRECT' }).mockResolvedValue('PROXY p:1')
    const settled = vi.fn(async () => {})
    const handler = verifierNameGuard({ followsSystem: () => true, ask: answers, epoch: () => epoch, settled, allowsPlain: none, note: quiet })
    expect(await handler(details('https://racing.eth/'), {})).toEqual({ cancel: true })
    expect(answers).toHaveBeenCalledTimes(2)
    expect(settled).toHaveBeenCalledTimes(2)

    const never = vi.fn(async () => { epoch += 1; return 'DIRECT' })
    const unsettled = verifierNameGuard({ followsSystem: () => true, ask: never, epoch: () => epoch, allowsPlain: none, note: quiet })
    expect(await unsettled(details('https://racing.eth/', 'mainFrame', 13), {})).toEqual({ cancel: true })
    expect(loadRefusals.claims(13, 'https://racing.eth/')).toBe('unsure')
    expect(never.mock.calls.length).toBeGreaterThan(1)
  })
})

describe('the guard of a session whose proxy a controller sets', () => {
  const resolver = (answer: string): { resolveProxy: ReturnType<typeof vi.fn<(url: string) => Promise<string>>> } => ({ resolveProxy: vi.fn(async () => answer) })

  it('follows the system while the controller says it is on no tunnel, and not while it says it is', () => {
    const session = resolver('DIRECT')
    expect(guardOfSession(session, () => undefined).followsSystem()).toBe(true)
    expect(guardOfSession(session, () => 'socks5').followsSystem()).toBe(false)
    expect(guardOfSession(session, () => 'held').followsSystem()).toBe(false)
  })

  it('follows the system whatever the controller says while its proxy is being set, and after a change the controller gave up on', async () => {
    vi.useFakeTimers()
    const session = resolver('PROXY p:1')
    const onTunnel = guardOfSession(session, () => 'nym')
    let end: () => void = () => {}
    const change = trackProxySet(session, async () => { await new Promise<void>((done) => { end = done }) }, 1_000)
    expect(onTunnel.followsSystem(), 'under way').toBe(true)
    await vi.advanceTimersByTimeAsync(5_000)
    end()
    await change
    expect(onTunnel.followsSystem(), 'ended, but later than it was waited for').toBe(true)
    await trackProxySet(session, async () => {}, 1_000)
    expect(onTunnel.followsSystem(), 'a quick change since').toBe(false)
  })
})

describe('the line in the log', () => {
  const seen: NameRefusal = { kind: 'would-see', answer: 'PROXY 10.1.2.3:3128' }

  it('says what was refused without the name or the proxy\'s address', () => {
    const line = createRefusalNotes()('https://secret-name.eth/', seen)
    expect(line).toBe('[route] refused a request for a .eth name: its proxy (PROXY) would have carried it, and so seen the name')
    expect(line).not.toMatch(/secret-name|10\.1\.2\.3/)
  })

  it('says so when it could not be told, without saying the proxy would see the name', () => {
    const line = createRefusalNotes()('https://a.eth/', { kind: 'unsure' })
    expect(line).toBe('[route] refused a request for a .eth name: it could not be told whether its proxy would carry it')
    expect(line).not.toContain('seen the name')
  })

  it('says a plain request is refused whatever the proxy is', () => {
    expect(createRefusalNotes()('http://a.eth/', { kind: 'plain' })).toBe('[route] refused a plain request for a .eth name: these names open over https only')
  })

  it('writes one line a minute of each kind and counts what it left out', () => {
    let at = 0
    const note = createRefusalNotes({ now: () => at })
    expect(note('https://a.eth/', { kind: 'would-see', answer: 'PROXY p:1' })).toBeDefined()
    at = 10_000
    expect(note('https://a.eth/', { kind: 'would-see', answer: 'PROXY p:1' })).toBeUndefined()
    expect(note('https://b.eth/', { kind: 'would-see', answer: 'PROXY p:1' })).toBeUndefined()
    expect(note('https://b.eth/', { kind: 'unsure' }), 'another kind has its own line').toBeDefined()
    at = 60_000
    expect(note('https://c.orivon/', { kind: 'would-see', answer: 'SOCKS5 p:1' })).toBe('[route] refused a request for a .orivon name: its proxy (SOCKS5) would have carried it, and so seen the name; 2 more since the last line')
    at = 130_000
    expect(note('https://d.eth/', { kind: 'would-see', answer: 'PROXY p:1' })).not.toContain('more since')
  })

  it('goes to the console, where a bug report reads the log', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    noteRefusal('https://logged.eth/', { kind: 'would-see', answer: 'PROXY p:1' })
    expect(warn).toHaveBeenCalledTimes(1)
    expect(String(warn.mock.calls[0]?.[0])).toContain('[route] refused a request for a .eth name')
  })
})

describe('a request Orivon makes itself', () => {
  const FRONT = 'PROXY 127.0.0.1:4321'
  afterEach(() => { setNameFrontAnswer(undefined) })

  it('is refused with the words of the sheet when the session\'s proxy would carry it', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const session = { resolveProxy: vi.fn(async () => 'PROXY p:1') }
    await expect(refuseWhenProxySees(session, 'https://app.eth/index.html', none)).rejects.toThrow(PROXY_WOULD_SEE_NAME)
  })

  it('is refused for the root-dot spelling of a name too, when the session\'s proxy would carry it', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const carried = { resolveProxy: vi.fn(async () => 'PROXY p:1') }
    for (const url of ['https://app.eth./index.html', 'https://x.ipfs.orivon./']) await expect(refuseWhenProxySees(carried, url, none), url).rejects.toThrow(PROXY_WOULD_SEE_NAME)
    expect(carried.resolveProxy).toHaveBeenCalledTimes(2)
  })

  it('goes on when the session sends the name to the name front, refuses DIRECT as a lookup it cannot tell, and asks nothing for any other host', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    setNameFrontAnswer(() => FRONT)
    const fronted = { resolveProxy: vi.fn(async () => FRONT) }
    await expect(refuseWhenProxySees(fronted, 'https://app.eth/', none)).resolves.toBeUndefined()
    const direct = { resolveProxy: vi.fn(async () => 'DIRECT') }
    await expect(refuseWhenProxySees(direct, 'https://app.eth/', none)).rejects.toThrow(PROXY_NOT_KNOWN)
    const other = { resolveProxy: vi.fn(async () => 'PROXY p:1') }
    await expect(refuseWhenProxySees(other, 'https://example.com/', none)).resolves.toBeUndefined()
    expect(other.resolveProxy).not.toHaveBeenCalled()
  })

  it('is refused when the session cannot say, with words that say so, and asks again next time', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    setNameFrontAnswer(() => FRONT)
    const session = { resolveProxy: vi.fn<(url: string) => Promise<string>>().mockRejectedValueOnce(new Error('gone')).mockResolvedValue(FRONT) }
    await expect(refuseWhenProxySees(session, 'https://reset.eth/', none)).rejects.toThrow(PROXY_NOT_KNOWN)
    await expect(refuseWhenProxySees(session, 'https://reset.eth/', none)).resolves.toBeUndefined()
    session.resolveProxy.mockResolvedValue('PROXY p:1')
    await expect(refuseWhenProxySees(session, 'https://reset.eth/', none)).rejects.toThrow(PROXY_WOULD_SEE_NAME)
  })

  it('is refused over plain http without asking, unless the host is a developer name', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const session = { resolveProxy: vi.fn(async () => 'DIRECT') }
    await expect(refuseWhenProxySees(session, 'http://plain.eth/', none)).rejects.toThrow(PLAIN_NAME_REFUSED)
    expect(session.resolveProxy).not.toHaveBeenCalled()
    await expect(refuseWhenProxySees(session, 'http://dev.eth:8080/', (host) => host === 'dev.eth')).resolves.toBeUndefined()
  })

  it('waits for a change of the session\'s proxy to end, and is refused when it does not end', async () => {
    vi.useFakeTimers()
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    setNameFrontAnswer(() => FRONT)
    const session = { resolveProxy: vi.fn(async () => FRONT) }
    let end: () => void = () => {}
    const change = trackProxySet(session, async () => { await new Promise<void>((done) => { end = done }) })
    const refused = expect(refuseWhenProxySees(session, 'https://waits.eth/', none)).rejects.toThrow(PROXY_NOT_KNOWN)
    await vi.advanceTimersByTimeAsync(10_000)
    await refused
    expect(session.resolveProxy).not.toHaveBeenCalled()
    end()
    await change
    await expect(refuseWhenProxySees(session, 'https://waits.eth/', none)).resolves.toBeUndefined()
  })

  it('wraps a fetch so that it is not made when the proxy would carry the name', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const send = vi.fn(async () => new Response('ok'))
    const proxied = refusingProxiedNames({ resolveProxy: async () => 'PROXY p:1' }, send)
    await expect(proxied('https://wrapped.eth/')).rejects.toThrow(PROXY_WOULD_SEE_NAME)
    expect(send).not.toHaveBeenCalled()
    setNameFrontAnswer(() => FRONT)
    await expect(refusingProxiedNames({ resolveProxy: async () => FRONT }, send)('https://wrapped.eth/')).resolves.toBeInstanceOf(Response)
    expect(send).toHaveBeenCalledTimes(1)
  })
})

describe('the guard of a session on the system\'s config while the system\'s settings run code', () => {
  const FRONT = 'PROXY 127.0.0.1:4321'
  const quiet = (): void => {}
  beforeEach(() => { setNameFrontAnswer(() => FRONT) })
  afterEach(() => { setNameFrontAnswer(undefined) })
  const details = (url: string, resourceType = 'mainFrame', webContentsId = 21): { url: string, resourceType: string, webContentsId: number } => ({ url, resourceType, webContentsId })

  it('cancels a name without asking the session, and remembers a main-frame load so the sheet says Orivon could not tell', async () => {
    const ask = vi.fn(async () => 'DIRECT')
    const note = vi.fn()
    const handler = verifierNameGuard({ followsSystem: () => true, runsSystemCode: () => true, ask, allowsPlain: none, note })
    expect(await handler(details('https://leaky.eth/'), {})).toEqual({ cancel: true })
    expect(await handler(details('https://sub.leaky.eth/a.js', 'script', 22), {})).toEqual({ cancel: true })
    expect(ask).not.toHaveBeenCalled()
    expect(loadRefusals.claims(21, 'https://leaky.eth/')).toBe('unasked')
    expect(loadRefusals.claims(22, 'https://sub.leaky.eth/a.js')).toBeUndefined()
    expect(note).toHaveBeenCalledWith('https://leaky.eth/', { kind: 'unasked' })
  })

  it('still says a plain request opens only over https, which holds whatever runs on the system', async () => {
    const note = vi.fn()
    const ask = vi.fn(async () => 'DIRECT')
    const handler = verifierNameGuard({ followsSystem: () => true, runsSystemCode: () => true, ask, allowsPlain: none, note })
    expect(await handler(details('http://leaky.eth/', 'mainFrame', 23), {})).toEqual({ cancel: true })
    expect(loadRefusals.claims(23, 'http://leaky.eth/')).toBe('plain')
    expect(ask).not.toHaveBeenCalled()
  })

  it('asks the session as it always did when what it holds runs none of the system\'s code', async () => {
    const ask = vi.fn(async () => FRONT)
    const handler = verifierNameGuard({ followsSystem: () => true, runsSystemCode: () => false, ask, allowsPlain: none, note: quiet })
    expect(await handler(details('https://copied.eth/'), {})).toEqual({})
    expect(ask).toHaveBeenCalledExactlyOnceWith('https://copied.eth/')
    const proxied = verifierNameGuard({ followsSystem: () => true, runsSystemCode: () => false, ask: async () => 'PROXY p:1', allowsPlain: none, note: quiet })
    expect(await proxied(details('https://copied.eth/', 'mainFrame', 24), {})).toEqual({ cancel: true })
    expect(loadRefusals.claims(24, 'https://copied.eth/')).toBe('would-see')
  })

  it('leaves a session on a tunnel alone, and does not ask it', async () => {
    const ask = vi.fn(async () => 'DIRECT')
    const handler = verifierNameGuard({ followsSystem: () => false, runsSystemCode: () => true, ask, allowsPlain: none, note: quiet })
    const current = { redirectURL: 'https://elsewhere.test/' }
    expect(await handler(details('https://tunnelled.eth/'), current)).toBe(current)
    expect(ask).not.toHaveBeenCalled()
  })

  it('judges the session as it is after a change of its proxy ended: a copy taken meanwhile is asked, the system\'s config entered meanwhile is not', async () => {
    let code = true
    let end: () => void = () => {}
    const ask = vi.fn(async () => FRONT)
    const handler = verifierNameGuard({ followsSystem: () => true, runsSystemCode: () => code, ask, allowsPlain: none, note: quiet, settled: async () => { await new Promise<void>((done) => { end = done }) } })
    const taken = handler(details('https://moving.eth/'), {})
    await Promise.resolve()
    code = false
    end()
    expect(await taken).toEqual({})
    expect(ask).toHaveBeenCalledTimes(1)

    code = false
    const left = handler(details('https://moving.eth/', 'mainFrame', 25), {})
    await Promise.resolve()
    code = true
    end()
    expect(await left).toEqual({ cancel: true })
    expect(ask).toHaveBeenCalledTimes(1)
  })

  it('cancels when it cannot be told whether the session runs the system\'s code', async () => {
    const ask = vi.fn(async () => 'DIRECT')
    const handler = verifierNameGuard({ followsSystem: () => true, runsSystemCode: () => { throw new Error('no mirror') }, ask, allowsPlain: none, note: quiet })
    expect(await handler(details('https://broken.eth/'), {})).toEqual({ cancel: true })
    expect(ask).not.toHaveBeenCalled()
  })
})

/** The settings the mirror can find, and what the guard of a session on the system's config does with each, with a session that records every question it is asked. */
describe('what the guard does with each thing the mirror can find', () => {
  const FRONT = 'PROXY 127.0.0.1:4321'
  beforeEach(() => { setNameFrontAnswer(() => FRONT) })
  afterEach(() => { setNameFrontAnswer(undefined) })
  const COPY = { mode: 'fixed_servers', proxyRules: 'http=proxy.test:3128', proxyBypassRules: '*.eth;*.eth.' }
  const SYSTEM = { mode: 'system' }
  const NAME = 'https://fixture.eth/'
  const details = { url: NAME, resourceType: 'script' }

  /** A session that answers `answer` and records the URLs it was asked about, set to `config` the way the controller sets it (none: never set). */
  async function sessionOn (config: Record<string, string> | undefined, answer = FRONT) {
    const session = { resolveProxy: vi.fn<(url: string) => Promise<string>>(async () => answer) }
    if (config !== undefined) await trackProxySet(session, async () => {}, 1_000, config)
    return session
  }

  const CASES: Array<{ label: string, found: Partial<MirrorStatus>, config: Record<string, string> | undefined, asked: boolean }> = [
    { label: 'a manual proxy whose copy the session took', found: { mode: 'manual', state: 'mirrored', reason: 'copied' }, config: COPY, asked: true },
    { label: 'a script whose copy the session took', found: { mode: 'script', state: 'mirrored', reason: 'copied' }, config: COPY, asked: true },
    { label: 'a script whose copy a session has not taken yet', found: { mode: 'script', state: 'mirrored', reason: 'copied' }, config: undefined, asked: false },
    { label: 'a script whose copy a session left for the system\'s config', found: { mode: 'script', state: 'mirrored', reason: 'copied' }, config: SYSTEM, asked: false },
    { label: 'a script Orivon could not copy', found: { mode: 'script', state: 'system', reason: 'disagrees' }, config: SYSTEM, asked: false },
    { label: 'a script that could not be fetched', found: { mode: 'script', state: 'system', reason: 'unfetched' as MirrorStatus['reason'] }, config: undefined, asked: false },
    { label: 'a manual proxy copied, a session on the system\'s config', found: { mode: 'manual', state: 'mirrored', reason: 'copied' }, config: SYSTEM, asked: false },
    { label: 'a manual proxy copied, a session nothing has set', found: { mode: 'manual', state: 'mirrored', reason: 'copied' }, config: undefined, asked: false },
    { label: 'automatic detection', found: { mode: 'detect', state: 'system', reason: 'detect' }, config: SYSTEM, asked: false },
    { label: 'automatic detection, the probe answered DIRECT after the last read', found: { mode: 'detect', state: 'system', reason: 'detect', probe: 'direct' }, config: SYSTEM, asked: true },
    { label: 'automatic detection, the probe answered with a proxy', found: { mode: 'detect', state: 'system', reason: 'detect', probe: 'not-direct' }, config: SYSTEM, asked: false },
    { label: 'automatic detection, no probe answer since the last read', found: { mode: 'detect', state: 'system', reason: 'detect', probe: 'unsure' }, config: SYSTEM, asked: false },
    { label: 'a script, whatever the probe answered', found: { mode: 'script', state: 'system', reason: 'unfetched', probe: 'direct' }, config: SYSTEM, asked: false },
    { label: 'settings not yet read', found: { source: 'none', mode: 'unknown', state: 'system', reason: 'starting' }, config: undefined, asked: false },
    { label: 'settings that could not be read', found: { mode: 'unreadable', state: 'system', reason: 'unreadable' }, config: SYSTEM, asked: false },
    { label: 'settings that cannot be carried', found: { mode: 'unsupported', state: 'system', reason: 'unsupported' }, config: SYSTEM, asked: false },
    { label: 'a manual proxy whose copy did not match', found: { mode: 'manual', state: 'system', reason: 'disagrees' }, config: SYSTEM, asked: false },
    { label: 'a manual proxy whose copy did not match, with no script and no search for one', found: { mode: 'manual', state: 'system', reason: 'disagrees', codeFree: true }, config: SYSTEM, asked: true },
    { label: 'no proxy', found: {}, config: undefined, asked: true },
    { label: 'no proxy, a session set to the system\'s config', found: {}, config: SYSTEM, asked: true }
  ]

  for (const { label, found, config, asked } of CASES) {
    it(`${asked ? 'asks' : 'does not ask'} a session for a routed name: ${label}`, async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {})
      systemSettingsAre(found)
      const session = await sessionOn(config)
      const handler = verifierNameGuard(guardOfSession(session, () => undefined, none))
      expect(await handler(details, {}), 'and the request goes out only when asked and the answer is the name front\'s').toEqual(asked ? {} : { cancel: true })
      if (asked) expect(session.resolveProxy).toHaveBeenCalledExactlyOnceWith(NAME)
      else expect(session.resolveProxy).not.toHaveBeenCalled()
      // The request Orivon makes itself is judged the same.
      const second = await sessionOn(config)
      if (asked) await expect(refuseWhenProxySees(second, NAME, none)).resolves.toBeUndefined()
      else await expect(refuseWhenProxySees(second, NAME, none)).rejects.toThrow(PROXY_NOT_KNOWN)
      expect(second.resolveProxy).toHaveBeenCalledTimes(asked ? 1 : 0)
    })
  }

  it('asks a session that answers with a proxy, and refuses the name saying the proxy would see it, when nothing runs on the system', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const session = await sessionOn(undefined, 'PROXY 127.0.0.1:3128')
    expect(await verifierNameGuard(guardOfSession(session, () => undefined, none))(details, {})).toEqual({ cancel: true })
    await expect(refuseWhenProxySees(session, NAME, none)).rejects.toThrow(PROXY_WOULD_SEE_NAME)
  })

  it('asks no session about an ordinary host, whatever the system runs', async () => {
    systemSettingsAre({ mode: 'script', state: 'system', reason: 'disagrees' })
    const session = await sessionOn(SYSTEM)
    await expect(refuseWhenProxySees(session, 'https://example.com/', none)).resolves.toBeUndefined()
    expect(session.resolveProxy).not.toHaveBeenCalled()
  })

  it('does not ask a session that is being set to the system\'s config, and waits for it first', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    systemSettingsAre({ mode: 'script', state: 'mirrored', reason: 'copied' })
    const session = await sessionOn(COPY)
    let end: () => void = () => {}
    const leaving = trackProxySet(session, async () => { await new Promise<void>((done) => { end = done }) }, 1_000, SYSTEM)
    const decided = verifierNameGuard(guardOfSession(session, () => undefined, none))(details, {})
    await Promise.resolve()
    end()
    await leaving
    expect(await decided).toEqual({ cancel: true })
    expect(session.resolveProxy).not.toHaveBeenCalled()
  })

  it('writes the refusal to the log without saying which proxy, script or name', () => {
    const line = createRefusalNotes()('https://secret-name.eth/', { kind: 'unasked' })
    expect(line).toBe('[route] refused a request for a .eth name: the system\'s proxy settings may run a script, and the session holds no copy of them, so the name was not put to them')
    expect(line).not.toMatch(/secret-name/)
  })
})

describe('a name the bridge carries', () => {
  const BRIDGE = 'PROXY 127.0.0.1:41000'
  const FRONT = 'PROXY 127.0.0.1:4321'
  afterEach(() => { setBridgeAnswer(undefined); setNameFrontAnswer(undefined) })

  it('is not one a proxy would carry when the answer is exactly the bridge\'s, and is for every other answer', () => {
    setBridgeAnswer(() => BRIDGE)
    expect(proxyWouldCarry(BRIDGE)).toBe(false)
    expect(proxyWouldCarry(` ${BRIDGE} `)).toBe(false)
    for (const answer of [`${BRIDGE}; DIRECT`, 'PROXY 127.0.0.1:41001', 'PROXY proxy.test:41000', 'SOCKS5 127.0.0.1:41000', '']) expect(proxyWouldCarry(answer), answer).toBe(true)
  })

  it('is one a proxy would carry while there is no bridge, and the name front\'s answer is still its own', () => {
    expect(proxyWouldCarry(BRIDGE)).toBe(true)
    setNameFrontAnswer(() => FRONT)
    setBridgeAnswer(() => BRIDGE)
    expect(proxyWouldCarry(FRONT)).toBe(false)
    expect(proxyWouldCarry(BRIDGE)).toBe(false)
    setBridgeAnswer(undefined)
    expect(proxyWouldCarry(BRIDGE)).toBe(true)
    expect(proxyWouldCarry(FRONT)).toBe(false)
  })

  it('is let through by the guard of a session on the bridge', async () => {
    setBridgeAnswer(() => BRIDGE)
    const details = { url: 'https://name.eth/', resourceType: 'subFrame', webContentsId: 3 }
    expect(await verifierNameGuard({ followsSystem: () => true, ask: async () => BRIDGE, allowsPlain: none, note: vi.fn() })(details, {})).toEqual({})
  })
})

describe('the guard of a session on the system\'s config after the computer\'s proxy asked for a sign-in', () => {
  const details = (url: string, resourceType = 'mainFrame', webContentsId = 31): { url: string, resourceType: string, webContentsId: number } => ({ url, resourceType, webContentsId })

  it('cancels a name it is told the sign-in holds, without asking the session, and the sheet says the proxy needs a sign-in', async () => {
    const ask = vi.fn(async () => 'DIRECT')
    const note = vi.fn()
    const handler = verifierNameGuard({ followsSystem: () => true, signedIn: () => true, runsSystemCode: () => true, ask, allowsPlain: none, note })
    expect(await handler(details('https://held.eth/'), {})).toEqual({ cancel: true })
    expect(ask).not.toHaveBeenCalled()
    expect(loadRefusals.claims(31, 'https://held.eth/')).toBe('sign-in')
    expect(note).toHaveBeenCalledExactlyOnceWith('https://held.eth/', { kind: 'sign-in' })
  })

  it('leaves a name the sign-in does not hold to the questions it always asks', async () => {
    const ask = vi.fn(async () => 'PROXY proxy.test:3128')
    const note = vi.fn()
    const handler = verifierNameGuard({ followsSystem: () => true, signedIn: () => false, ask, allowsPlain: none, note })
    expect(await handler(details('https://other.eth/', 'mainFrame', 32), {})).toEqual({ cancel: true })
    expect(loadRefusals.claims(32, 'https://other.eth/')).toBe('would-see')
  })

  it('leaves a session on a tunnel alone, and still says a plain request opens only over https', async () => {
    const tunnelled = verifierNameGuard({ followsSystem: () => false, signedIn: () => true, ask: async () => 'DIRECT', allowsPlain: none, note: vi.fn() })
    const current = { redirectURL: 'https://elsewhere.test/' }
    expect(await tunnelled(details('https://held.eth/'), current)).toBe(current)
    const plain = verifierNameGuard({ followsSystem: () => true, signedIn: () => true, ask: async () => 'DIRECT', allowsPlain: none, note: vi.fn() })
    expect(await plain(details('http://held.eth/', 'mainFrame', 33), {})).toEqual({ cancel: true })
    expect(loadRefusals.claims(33, 'http://held.eth/')).toBe('plain')
  })

  it('is what guardOfSession builds from the hold it is given', () => {
    const guard = guardOfSession({ resolveProxy: async () => 'DIRECT' }, () => undefined, undefined, (url) => url.includes('held'))
    expect(guard.signedIn?.('https://held.eth/')).toBe(true)
    expect(guard.signedIn?.('https://free.eth/')).toBe(false)
    expect(guardOfSession({ resolveProxy: async () => 'DIRECT' }, () => undefined).signedIn).toBeUndefined()
  })

  it('words the sign-in the way the sheet says it', () => {
    expect(PROXY_NEEDS_SIGN_IN).toBe('This network\'s proxy needs a sign-in Orivon cannot pass on, so names your integrations serve cannot open on it.')
  })

  it('writes a line for the refusal that names no host', () => {
    const note = createRefusalNotes({ now: () => 0 })
    const line = note('https://secret.eth/', { kind: 'sign-in' })
    expect(line).toContain('sign-in')
    expect(line).not.toContain('secret')
  })
})

describe('a name asked for while nothing can be told of the settings', () => {
  const details = { url: 'https://vitalik.eth/', resourceType: 'mainFrame', webContentsId: 71 }
  const FRONT = 'PROXY 127.0.0.1:4321'
  beforeEach(() => { setNameFrontAnswer(() => FRONT) })
  afterEach(() => { setNameFrontAnswer(undefined) })

  function waiting (end: { code: boolean }): { guard: VerifierNameGuard, asked: string[], finish: () => void, notes: unknown[] } {
    const asked: string[] = []
    const notes: unknown[] = []
    let told = false
    let finish: () => void = () => {}
    const finding = new Promise<void>((resolve) => { finish = () => { told = true; resolve() } })
    const guard: VerifierNameGuard = {
      followsSystem: () => true,
      runsSystemCode: () => !told || end.code,
      untold: () => !told,
      finding: async () => await finding,
      ask: async (url) => { asked.push(url); return FRONT },
      note: (_url, refusal) => { notes.push(refusal) }
    }
    return { guard, asked, finish: () => { finish() }, notes }
  }

  it('waits, neither sent nor refused, and goes once the finding says no code runs', async () => {
    const { guard, asked, finish } = waiting({ code: false })
    let answered: unknown
    const request = verifierNameGuard(guard)(details, {}).then((response) => { answered = response })
    await new Promise((resolve) => { setTimeout(resolve, 10) })
    expect(answered).toBeUndefined()
    expect(asked).toEqual([])
    finish()
    await request
    expect(answered).toEqual({})
    expect(asked).toEqual(['https://vitalik.eth/'])
  })

  it('is refused without being asked where the finding says code may run', async () => {
    const { guard, asked, finish, notes } = waiting({ code: true })
    const request = verifierNameGuard(guard)(details, {})
    finish()
    expect(await request).toEqual({ cancel: true })
    expect(asked).toEqual([])
    expect(notes).toEqual([{ kind: 'unasked' }])
  })

  it('is refused, to be loaded again later, where the wait ends with nothing told', async () => {
    const asked: string[] = []
    const notes: unknown[] = []
    const guard: VerifierNameGuard = { followsSystem: () => true, runsSystemCode: () => true, untold: () => true, finding: async () => {}, ask: async (url) => { asked.push(url); return 'DIRECT' }, note: (_url, refusal) => { notes.push(refusal) } }
    expect(await verifierNameGuard(guard)(details, {})).toEqual({ cancel: true })
    expect(asked).toEqual([])
    expect(notes).toEqual([{ kind: 'unasked', later: true }])
  })
})

describe('plain http for the host of a written name', () => {
  const HOST = 'alice--place.ox'
  const FRONT = 'PROXY 127.0.0.1:4801'
  beforeEach(() => {
    NAME_FORMS.set([{ namespace: '.ox', sign: '@', places: ['between'], row: 'r', by: 'b' }])
    setNameFrontAnswer(() => FRONT)
  })
  afterEach(() => { NAME_FORMS.set([]); setNameFrontAnswer(undefined) })

  async function ask (url: string, answer: string, extra: Partial<VerifierNameGuard> = {}): Promise<{ sent: boolean, asked: string[], kinds: string[] }> {
    const asked: string[] = []
    const kinds: string[] = []
    const guard = verifierNameGuard({ followsSystem: () => true, ask: async (at) => { asked.push(at); return answer }, note: (_url, refusal) => { kinds.push(refusal.kind) }, ...extra })
    const response = await guard({ url, resourceType: 'subFrame' }, {})
    return { sent: response.cancel !== true, asked, kinds }
  }

  it('is sent to a listener of Orivon\'s own, once asked', async () => {
    expect(await ask(`http://${HOST}/x`, FRONT)).toEqual({ sent: true, asked: [`http://${HOST}/x`], kinds: [] })
  })

  it.each([['PROXY 10.0.0.1:8080', 'would-see'], ['DIRECT', 'unsure'], [`${FRONT}; DIRECT`, 'would-see']])('is never sent when the session answers %s', async (answer, kind) => {
    expect(await ask(`http://${HOST}/`, answer)).toMatchObject({ sent: false, kinds: [kind] })
  })

  it('is not put to a session that would run the system\'s own script, which is shown the whole URL', async () => {
    expect(await ask(`http://${HOST}/secret`, FRONT, { runsSystemCode: () => true })).toEqual({ sent: false, asked: [], kinds: ['unasked'] })
  })

  it.each([`ws://${HOST}/`, `http://${HOST}./`, 'http://other.ox/', 'http://name.eth/'])('still refuses %s outright', async (url) => {
    expect(await ask(url, FRONT)).toMatchObject({ sent: false, asked: [], kinds: ['plain'] })
  })
})
