import { afterEach, describe, expect, it, vi } from 'vitest'
import { defaultTunnelChoices, defaultTunnelProblem, installedTunnelNote, tunnels } from '../settings/sections/tunnels.js'
import { drawnTunnels, pageOf, stateWords } from '../settings/sections/route-tunnels.js'
import { toggleState } from '../settings/rows.js'
import { RoutePart } from '../settings/route-part.js'
import type { Tunnel } from '../settings/route-part.js'
import { SettingsState } from '../settings/state.js'
import { ownRequestsWords } from '../shared/tunnel-words.js'
import type { Control, Row } from '../settings/model.js'
import type { OrivonInternal } from '../shared/bridge.js'

const tunnel = (key: string, over: Partial<Tunnel> = {}): Tunnel => ({ key, name: key, row: `row-${key}`, installed: false, isDefault: false, state: 'idle', connections: 0, ...over })
/** A tunnel whose row is gone, as main lists one. */
const gone = (over: Partial<Tunnel> = {}): Tunnel => { const { row: _row, ...rest } = tunnel('t-gone', { name: 'A tunnel that was removed', state: 'missing', ...over }); return rest }
const OWN = tunnel('socks5', { name: 'Your own SOCKS5 address' })
const TOR = tunnel('t-tor', { name: 'Tor', from: 'https://tor.example', installed: true })
const VPN = tunnel('t-vpn', { name: 'VPN', from: 'https://vpn.example', installed: true })

interface Page { tunnels?: Tunnel[], kind?: string, proxy?: string }

async function loaded (page: Page = {}): Promise<{ state: SettingsState, set: ReturnType<typeof vi.fn> }> {
  const request = vi.fn(async (domain: string, command?: { type?: string }) => {
    if (domain === 'settings') {
      return { descriptions: [], values: { 'network.route.kind': page.kind ?? 'socks5', 'network.route.proxy': page.proxy ?? '', 'network.tunnel.everywhere': false }, atStart: {}, held: [] }
    }
    if (domain === 'route') return command?.type === 'list' ? { rows: [] } : { tunnels: page.tunnels ?? [] }
    if (domain === 'profiles') return { profiles: [], isPrivate: false }
    return {}
  })
  const state = new SettingsState({ request, onEvent: () => () => {} } as unknown as OrivonInternal, [{ name: 'route', create: (bridge, notify) => new RoutePart(bridge, notify) }])
  await state.load()
  const set = vi.spyOn(state, 'set').mockResolvedValue(null)
  return { state, set }
}

const row = (id: string): Row => tunnels.rows.find((candidate) => candidate.id === id) as Row
const choice = (): Extract<Control, { type: 'choice' }> => row('route-kind').control as Extract<Control, { type: 'choice' }>

describe('the default tunnel of Settings, Tunnels', () => {
  it('offers every tunnel that is there and on, each named with the site it came from, and none that is off or gone', async () => {
    const { state } = await loaded({ tunnels: [{ ...OWN, isDefault: true }, TOR, VPN, tunnel('t-off', { state: 'off' }), gone()] })
    expect(defaultTunnelChoices(state)).toEqual([
      { value: 'socks5', label: 'Your own SOCKS5 address' },
      { value: 't-tor', label: 'Tor · from https://tor.example' },
      { value: 't-vpn', label: 'VPN · from https://vpn.example' }
    ])
  })

  it('shows the default the setting names even when it is gone, so the choice says what is set', async () => {
    const { state } = await loaded({ kind: 't-gone', tunnels: [gone({ isDefault: true }), OWN] })
    expect(defaultTunnelChoices(state)[0]).toEqual({ value: 't-gone', label: 'A tunnel that was removed' })
  })

  it('does not save the choice of an installed tunnel when it is made: it says first that Orivon\'s own requests depend on it', async () => {
    const { state } = await loaded({ tunnels: [{ ...OWN, isDefault: true }, TOR] })
    expect(await choice().intercept?.('socks5', state), 'every other choice is saved as made').toBe(false)
    expect(await choice().intercept?.('t-tor', state)).toBe(true)
    expect(state.part<RoutePart>('route').confirming).toBe('t-tor')
    expect(ownRequestsWords('Tor')).toContain('Orivon\'s own requests depend on Tor')
    expect(ownRequestsWords('Tor')).toContain('the list that can switch integrations off')
    expect(ownRequestsWords('Tor')).toContain('no other tunnel and no direct connection')
  })

  it('has no question once the tunnel is gone, and cancelling it saves nothing', async () => {
    const { state, set } = await loaded({ tunnels: [TOR] })
    const route = state.part<RoutePart>('route')
    await choice().intercept?.('t-tor', state)
    route.answerInstalled()
    expect(route.confirming).toBeNull()
    expect(set).not.toHaveBeenCalled()
    route.askInstalled('t-tor')
    route.tunnels = []
    expect(installedTunnelNote(state), 'a question about a tunnel that is not there').toBeNull()
  })

  it('lets the browser-wide switch be turned on with an installed default and no proxy address set', async () => {
    const { state } = await loaded({ kind: 't-tor', tunnels: [{ ...TOR, isDefault: true }] })
    const everywhere = row('route-everywhere').control as Extract<Control, { type: 'toggle' }>
    expect(toggleState(everywhere, state).disabled).toBe(false)
    const proxied = await loaded({ kind: 'socks5' })
    expect(toggleState(everywhere, proxied.state).disabled, 'the proxy without an address still cannot carry the browser').toBe(true)
  })
})

describe('the list of tunnels', () => {
  it('draws each tunnel that is on, and the default one whatever its state', () => {
    expect(drawnTunnels([tunnel('a'), tunnel('b', { state: 'off' }), tunnel('c', { state: 'off', isDefault: true })]).map((each) => each.key)).toEqual(['a', 'c'])
  })

  it('says each state, with why when main says', () => {
    expect(stateWords(TOR)).toBe('Ready to use')
    expect(stateWords({ ...TOR, state: 'failing', reason: 'the tunnel\'s code failed' })).toBe('Failing: the tunnel\'s code failed')
    expect(stateWords({ ...OWN, state: 'no-address' })).toBe('No address set')
  })

  it('links to the page of the tunnel\'s row in Integrations', () => {
    expect(pageOf('https://tor.example#relay')).toBe('orivon://settings/integrations/entry/https%3A%2F%2Ftor.example%23relay')
  })
})

describe('the notice under the default tunnel', () => {
  afterEach(() => { vi.unstubAllGlobals() })

  class Fake {
    readonly children: unknown[] = []
    textContent = ''
    constructor (readonly tag: string) {}
    append (...nodes: unknown[]): void { this.children.push(...nodes) }
  }
  const stubDocument = (): void => { vi.stubGlobal('document', { createElement: (tag: string) => new Fake(tag), createTextNode: (text: string) => text }) }
  const textOf = (note: unknown): string => (note as Fake).textContent

  it('names a default that is failing, off or gone, says nothing goes another way, and says nothing while it works', async () => {
    const problem = async (over: Partial<Tunnel>): Promise<string | null> => defaultTunnelProblem((await loaded({ kind: 't-tor', tunnels: [{ ...TOR, isDefault: true, ...over }] })).state)
    expect(await problem({ state: 'failing', reason: 'the tunnel\'s code failed' })).toBe('Tor is failing: the tunnel\'s code failed. Connections that go through it do not open until it carries one again.')
    expect(await problem({ state: 'off' })).toContain('Tor is switched off. Nothing that goes through your default tunnel connects, and nothing goes another way.')
    expect(await problem({ state: 'missing' })).toContain('Tor is not available.')
    expect(await problem({})).toBeNull()
  })

  it('says under the browser-wide switch, before it is pressed, what an installed default makes Orivon\'s own requests depend on', async () => {
    stubDocument()
    const { state } = await loaded({ kind: 't-tor', tunnels: [{ ...TOR, isDefault: true }] })
    expect(textOf(row('route-everywhere').below?.(state))).toBe(ownRequestsWords('Tor'))
    expect(row('route-everywhere').below?.((await loaded({ tunnels: [{ ...OWN, isDefault: true }, TOR] })).state), 'the default is not an installed one').toBeNull()
  })

  it('gives way to the question before an installed tunnel is made the default', async () => {
    stubDocument()
    const { state } = await loaded({ tunnels: [{ ...TOR, isDefault: true, state: 'failing' }, VPN] })
    await choice().intercept?.('t-vpn', state)
    const asking = row('route-kind').below?.(state) as unknown as Fake
    expect(textOf(asking.children[0])).toBe(ownRequestsWords('VPN'))
  })
})
