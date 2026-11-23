import { afterEach, describe, expect, it, vi } from 'vitest'
import { defaultTunnelChoices, failingTunnelNote, installedTunnelNote, switchedOnTunnelNote, tunnels } from '../settings/sections/tunnels.js'
import { toggleState } from '../settings/rows.js'
import { RoutePart } from '../settings/route-part.js'
import { SettingsState } from '../settings/state.js'
import { failingReasonOf, failingTunnelWords, ownRequestsWords, removedOf, removedTunnelWords, switchedOnTunnelWords, thirdPartyOf } from '../shared/tunnel-words.js'
import type { Control, Row } from '../settings/model.js'
import type { OrivonInternal } from '../shared/bridge.js'

const TOR = { name: 'Tor', origin: 'https://tor.example' }

interface Page { rows?: unknown[], status?: Record<string, unknown>, kind?: string, proxy?: string }

async function loaded (page: Page = {}): Promise<{ state: SettingsState, set: ReturnType<typeof vi.fn> }> {
  const request = vi.fn(async (domain: string, command?: { type?: string }) => {
    if (domain === 'settings') {
      return { descriptions: [{ key: 'network.route.kind', kind: 'enum', options: ['nym', 'socks5', 'integration'], default: 'nym', labels: { nym: 'Nym (built in)', socks5: 'Your own SOCKS5 address', integration: 'A tunnel you installed' } }], values: { 'network.route.kind': page.kind ?? 'nym', 'network.route.proxy': page.proxy ?? '', 'network.tunnel.everywhere': false }, atStart: {}, held: [] }
    }
    if (domain === 'route') return command?.type === 'list' ? { rows: page.rows ?? [] } : { nym: { state: 'off' }, ...page.status }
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
  it('offers Nym and the proxy alone while no tunnel is installed and active, whatever the schema lists', async () => {
    const { state } = await loaded()
    expect(defaultTunnelChoices(state)).toEqual([{ value: 'nym', label: 'Nym (built in)' }, { value: 'socks5', label: 'Your own SOCKS5 address' }])
  })

  it('offers the active one as a third choice, named as it named itself with the site it came from', async () => {
    const { state } = await loaded({ status: { thirdParty: TOR } })
    expect(defaultTunnelChoices(state).map((option) => option.value)).toEqual(['nym', 'socks5', 'integration'])
    expect(defaultTunnelChoices(state)[2]?.label).toBe('Tor · from https://tor.example')
  })

  it('reads a description of the tunnel that is not one as no tunnel', () => {
    expect(thirdPartyOf({ name: '', origin: 'https://tor.example' })).toBeNull()
    expect(thirdPartyOf({ name: 'Tor' })).toBeNull()
    expect(thirdPartyOf(undefined)).toBeNull()
    expect(removedOf({ name: 'Tor', builtIn: 'integration' })).toBeNull()
    expect(removedOf({ name: 'Tor', builtIn: 'nym', stillInstalled: true })).toEqual({ name: 'Tor', builtIn: 'nym', stillInstalled: true })
  })

  it('does not save the choice of the installed tunnel when it is made: it says first that Orivon\'s own requests depend on it', async () => {
    const { state } = await loaded({ status: { thirdParty: TOR } })
    const route = state.part<RoutePart>('route')
    expect(await choice().intercept?.('nym', state), 'every other choice is saved as made').toBe(false)
    expect(await choice().intercept?.('integration', state)).toBe(true)
    expect(route.confirming).toBe(true)
    expect(ownRequestsWords('Tor')).toContain('Orivon\'s own requests depend on Tor')
    expect(ownRequestsWords('Tor')).toContain('the list that can switch integrations off')
    expect(ownRequestsWords('Tor')).toContain('no other tunnel and no direct connection')
  })

  it('has no question once the tunnel is gone, and cancelling it saves nothing', async () => {
    const { state, set } = await loaded({ status: { thirdParty: TOR } })
    const route = state.part<RoutePart>('route')
    await choice().intercept?.('integration', state)
    route.answerThirdParty()
    expect(route.confirming).toBe(false)
    expect(set).not.toHaveBeenCalled()
    route.askThirdParty()
    route.thirdParty = null
    expect(installedTunnelNote(state), 'a question about a tunnel that is not there').toBeNull()
    expect(await choice().intercept?.('integration', state), 'and nothing to ask about').toBe(false)
  })

  it('lets the browser-wide switch be turned on with the installed tunnel as the default and no proxy address set', async () => {
    const { state } = await loaded({ kind: 'integration', proxy: '' })
    const everywhere = row('route-everywhere').control as Extract<Control, { type: 'toggle' }>
    expect(toggleState(everywhere, state).disabled).toBe(false)
    const proxied = await loaded({ kind: 'socks5', proxy: '' })
    expect(toggleState(everywhere, proxied.state).disabled, 'the proxy without an address still cannot carry the browser').toBe(true)
  })
})

describe('what is said when the installed tunnel went away', () => {
  it('names it and the built-in tunnel its sites use now', () => {
    expect(removedTunnelWords({ name: 'Tor', builtIn: 'nym' })).toBe('Tor was removed, so sites use Nym again.')
    expect(removedTunnelWords({ name: 'Tor', builtIn: 'socks5' })).toBe('Tor was removed, so sites use your proxy again.')
    expect(removedTunnelWords({ name: 'Tor', builtIn: 'nym', stillInstalled: true })).toBe('Tor is no longer your tunnel, so sites use Nym again.')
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

  it('stays while the default or a site of the list still chose the tunnel that went away, and goes with the last of them', async () => {
    stubDocument()
    const removed = { name: 'Tor', builtIn: 'nym' }
    expect(textOf(installedTunnelNote((await loaded({ kind: 'integration', status: { removed } })).state))).toBe('Tor was removed, so sites use Nym again.')
    const site = { origin: 'https://news.example', kind: 'site', entry: 'integration', state: 'idle', profile: 'integration', apart: true, apartIn: ['integration'] }
    expect(textOf(installedTunnelNote((await loaded({ rows: [site], status: { removed } })).state))).toBe('Tor was removed, so sites use Nym again.')
    expect(installedTunnelNote((await loaded({ kind: 'nym', status: { removed } })).state), 'nothing chose it any more').toBeNull()
    expect(installedTunnelNote((await loaded({ kind: 'integration' })).state), 'and nothing went away').toBeNull()
  })

  it('says under the browser-wide switch, before it is pressed, what the installed default makes Orivon\'s own requests depend on', async () => {
    stubDocument()
    const { state } = await loaded({ kind: 'integration', status: { thirdParty: TOR } })
    expect(textOf(row('route-everywhere').below?.(state))).toBe(ownRequestsWords('Tor'))
    expect(row('route-everywhere').below?.((await loaded({ kind: 'nym', status: { thirdParty: TOR } })).state), 'the default is not the installed one').toBeNull()
    expect(row('route-everywhere').below?.((await loaded({ kind: 'integration', status: { thirdParty: null } })).state), 'and none is installed').toBeNull()
  })

  it('is not shown while a tunnel is active again', async () => {
    stubDocument()
    const { state } = await loaded({ kind: 'integration', status: { removed: { name: 'Tor', builtIn: 'nym' }, thirdParty: TOR } })
    expect(installedTunnelNote(state)).toBeNull()
  })

  const REASON = 'the tunnel\'s code tried to connect to a local network, and a tunnel reaches public addresses only'

  it('is named with why, under the default tunnel, where the error page of a tab that used it sends the person', async () => {
    stubDocument()
    const { state } = await loaded({ kind: 'integration', status: { thirdParty: TOR, thirdPartyFailing: REASON } })
    expect(textOf(row('route-kind').below?.(state))).toBe(failingTunnelWords('Tor', REASON))
    expect(failingTunnelWords('Tor', REASON)).toContain(`Tor is failing: ${REASON}.`)
  })

  it('says under the default tunnel that an installed tunnel which is switched on but is not the default is offered and carries what is sent through it, not what the default is for, and how to make it the default', async () => {
    stubDocument()
    const { state } = await loaded({ kind: 'nym', status: { thirdParty: TOR } })
    expect(textOf(row('route-kind').below?.(state))).toBe(switchedOnTunnelWords('Tor'))
    expect(switchedOnTunnelWords('Tor')).toContain('Tor is offered in the tunnel button but is not the default tunnel')
    expect(switchedOnTunnelWords('Tor')).toContain('only when you pick it there')
    expect(switchedOnTunnelWords('Tor')).toContain('or press Make default in Integrations > Tunnel')
    expect(switchedOnTunnelNote((await loaded({ kind: 'integration', status: { thirdParty: TOR } })).state), 'once it is the default there is nothing to tell').toBeNull()
    expect(switchedOnTunnelNote((await loaded({ kind: 'nym' })).state), 'and none is switched on').toBeNull()
  })

  it('says both under the default tunnel when the switched-on tunnel is failing, the failure first', async () => {
    stubDocument()
    const { state } = await loaded({ kind: 'socks5', status: { thirdParty: TOR, thirdPartyFailing: REASON } })
    const notes = row('route-kind').below?.(state) as unknown as Fake
    expect(notes.children.map(textOf)).toEqual([failingTunnelWords('Tor', REASON), switchedOnTunnelWords('Tor')])
  })

  it('says nothing while the tunnel works, or when no tunnel is active, or when the reason is not text', async () => {
    stubDocument()
    expect(failingTunnelNote((await loaded({ status: { thirdParty: TOR } })).state)).toBeNull()
    expect(failingTunnelNote((await loaded({ status: { thirdPartyFailing: REASON } })).state), 'a reason for a tunnel that is not there').toBeNull()
    expect(failingTunnelNote((await loaded({ status: { thirdParty: TOR, thirdPartyFailing: 7 } })).state)).toBeNull()
    expect(failingReasonOf('')).toBeNull()
    expect(failingReasonOf(undefined)).toBeNull()
    expect(failingReasonOf(REASON)).toBe(REASON)
  })

  it('gives way to the question before the installed tunnel is made the default', async () => {
    stubDocument()
    const { state } = await loaded({ status: { thirdParty: TOR, thirdPartyFailing: REASON } })
    await choice().intercept?.('integration', state)
    const asking = row('route-kind').below?.(state) as unknown as Fake
    expect(textOf(asking.children[0]), 'the question is the confirmation group, whose first line is the words').toBe(ownRequestsWords('Tor'))
  })
})
