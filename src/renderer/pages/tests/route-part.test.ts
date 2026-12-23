import { describe, expect, it, vi } from 'vitest'
import type { OrivonInternal } from '../shared/bridge.js'
import { RoutePart, tunnelRowWords, tunnelsOf } from '../settings/route-part.js'
import type { Tunnel, TunnelRowView } from '../settings/route-part.js'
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
    expect(route.last).toEqual({ key: 'socks5', subject: '127.0.0.1:9050', result: { ok: true, authentication: 'none' } })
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

  it('asks a tunnel to be tested by its key, and keeps its answer apart from the proxy\'s', async () => {
    const { part: route, request } = part({ tunnel: true, ok: true })
    await route.test('nym', 'nym')
    expect(request).toHaveBeenCalledWith('route', { type: 'test', kind: 'nym' })
    expect(route.last).toEqual({ key: 'nym', subject: 'nym', result: { tunnel: true, ok: true } })
  })

  it('keeps what an installed tunnel\'s test found as whether it carried a connection', async () => {
    const { part: route, request } = part({ tunnel: true, ok: false })
    await route.test('t-0123', 't-0123')
    expect(request).toHaveBeenCalledWith('route', { type: 'test', kind: 't-0123' })
    expect(route.last?.result).toEqual({ tunnel: true, ok: false })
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
  it('reads the answer of a tunnel\'s test in the tunnel menu, and one it does not know as a connection that failed', () => {
    expect(resultOf({ tunnel: 'Nym mixnet', ok: true, ms: 4200 })).toEqual({ tunnel: 'Nym mixnet', ok: true, ms: 4200 })
    expect(resultOf({ tunnel: 'Nym mixnet', ok: false, detail: 'It cannot be started here.' })).toEqual({ tunnel: 'Nym mixnet', ok: false, detail: 'It cannot be started here.' })
    expect(resultOf({ tunnel: 'Nym mixnet', ok: false, reason: 'because' })).toEqual({ tunnel: 'Nym mixnet', ok: false, detail: '' })
    expect(resultOf({ tunnel: 'Nym mixnet', ok: true, ms: 'slow' })).toEqual({ tunnel: 'Nym mixnet', ok: false, detail: '' })
  })

})

describe('the tunnels main sends', () => {
  it('are kept as they are, and an entry that is not a tunnel is left out', async () => {
    const tor = { key: 't-1', name: 'Tor', state: 'ready', installed: true, isDefault: false, connections: 2, row: 'r', from: 'https://tor.example', extra: 'no' }
    expect(tunnelsOf([tor, { key: 'x', name: 'y', state: 'sleepy' }, null, 7])).toEqual([{ key: 't-1', name: 'Tor', state: 'ready', installed: true, isDefault: false, connections: 2, row: 'r', from: 'https://tor.example' }])
    expect(tunnelsOf(undefined)).toEqual([])
    const { part: route, request } = part({ rows: [], tunnels: [tor] })
    await route.load()
    expect(request).toHaveBeenCalledWith('route', { type: 'status' })
    expect(route.tunnels.map((tunnel) => tunnel.name)).toEqual(['Tor'])
    expect(route.rows, 'the list of sites and apps is read in the same load').toEqual([])
    expect(route.handle('apps.changed')).toBe(false)
  })

  it('drops the question about a tunnel when the tunnel is gone', async () => {
    const { part: route } = part({ rows: [], tunnels: [] })
    route.askInstalled('t-1')
    await route.load()
    expect(route.confirming).toBeNull()
  })
})

describe('a reload main pushed', () => {
  const settle = async (): Promise<void> => { await new Promise((resolve) => { setTimeout(resolve, 0) }) }
  const site: TunnelRowView = { origin: 'https://news.example', kind: 'site', entry: 'nym', state: 'ok', profile: 'nym', apart: true, apartIn: ['nym'] }
  const ready = { key: 'nym', name: 'Nym', state: 'ready' }
  const failed = { key: 'nym', name: 'Nym', state: 'failing', reason: 'down' }

  it('draws nothing when it finds what the page already shows, and draws a change', async () => {
    let answer: unknown = { rows: [site], tunnels: [ready] }
    const { part: route, request, notify } = part(async () => answer)
    await route.load()
    notify.mockClear()
    request.mockClear()

    expect(route.handle('route.changed', undefined)).toBe(true)
    await settle()
    expect(request, 'it read the list and the status again').toHaveBeenCalledTimes(2)
    expect(notify, 'a health tick that changes nothing shown').not.toHaveBeenCalled()

    answer = { rows: [site], tunnels: [failed] }
    route.handle('route.changed', undefined)
    await settle()
    expect(notify, 'a tunnel\'s state changed').toHaveBeenCalledTimes(1)

    notify.mockClear()
    answer = { rows: [], tunnels: [failed] }
    route.handle('route.changed', undefined)
    await settle()
    expect(notify, 'a site left the list').toHaveBeenCalledTimes(1)

  })

  it('still draws a load the page or a press asked for, whatever it finds', async () => {
    const { part: route, notify } = part({ rows: [site], tunnels: [ready] })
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

describe('what Settings says of a site that chose a tunnel', () => {
  const tor: Tunnel = { key: 't-1', name: 'Tor', row: 'r', installed: true, isDefault: false, state: 'idle', connections: 0 }
  const site = (patch: Partial<TunnelRowView> = {}): TunnelRowView => ({ origin: 'https://news.example', kind: 'site', entry: 't-1', state: 'idle', profile: 't-1', apart: true, apartIn: ['t-1'], ...patch })

  it('names the tunnel and the profile the site lives in', () => {
    expect(tunnelRowWords(site(), [tor])).toBe('Through Tor: this site\'s traffic goes through it. It lives in your Tor profile.')
    expect(tunnelRowWords(site({ entry: 'socks5', profile: 'socks5', state: 'no-proxy' }), [])).toBe('Through your proxy, but no address is set for it, so this site\'s traffic is stopped. It lives in your proxy profile.')
  })

  it('says a site whose tunnel is off or gone is stopped, names it, and says where to pick another', () => {
    expect(tunnelRowWords(site(), [{ ...tor, state: 'off' }])).toBe('Through Tor, but it is switched off, so this site\'s traffic is stopped. Choose another from the tunnel button in the address bar. It lives in your Tor profile.')
    const gone = tunnelRowWords(site(), [])
    expect(gone).toContain('Through a tunnel that was removed, but it is not there, so this site\'s traffic is stopped.')
    expect(gone).not.toContain('goes through')
  })

  it('names what a site keeps storage in while it follows the browser', () => {
    expect(tunnelRowWords(site({ entry: undefined, apartIn: ['t-1', 'direct'] }), [tor])).toBe('This site follows your browser\'s tunnel setting. What it stored in your Tor and direct profile is kept.')
  })
})
