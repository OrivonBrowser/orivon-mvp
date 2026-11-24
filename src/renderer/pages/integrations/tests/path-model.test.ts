import { describe, expect, it } from 'vitest'
import { BROWSER_SCOPE, OTHER_NAMES_KEY } from '../../../../integrations/registry-model.js'
import { NYM_ID, SOCKS5_ID } from '../../../../main/integrations/builtins/tunnels.js'
import { BROWSER_TUNNEL_GROUP, NO_ANSWER_WORDS, NO_TUNNEL_WORDS, OTHER_NAMES_GROUP, exclusivePath, loadingPath, orderedPath, pathOfGroup, searchPath } from '../path-model.js'
import type { PathChip, PathCause } from '../path-model.js'
import type { IntegrationGroup, IntegrationRow, IntegrationType, Snapshot } from '../types.js'

function row (id: string, order: number, type: IntegrationType, key: string, extra: Partial<IntegrationRow> = {}): IntegrationRow {
  return { id, key, type, name: id.toUpperCase(), builtIn: true, state: 'on', order, isDefault: false, health: { status: 'working' }, privateWindows: true, ...extra }
}

function group (type: IntegrationType, key: string, kind: IntegrationGroup['kind'], extra: Partial<IntegrationGroup> = {}): IntegrationGroup {
  return { type, key, kind, keepsDefault: false, heading: key, empty: false, servedBy: [], canGoBack: false, backWords: 'Back to built-in', ...extra }
}

const snapshot = (rows: IntegrationRow[], groups: IntegrationGroup[], extra: Partial<Snapshot> = {}): Snapshot => ({ rows, groups, gaps: [], ...extra })

/** What each chip reads, as one line: the look, then its words and tag. */
const read = (chips: readonly PathChip[]): string[] => chips.map((chip) => [chip.look, [chip.pre, chip.text, chip.post].filter((part) => part !== undefined).join(' '), chip.tag].filter((part) => part !== undefined).join(': '))

describe('the path of a group tried in order', () => {
  const cause: PathCause = { glyph: 'request', pre: 'A site asks for', text: 'BTC_0_1', mono: true }

  it('runs from the cause through every row, in order, to the first row that is on', () => {
    const rows = [row('a', 0, 'network-node', 'BTC_0_1'), row('b', 1, 'network-node', 'BTC_0_1')]
    const path = orderedPath(cause, rows)
    expect(read(path.chips)).toEqual(['cause: A site asks for BTC_0_1', 'first: A', 'step: B', 'answer: answered by A'])
    expect(path.words).toBe('A site asks for BTC_0_1, answered by A.')
    expect(path.chips[0]?.mono).toBe(true)
    expect(path.chips.map((chip) => chip.mark.kind)).toEqual(['glyph', 'row', 'row', 'row'])
  })

  it('dims a row that is off as skipped and lets the next one that is on answer', () => {
    const path = orderedPath(cause, [row('a', 0, 'network-node', 'BTC_0_1', { state: 'off' }), row('b', 1, 'network-node', 'BTC_0_1'), row('c', 2, 'network-node', 'BTC_0_1')])
    expect(read(path.chips)).toEqual(['cause: A site asks for BTC_0_1', 'skipped: A: skipped', 'first: B', 'step: C', 'answer: answered by B'])
    expect(path.chips[1]?.title).toBe('A is off')
  })

  it('lights the arrows the request travels and leaves the rest dim', () => {
    const path = orderedPath(cause, [row('a', 0, 'network-node', 'BTC_0_1', { state: 'off' }), row('b', 1, 'network-node', 'BTC_0_1'), row('c', 2, 'network-node', 'BTC_0_1')])
    expect(path.chips.map((chip) => chip.lit)).toEqual([true, true, false, false, false])
  })

  it('treats a row Orivon turned off as skipped, and says why on its chip', () => {
    const path = orderedPath(cause, [row('a', 0, 'network-node', 'BTC_0_1', { turnedOff: 'revoked' }), row('b', 1, 'network-node', 'BTC_0_1')])
    expect(path.chips[1]).toMatchObject({ look: 'skipped', title: 'A was turned off by Orivon' })
    expect(path.chips.at(-1)?.text).toBe('B')
  })

  it('treats a row whose provider is switched off as skipped, so the next row answers, and says so on its chip', () => {
    const path = orderedPath(cause, [row('a', 0, 'network-node', 'BTC_0_1', { switchedOff: true }), row('b', 1, 'network-node', 'BTC_0_1')])
    expect(read(path.chips)).toEqual(['cause: A site asks for BTC_0_1', 'skipped: A: skipped', 'first: B', 'answer: answered by B'])
    expect(path.chips[1]?.title).toBe('A is switched off')
    expect(path.words).toBe('A site asks for BTC_0_1, answered by B.')
    expect(orderedPath(cause, [row('a', 0, 'network-node', 'BTC_0_1', { switchedOff: true, state: 'off' })]).chips[1]?.title).toBe('A is off')
  })

  it('names a row that asks first, which still answers', () => {
    const path = orderedPath(cause, [row('a', 0, 'network-node', 'BTC_0_1', { state: 'ask' })])
    expect(read(path.chips)).toEqual(['cause: A site asks for BTC_0_1', 'first: A: asks first', 'answer: answered by A'])
  })

  it('says no answer when every row is off, and when the group has none', () => {
    const off = orderedPath(cause, [row('a', 0, 'network-node', 'BTC_0_1', { state: 'off' })])
    expect(read(off.chips)).toEqual(['cause: A site asks for BTC_0_1', 'skipped: A: skipped', `miss: ${NO_ANSWER_WORDS}`])
    expect(off.words).toBe('A site asks for BTC_0_1, no answer.')
    expect(off.chips.map((chip) => chip.lit)).toEqual([true, true, false])
    expect(read(orderedPath(cause, []).chips)).toEqual(['cause: A site asks for BTC_0_1', `miss: ${NO_ANSWER_WORDS}`])
  })

  it('carries the mark a row names, and the icon main vetted for an installed one', () => {
    const path = orderedPath(cause, [row('a', 0, 'network-node', 'BTC_0_1', { icon: 'chainlink' }), row('b', 1, 'network-node', 'BTC_0_1', { builtIn: false, iconUrl: 'data:image/png;base64,AAAA' })])
    expect(path.chips[1]?.mark).toEqual({ kind: 'row', name: 'A', icon: 'chainlink' })
    expect(path.chips[2]?.mark).toEqual({ kind: 'row', name: 'B', iconUrl: 'data:image/png;base64,AAAA' })
  })
})

describe('the path of a group of nodes or of name resolvers', () => {
  it('starts with the code a site asks for, over the rows of the group and then the rows that serve it from another key', () => {
    const rows = [row('a', 0, 'network-node', 'ETH_NET_0_1'), row('served', 0, 'network-node', 'ETH_NET_0_1_READONLY')]
    const own = group('network-node', 'ETH_NET_0_1', 'ordered')
    const serving = group('network-node', 'ETH_NET_0_1_READONLY', 'ordered', { servedBy: [] })
    expect(read(pathOfGroup(snapshot(rows, [own, serving]), own)?.chips ?? [])).toEqual(['cause: A site asks for ETH_NET_0_1', 'first: A', 'answer: answered by A'])
    const withServed = group('network-node', 'ETH_NET_0_1', 'ordered', { servedBy: [{ id: 'served', key: 'ETH_NET_0_1_READONLY' }] })
    expect(read(pathOfGroup(snapshot(rows, [withServed, serving]), withServed)?.chips ?? [])).toEqual(['cause: A site asks for ETH_NET_0_1', 'first: A', 'step: SERVED', 'answer: answered by A'])
  })

  it('names a name resolver group by the names it takes, and the engine row stands where the person put it', () => {
    const rows = [
      row('resolver', 0, 'name-resolution', '.eth', { state: 'off' }),
      row('builtin:chromium', 1, 'name-resolution', '.eth', { name: 'Orivon', engine: true }),
      row('later', 2, 'name-resolution', '.eth')
    ]
    const names = group('name-resolution', '.eth', 'ordered')
    const path = pathOfGroup(snapshot(rows, [names]), names)
    expect(read(path?.chips ?? [])).toEqual(['cause: You open a name ending .eth', 'skipped: RESOLVER: skipped', 'first: Orivon', 'step: LATER', 'answer: answered by Orivon'])
  })

  it('says every other name for the group of the names no other group takes', () => {
    const rows = [row('builtin:chromium', 0, 'name-resolution', '*', { name: 'Orivon', engine: true })]
    const others = group('name-resolution', '*', 'ordered')
    expect(read(pathOfGroup(snapshot(rows, [others]), others)?.chips ?? [])).toEqual(['cause: You open any other name', 'first: Orivon', 'answer: answered by Orivon'])
  })
})

describe('the path of a group with one row chosen', () => {
  const chosen = (type: IntegrationType, key: string, rows: IntegrationRow[], extra: Partial<Snapshot> = {}): string[] => {
    const exclusive = group(type, key, 'exclusive')
    return read(pathOfGroup(snapshot(rows, [exclusive], extra), exclusive)?.chips ?? [])
  }

  it('reads the cause, the row that is on and what it makes happen', () => {
    expect(chosen('crypto', 'BTC_0_1', [row('a', 0, 'crypto', 'BTC_0_1', { state: 'idle' }), row('b', 1, 'crypto', 'BTC_0_1')])).toEqual(['cause: A site asks for BTC_0_1', 'first: B', 'answer: it answers'])
    expect(chosen('dashboard', 'dashboard', [row('a', 0, 'dashboard', 'dashboard')])).toEqual(['cause: You open a new tab', 'first: A', 'answer: the new tab shows it'])
    expect(chosen('protocol', 'web3', [row('a', 0, 'protocol', 'web3')])).toEqual(['cause: You open a web3:// address', 'first: A', 'answer: it serves the pages'])
  })

  it('reads a tunnel for one site', () => {
    expect(chosen('tunnel', 'https://site.example', [row('a', 0, 'tunnel', 'https://site.example')])).toEqual(['cause: You open site.example', 'first: A', 'answer: your traffic goes through it'])
  })

  it('says nothing answers when no row is on, with the words of the type', () => {
    expect(chosen('crypto', 'BTC_0_1', [row('a', 0, 'crypto', 'BTC_0_1', { state: 'idle' })])).toEqual(['cause: A site asks for BTC_0_1', `miss: ${NO_ANSWER_WORDS}`])
    expect(chosen('tunnel', 'https://site.example', [row('a', 0, 'tunnel', 'https://site.example', { state: 'idle' })])).toEqual(['cause: You open site.example', 'miss: no tunnel is on'])
  })

  it('says the AI agents are off when the switch is off, though an agent is chosen', () => {
    const agent = row('agent', 0, 'ai-agent', 'ai-agent')
    expect(chosen('ai-agent', 'ai-agent', [agent], { agentsOn: false })).toEqual(['cause: You ask the AI agent', 'step: AGENT', 'miss: AI agents are off'])
    expect(chosen('ai-agent', 'ai-agent', [agent], { agentsOn: true })).toEqual(['cause: You ask the AI agent', 'first: AGENT', 'answer: it answers'])
    expect(chosen('ai-agent', 'ai-agent', [agent])).toEqual(['cause: You ask the AI agent', 'first: AGENT', 'answer: it answers'])
  })

  it('can be built for a page of its own from the same parts', () => {
    const path = exclusivePath({ glyph: 'request', text: 'You type uniswap' }, row('engine', 0, 'search', 'search'), { done: () => 'it searches' }, snapshot([], []))
    expect(read(path.chips)).toEqual(['cause: You type uniswap', 'first: ENGINE', 'answer: it searches'])
    expect(path.words).toBe('You type uniswap, ENGINE, it searches.')
  })
})

describe('the path of a name opened', () => {
  it('runs through every loader in order, skips one that is off, and ends in the first that is on', () => {
    const path = loadingPath([{ name: 'First', mode: 'off' }, { name: 'Second', mode: 'on', icon: 'ipfs' }, { name: 'Third', mode: 'on' }])
    expect(read(path.chips)).toEqual(['cause: You open a name', 'skipped: First: skipped', 'first: Second', 'step: Third', 'answer: loaded by Second'])
    expect(path.words).toBe('You open a name, loaded by Second.')
    expect(path.chips[4]?.title).toBe('Loaded by Second')
    expect(path.chips[2]?.mark).toEqual({ kind: 'row', name: 'Second', icon: 'ipfs' })
    expect(path.chips.map((chip) => chip.lit)).toEqual([true, true, false, false, false])
  })

  it('names a loader that asks first, which still loads', () => {
    expect(read(loadingPath([{ name: 'Gateways', mode: 'ask' }]).chips)).toEqual(['cause: You open a name', 'first: Gateways: asks first', 'answer: loaded by Gateways'])
  })

  it('says no answer when every loader is off, and when there is none', () => {
    const off = loadingPath([{ name: 'Only', mode: 'off' }])
    expect(read(off.chips)).toEqual(['cause: You open a name', 'skipped: Only: skipped', `miss: ${NO_ANSWER_WORDS}`])
    expect(off.words).toBe('You open a name, no answer.')
    expect(read(loadingPath([]).chips)).toEqual(['cause: You open a name', `miss: ${NO_ANSWER_WORDS}`])
  })
})

describe('the path of an address-bar search', () => {
  const engine = row('engine', 0, 'search', 'search', { icon: 'duckduckgo' })

  it('runs from the word typed through the mode and its engine, whose mark it carries, to the address it opens, every arrow lit but the last', () => {
    const path = searchPath({ mode: 'web2', engine: { kind: 'row', row: engine }, address: 'https://search.example/?q=%s' })
    expect(read(path.chips)).toEqual(['cause: You type uniswap', 'first: Web2', 'step: ENGINE', 'answer: https://search.example/?q=uniswap'])
    expect(path.chips.map((chip) => chip.mark)).toEqual([{ kind: 'glyph', glyph: 'search' }, { kind: 'glyph', glyph: 'web2' }, { kind: 'row', name: 'ENGINE', icon: 'duckduckgo' }, { kind: 'glyph', glyph: 'link' }])
    expect(path.chips.map((chip) => chip.lit)).toEqual([true, true, true, false])
    expect(path.chips[0]?.mono).toBe(true)
    expect(path.chips[3]?.mono).toBe(true)
    expect(path.words).toBe('You type uniswap, searched on the Web2 with ENGINE, which opens https://search.example/?q=uniswap.')
  })

  it('draws the Web3 with its own glyph, and the person\'s own address as a link', () => {
    expect(searchPath({ mode: 'web3', engine: { kind: 'row', row: engine }, address: 'ipfs://x.eth/#/s?q=%s' }).chips[1]?.mark).toEqual({ kind: 'glyph', glyph: 'web3' })
    const own = searchPath({ mode: 'web2', engine: { kind: 'custom' }, address: 'https://s.example/?q=%s' })
    expect(own.chips[2]).toMatchObject({ text: 'Your search address', mark: { kind: 'glyph', glyph: 'link' } })
  })

  it('ends in a miss when the address is not set, with the engine that searches instead when there is one', () => {
    const bare = searchPath({ mode: 'web2', engine: { kind: 'custom' }, address: undefined })
    expect(read(bare.chips).at(-1)).toBe('miss: Not set yet')
    expect(bare.words).toBe('You type uniswap, searched on the Web2 with Your search address, which is not set yet.')
    const instead = searchPath({ mode: 'web2', engine: { kind: 'custom' }, address: undefined, instead: 'ENGINE' })
    expect(read(instead.chips).at(-1)).toBe('miss: Not set yet, so ENGINE is used')
    expect(instead.words).toBe('You type uniswap, searched on the Web2 with Your search address, which is not set yet, so ENGINE is used.')
  })

  it('names the shipped engine that searches while no engine of the mode is on, and ends in a miss when there is none to name', () => {
    const none = searchPath({ mode: 'web3', engine: undefined, address: undefined })
    expect(read(none.chips)).toEqual(['cause: You type uniswap', 'first: Web3', 'miss: No Web3 engine is on'])
    expect(none.words).toBe('You type uniswap, searched on the Web3, but no Web3 engine is on.')
    const fallback = row('explore', 0, 'search', 'search', { state: 'off', search: { mode: 'web3', engine: 'explore', address: 'ipfs://x.eth/#/s?q=%s' } })
    const named = searchPath({ mode: 'web3', engine: undefined, address: undefined, fallback })
    expect(read(named.chips)).toEqual(['cause: You type uniswap', 'first: Web3', 'step: EXPLORE: none on', 'answer: ipfs://x.eth/#/s?q=uniswap'])
    expect(named.words).toBe('You type uniswap, searched on the Web3, where no engine is on, so EXPLORE searches and opens ipfs://x.eth/#/s?q=uniswap.')
    expect(named.chips[2]?.title).toBe('No Web3 engine is on, so EXPLORE searches')
  })
})

describe('the path of a site that has no tunnel of its own', () => {
  const nym = row(NYM_ID, 0, 'tunnel', 'browser', { name: 'Nym mixnet' })
  const proxy = row(SOCKS5_ID, 1, 'tunnel', 'browser', { name: 'Your proxy', state: 'idle' })
  const acme = (extra: Partial<IntegrationRow> = {}): IntegrationRow => row('https://acme.example#relay', 2, 'tunnel', 'browser', { name: 'Acme tunnel', builtIn: false, state: 'idle', ...extra })
  const browserPath = (rows: IntegrationRow[], extra: Partial<Snapshot>): ReturnType<typeof pathOfGroup> => {
    const browser = group('tunnel', 'browser', 'exclusive')
    return pathOfGroup(snapshot(rows, [browser], extra), browser)
  }

  it('is no tunnel while the whole browser is not sent through one, whichever row is marked Default', () => {
    for (const rows of [[nym, proxy], [{ ...nym, state: 'idle' as const }, proxy, acme({ state: 'on' })]]) {
      const path = browserPath(rows, { browserTunnel: { everywhere: false, kind: 'nym' } })
      expect(read(path?.chips ?? [])).toEqual(['cause: You open any site', `miss: ${NO_TUNNEL_WORDS}`])
      expect(path?.words).toBe(`You open any site, ${NO_TUNNEL_WORDS}.`)
    }
    expect(read(browserPath([nym, proxy], {})?.chips ?? [])).toEqual(['cause: You open any site', `miss: ${NO_TUNNEL_WORDS}`])
  })

  it('goes through the default tunnel the setting names once the whole browser is sent through a tunnel', () => {
    expect(read(browserPath([nym, proxy], { browserTunnel: { everywhere: true, kind: 'nym' } })?.chips ?? [])).toEqual(['cause: You open any site', 'first: Nym mixnet', 'answer: your traffic goes through it'])
    expect(read(browserPath([{ ...nym, state: 'idle' }, { ...proxy, state: 'on' }], { browserTunnel: { everywhere: true, kind: 'socks5' } })?.chips ?? [])).toEqual(['cause: You open any site', 'first: Your proxy', 'answer: your traffic goes through it'])
  })

  it('reads the installed tunnel only while the setting names it, and the built-in one the setting names while the installed one is only switched on', () => {
    const switchedOn = [{ ...nym, state: 'idle' as const }, proxy, acme({ state: 'on' })]
    expect(read(browserPath(switchedOn, { browserTunnel: { everywhere: true, kind: 'integration' } })?.chips ?? [])).toEqual(['cause: You open any site', 'first: Acme tunnel', 'answer: your traffic goes through it'])
    expect(read(browserPath(switchedOn, { browserTunnel: { everywhere: true, kind: 'nym' } })?.chips ?? [])).toEqual(['cause: You open any site', 'first: Nym mixnet', 'answer: your traffic goes through it'])
  })

  it('does not draw a failing tunnel as carrying, nor one Orivon turned off, nor a default no row stands for', () => {
    const failing = acme({ state: 'on', health: { status: 'failing', reason: 'the exit is full' } })
    const path = browserPath([nym, proxy, failing], { browserTunnel: { everywhere: true, kind: 'integration' } })
    expect(read(path?.chips ?? [])).toEqual(['cause: You open any site', 'step: Acme tunnel', 'miss: Acme tunnel is failing'])
    expect(path?.words).toBe('You open any site, Acme tunnel is failing.')
    expect(path?.chips.map((chip) => chip.lit)).toEqual([true, false, false])
    expect(read(browserPath([nym, proxy, acme({ state: 'on', turnedOff: 'revoked' })], { browserTunnel: { everywhere: true, kind: 'integration' } })?.chips ?? [])).toEqual(['cause: You open any site', 'miss: no tunnel is on'])
    expect(read(browserPath([nym, proxy], { browserTunnel: { everywhere: true, kind: 'integration' } })?.chips ?? [])).toEqual(['cause: You open any site', 'miss: no tunnel is on'])
  })
})

describe('the words the page copies from main', () => {
  it('are the ones main uses', () => {
    expect(OTHER_NAMES_GROUP).toBe(OTHER_NAMES_KEY)
    expect(BROWSER_TUNNEL_GROUP).toBe(BROWSER_SCOPE)
  })
})

describe('a group with no path', () => {
  it('is any additive group, and the types whose page draws its own path', () => {
    const rows = [row('a', 0, 'payment', 'payment'), row('b', 0, 'web3-score', 'web3-score'), row('c', 0, 'data-gathering', 'ens-name')]
    for (const [type, kind] of [['payment', 'additive'], ['web3-score', 'ordered'], ['data-gathering', 'ordered'], ['search', 'additive'], ['standard', 'additive'], ['catalogue', 'additive'], ['account', 'additive'], ['dashboard', 'additive']] as const) {
      const none = group(type, type, kind)
      expect(pathOfGroup(snapshot(rows, [none]), none), type).toBeNull()
    }
  })
})

describe('the path of a link scheme', () => {
  const ask = row('builtin:ask-magnet', 0, 'link-scheme', 'magnet', { name: 'Ask each time' })
  const system = row('builtin:system-magnet', 1, 'link-scheme', 'magnet', { name: 'Don\'t open through Orivon', state: 'idle' })
  const app = row('app', 2, 'link-scheme', 'magnet', { name: 'Torrent app', builtIn: false, state: 'idle' })
  const scheme = (current: 'ask' | 'orivon' | 'system', rows: IntegrationRow[], openers: string[] = ['app']): { chips: PathChip[], words: string } => {
    const magnet = group('link-scheme', 'magnet', 'exclusive', { linkChoice: { current, openers: openers.map((id) => ({ id, key: 'magnet' })) } })
    const path = pathOfGroup(snapshot(rows, [magnet]), magnet)
    return { chips: [...(path?.chips ?? [])], words: path?.words ?? '' }
  }

  it('reads the click, the choice and what the choice makes happen, for each of the three choices', () => {
    expect(read(scheme('ask', [ask, system, app]).chips)).toEqual(['cause: You click a magnet: link', 'first: Ask each time', 'answer: asks you where to open it'])
    expect(read(scheme('orivon', [{ ...ask, state: 'idle' }, system, { ...app, state: 'on' }]).chips)).toEqual(['cause: You click a magnet: link', 'first: Open through Orivon', 'answer: opens in Torrent app'])
    expect(read(scheme('system', [{ ...ask, state: 'idle' }, { ...system, state: 'on' }, app]).chips)).toEqual(['cause: You click a magnet: link', 'first: Don\'t open through Orivon', 'answer: opens in your system\'s app'])
  })

  it('says it as one sentence for a screen reader', () => {
    expect(scheme('ask', [ask, system, app]).words).toBe('You click a magnet: link, Ask each time, so it asks you where to open it.')
    expect(scheme('orivon', [{ ...ask, state: 'idle' }, system, { ...app, state: 'on' }]).words).toBe('You click a magnet: link, Open through Orivon, so it opens in Torrent app.')
    expect(scheme('system', [{ ...ask, state: 'idle' }, { ...system, state: 'on' }, app]).words).toBe('You click a magnet: link, Don\'t open through Orivon, so it opens in your system\'s app.')
  })

  it('draws a glyph for the two choices no integration stands for, the Orivon mark for the third, and the integration\'s own mark for what opens the link', () => {
    expect(scheme('ask', [ask, system, app]).chips.map((chip) => chip.mark)).toEqual([{ kind: 'glyph', glyph: 'link' }, { kind: 'glyph', glyph: 'ask' }, { kind: 'glyph', glyph: 'ask' }])
    expect(scheme('system', [{ ...ask, state: 'idle' }, { ...system, state: 'on' }, app]).chips.map((chip) => chip.mark)).toEqual([{ kind: 'glyph', glyph: 'link' }, { kind: 'glyph', glyph: 'system' }, { kind: 'glyph', glyph: 'system' }])
    const opened = scheme('orivon', [{ ...ask, state: 'idle' }, system, { ...app, state: 'on', icon: 'bittorrent' }]).chips
    expect(opened.map((chip) => chip.mark)).toEqual([{ kind: 'glyph', glyph: 'link' }, { kind: 'row', name: 'Orivon', icon: 'orivon' }, { kind: 'row', name: 'Torrent app', icon: 'bittorrent' }])
  })

  it('lights the arrows a link travels', () => {
    expect(scheme('ask', [ask, system, app]).chips.map((chip) => chip.lit)).toEqual([true, true, false])
  })

  it('names the integration that opens the links in use, not the first that could', () => {
    const second = row('second', 3, 'link-scheme', 'magnet', { name: 'Seedbox', builtIn: false, state: 'on' })
    expect(read(scheme('orivon', [{ ...ask, state: 'idle' }, system, app, second], ['app', 'second']).chips)).toEqual(['cause: You click a magnet: link', 'first: Open through Orivon', 'answer: opens in Seedbox'])
  })

  it('says nothing opens the links when the choice is Open through Orivon and no integration is there, or Orivon turned the one in use off', () => {
    const none = scheme('orivon', [{ ...ask, state: 'idle' }, system], [])
    expect(read(none.chips)).toEqual(['cause: You click a magnet: link', 'step: Open through Orivon', 'miss: no integration opens it'])
    expect(none.chips.map((chip) => chip.lit)).toEqual([true, false, false])
    expect(none.words).toBe('You click a magnet: link, Open through Orivon, so no integration opens it.')
    const revoked = scheme('orivon', [{ ...ask, state: 'idle' }, system, { ...app, state: 'on', turnedOff: 'it was found unsafe' }], [])
    expect(read(revoked.chips)).toEqual(['cause: You click a magnet: link', 'step: Open through Orivon', 'miss: Torrent app was turned off by Orivon'])
  })

  it('reads a scheme main sent with no choice as asking', () => {
    const bare = group('link-scheme', 'magnet', 'exclusive')
    expect(read(pathOfGroup(snapshot([ask, system], [bare]), bare)?.chips ?? [])).toEqual(['cause: You click a magnet: link', 'first: Ask each time', 'answer: asks you where to open it'])
  })
})
