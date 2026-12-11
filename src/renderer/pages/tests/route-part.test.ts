import { describe, expect, it, vi } from 'vitest'
import type { OrivonInternal } from '../shared/bridge.js'
import { nymStateOf, RoutePart, tunnelRowWords } from '../settings/route-part.js'
import type { TunnelRowView } from '../settings/route-part.js'
import { proxyTestWords, resultOf } from '../shared/proxy-words.js'

function part (reply: unknown | (() => Promise<unknown>)): { part: RoutePart, request: ReturnType<typeof vi.fn>, notify: ReturnType<typeof vi.fn> } {
  const request = vi.fn(async () => typeof reply === 'function' ? await (reply as () => Promise<unknown>)() : reply)
  const notify = vi.fn()
  return { part: new RoutePart({ request } as unknown as OrivonInternal, notify), request, notify }
}

describe('RoutePart', () => {
  it('asks main to test the saved proxy, naming no address of its own, and keeps the answer with the address it was for', async () => {
    const { part: route, request, notify } = part({ ok: true, authentication: 'none' })

    await route.test('127.0.0.1:9050', 'socks5')

    expect(request).toHaveBeenCalledWith('route', { type: 'test', kind: 'socks5' })
    expect(route.last).toEqual({ kind: 'socks5', subject: '127.0.0.1:9050', result: { ok: true, authentication: 'none' } })
    expect(route.busy).toBe(false)
    expect(notify).toHaveBeenCalledTimes(2)
  })

  it('is busy while main has not answered, and ignores a second press', async () => {
    let answer: (value: unknown) => void = () => {}
    const { part: route, request } = part(async () => await new Promise((resolve) => { answer = resolve }))

    const first = route.test('127.0.0.1:9050', 'socks5')
    expect(route.busy).toBe(true)
    expect(route.testing).toBe('socks5')
    await route.test('127.0.0.1:9050', 'socks5')
    expect(request).toHaveBeenCalledTimes(1)
    answer({ ok: false, reason: 'silent' })
    await first

    expect(route.busy).toBe(false)
    expect(route.testing).toBeNull()
    expect(route.last?.result).toEqual({ ok: false, reason: 'silent' })
  })

  it('asks Nym to be tested by name, and keeps its answer apart from the proxy\'s', async () => {
    const { part: route, request } = part({ nym: true, ok: true, ms: 1200 })
    await route.test('nym', 'nym')
    expect(request).toHaveBeenCalledWith('route', { type: 'test', kind: 'nym' })
    expect(route.last).toEqual({ kind: 'nym', subject: 'nym', result: { nym: true, ok: true, ms: 1200 } })
  })

  it('reads a failed request, or an answer it does not know, as nothing answering', async () => {
    const failing = part(async () => { throw new Error('closed') })
    await failing.part.test('x:1', 'socks5')
    expect(failing.part.last?.result).toEqual({ ok: false, reason: 'unreachable' })
    expect(resultOf(undefined)).toEqual({ ok: false, reason: 'unreachable' })
    expect(resultOf({ ok: true })).toEqual({ ok: false, reason: 'unreachable' })
    expect(resultOf({ ok: false, reason: 'because' })).toEqual({ ok: false, reason: 'unreachable' })
  })
})

describe('proxyTestWords', () => {
  it('says what was found, in words about the proxy', () => {
    expect(proxyTestWords({ ok: true, authentication: 'none' })).toBe('The tunnel answered.')
    // A proxy that takes a sign-in is ready: the words must not read as something the person has to do.
    expect(proxyTestWords({ ok: true, authentication: 'password' })).toBe('The tunnel answered. Orivon signs in to it for you, with a different name for each site.')
    for (const reason of ['no-proxy', 'unreachable', 'silent', 'not-socks5', 'refused'] as const) {
      expect(proxyTestWords({ ok: false, reason }).length, reason).toBeGreaterThan(10)
    }
  })
})

describe('Nym in the tunnel part', () => {
  it('reads a Nym test answer, and a reason it does not know as a connection that failed', () => {
    expect(resultOf({ nym: true, ok: true, ms: 4200 })).toEqual({ nym: true, ok: true, ms: 4200 })
    expect(resultOf({ nym: true, ok: false, reason: 'unavailable', detail: 'not in this build' })).toEqual({ nym: true, ok: false, reason: 'unavailable', detail: 'not in this build' })
    expect(resultOf({ nym: true, ok: false, reason: 'because' })).toEqual({ nym: true, ok: false, reason: 'failed', detail: '' })
    expect(resultOf({ nym: true, ok: true, ms: 'slow' })).toEqual({ nym: true, ok: false, reason: 'failed', detail: '' })
  })

  it('loads what Nym is doing, follows main\'s pushes, and reads anything else as not started', async () => {
    const { part: route, request, notify } = part({ nym: { state: 'connecting' } })
    await route.load()
    expect(request).toHaveBeenCalledWith('route', { type: 'status' })
    expect(route.nym).toEqual({ state: 'connecting' })
    expect(route.rows, 'the list of sites and apps is read in the same load').toEqual([])
    notify.mockClear()
    expect(route.handle('nym.changed', { nym: { state: 'unavailable', cause: 'not-in-build', reason: 'missing' } })).toBe(true)
    expect(route.nym).toEqual({ state: 'unavailable', cause: 'not-in-build', reason: 'missing' })
    expect(notify).toHaveBeenCalledTimes(1)
    expect(route.handle('apps.changed', undefined)).toBe(false)
    expect(nymStateOf({ state: 'sleepy' })).toEqual({ state: 'off' })
    expect(nymStateOf(null)).toEqual({ state: 'off' })
  })
})

describe('a reload main pushed', () => {
  const settle = async (): Promise<void> => { await new Promise((resolve) => { setTimeout(resolve, 0) }) }
  const site: TunnelRowView = { origin: 'https://news.example', kind: 'site', entry: 'nym', state: 'ok', profile: 'nym', apart: true, apartIn: ['nym'] }

  it('draws nothing when it finds what the page already shows, and draws a change', async () => {
    let answer: unknown = { rows: [site], nym: { state: 'ready' } }
    const { part: route, request, notify } = part(async () => answer)
    await route.load()
    notify.mockClear()
    request.mockClear()

    expect(route.handle('route.changed', undefined)).toBe(true)
    await settle()
    expect(request, 'it read the list and the status again').toHaveBeenCalledTimes(2)
    expect(notify, 'a health tick that changes nothing shown').not.toHaveBeenCalled()

    answer = { rows: [site], nym: { state: 'failed', reason: 'down' } }
    route.handle('route.changed', undefined)
    await settle()
    expect(notify, 'what Nym is doing changed').toHaveBeenCalledTimes(1)

    notify.mockClear()
    answer = { rows: [], nym: { state: 'failed', reason: 'down' } }
    route.handle('route.changed', undefined)
    await settle()
    expect(notify, 'a site left the list').toHaveBeenCalledTimes(1)

    // Nym's own push moved what the page holds, so the next answer is drawn even when it is the one before.
    notify.mockClear()
    route.handle('nym.changed', { nym: { state: 'ready' } })
    expect(notify).toHaveBeenCalledTimes(1)
    notify.mockClear()
    route.handle('route.changed', undefined)
    await settle()
    expect(route.nym).toEqual({ state: 'failed', reason: 'down' })
    expect(notify).toHaveBeenCalledTimes(1)
  })

  it('still draws a load the page or a press asked for, whatever it finds', async () => {
    const { part: route, notify } = part({ rows: [site], nym: { state: 'ready' } })
    await route.load()
    await route.load()
    expect(notify).toHaveBeenCalledTimes(2)
    notify.mockClear()

    const asked = route.load()
    route.handle('route.changed', undefined)
    await asked
    await settle()
    expect(notify, 'a push folded into a load the page asked for does not take that draw away').toHaveBeenCalledTimes(1)
  })
})

describe('what Settings says of a site that chose the installed tunnel', () => {
  const site = (patch: Partial<TunnelRowView> = {}): TunnelRowView => ({ origin: 'https://news.example', kind: 'site', entry: 'integration', state: 'idle', profile: 'integration', apart: true, apartIn: ['integration'], ...patch })

  it('names the tunnel that is active and the profile the site lives in', () => {
    expect(tunnelRowWords(site(), { name: 'Tor', origin: 'https://tor.example' })).toBe('Through Tor: this site\'s traffic goes through it. It lives in your installed tunnel profile.')
  })

  it('says the site goes through the built-in tunnel until the person chooses again, while none is active', () => {
    expect(tunnelRowWords(site(), null, 'nym')).toBe('It chose the tunnel you installed, which is not there, so this site\'s traffic goes through Nym until you choose again. It lives in your installed tunnel profile.')
    expect(tunnelRowWords(site({ kind: 'app', profile: undefined, apartIn: [] }), null, 'socks5')).toContain('goes through your proxy until you choose again')
  })

  it('learns the tunnel and the move from the status main sends, and forgets them when main stops sending them', async () => {
    const { part: route } = part({ rows: [], nym: { state: 'off' }, thirdParty: { name: 'Tor', origin: 'https://tor.example' }, removed: { name: 'Tor', builtIn: 'nym' } })
    await route.load()
    expect(route.thirdParty).toEqual({ name: 'Tor', origin: 'https://tor.example' })
    expect(route.removed).toEqual({ name: 'Tor', builtIn: 'nym' })
    const gone = part({ rows: [], nym: { state: 'off' } })
    gone.part.thirdParty = { name: 'Tor', origin: 'https://tor.example' }
    await gone.part.load()
    expect(gone.part.thirdParty).toBeNull()
  })

  it('drops the question about a tunnel when the tunnel is gone', async () => {
    const { part: route } = part({ rows: [], nym: { state: 'off' } })
    route.askThirdParty()
    await route.load()
    expect(route.confirming).toBe(false)
  })
})
