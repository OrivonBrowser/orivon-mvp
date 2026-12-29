import { describe, expect, it } from 'vitest'
import { INTEGRATION_TYPES } from '../../contracts/index.js'
import type { Integration, IntegrationType } from '../../contracts/index.js'
import { providesOf } from '../dependency-graph.js'
import { setState } from '../registry-edit.js'
import {
  DEFAULTED_TYPES, ENTRY_STATES, GROUP_BY_TYPE, KEY_KIND_BY_TYPE, STATES_BY_GROUP, SYSTEM_LINK_ROW_PREFIX, activeFor, allowedInPrivateWindows, defaultFor, entriesOf,
  agentInUse, findEntry, groupOf, isWidgetKey, keysOf, providersFor, runsHost, scopeOfKey, widgetKey
} from '../registry-model.js'
import type { GroupKind, IntegrationEntry } from '../registry-model.js'
import { slugOf, unpackedOrigin } from '../unpacked-origin.js'
import { accepted, addressListDeclaration, builtIn, cryptoDeclaration, installed, installedId, nodeDeclaration, seeded } from './fixtures.js'

const SHA = 'b'.repeat(64)

const SAMPLES: Record<IntegrationType, Integration> = {
  account: { type: 'account', id: 'ledger', name: 'Ledger', descriptors: [] },
  crypto: cryptoDeclaration('monero', ['XMR_0_1', 'ZEC_0_1']),
  'address-list': addressListDeclaration('vanity', ['BTC_0_1']),
  payment: { type: 'payment', id: 'swap', name: 'Swap', legs: ['atomic-swap:BTC>XMR'] },
  'network-node': nodeDeclaration('node', ['BTC_NET_0_1', 'BTC_PRICE_0_1']),
  tunnel: { type: 'tunnel', id: 'relay', name: 'Relay', kinds: ['tcp'] },
  'name-resolution': { type: 'name-resolution', id: 'sol', name: 'Sol', namespaces: ['.sol', '.abc'] },
  'data-gathering': { type: 'data-gathering', id: 'arweave', name: 'Arweave', records: ['arw'] },
  'web3-score': { type: 'web3-score', id: 'scores', name: 'Scores', address: 'ipfs://bafy' },
  extension: { type: 'extension', id: 'blocker', name: 'Blocker', crx: 'b.crx', hash: SHA },
  library: { type: 'library', id: 'sqlite', name: 'SQLite', library: 'lib.sqlite@3.46.0', module: 'a.wasm', hash: SHA },
  standard: { type: 'standard', id: 'trade', name: 'Trade', code: 'TRADE_0_1@bisq.eth', module: 't.json', hash: SHA },
  catalogue: { type: 'catalogue', id: 'feed', name: 'Feed', feed: 'https://feed.example/list.json' },
  dashboard: { type: 'dashboard', id: 'home', name: 'Home' },
  search: { type: 'search', id: 'engine', name: 'Engine', url: 'https://search.example/?q=%s' },
  'link-scheme': { type: 'link-scheme', id: 'magnet', name: 'Magnet', schemes: ['magnet', 'bitcoin'] },
  'ai-agent': { type: 'ai-agent', id: 'helper', name: 'Helper', panel: 'panel.html' },
  protocol: { type: 'protocol', id: 'mynet', name: 'Mynet', schemes: ['mynet', 'othernet'] }
}

const ofGroup = (group: GroupKind): string[] => INTEGRATION_TYPES.filter((type) => GROUP_BY_TYPE[type] === group).sort()

describe('the group of each type', () => {
  it('is exclusive for ai-agent, crypto, dashboard, link-scheme and protocol', () => {
    expect(ofGroup('exclusive')).toEqual(['ai-agent', 'crypto', 'dashboard', 'link-scheme', 'protocol'])
  })

  it('is ordered for network-node, name-resolution, data-gathering, tunnel and web3-score', () => {
    expect(ofGroup('ordered')).toEqual(['data-gathering', 'name-resolution', 'network-node', 'tunnel', 'web3-score'])
  })

  it('is additive for every other type', () => {
    expect(ofGroup('additive')).toEqual(['account', 'address-list', 'catalogue', 'extension', 'library', 'payment', 'search', 'standard'])
  })

  it('names every state a group may use out of the four states, and gives no group a state it cannot have', () => {
    for (const states of Object.values(STATES_BY_GROUP)) for (const state of states) expect(ENTRY_STATES).toContain(state)
    expect(STATES_BY_GROUP.exclusive).toContain('idle')
    expect(STATES_BY_GROUP.ordered).toContain('ask')
    expect(STATES_BY_GROUP.additive).not.toContain('idle')
    expect(STATES_BY_GROUP.additive).not.toContain('ask')
  })

  it('keeps a default for an address list and for search', () => {
    expect([...DEFAULTED_TYPES].sort()).toEqual(['address-list', 'search'])
  })
})

describe('the keys of a declaration', () => {
  it('are the codes, namespaces, record types or schemes it lists, and the type itself where it lists none', () => {
    expect(keysOf(SAMPLES.crypto)).toEqual(['XMR_0_1', 'ZEC_0_1'])
    expect(keysOf(SAMPLES['address-list'])).toEqual(['BTC_0_1'])
    expect(keysOf(SAMPLES['network-node'])).toEqual(['BTC_NET_0_1', 'BTC_PRICE_0_1'])
    expect(keysOf(SAMPLES['name-resolution'])).toEqual(['.sol', '.abc'])
    expect(keysOf(SAMPLES['data-gathering'])).toEqual(['arw'])
    expect(keysOf(SAMPLES['link-scheme'])).toEqual(['magnet', 'bitcoin'])
    expect(keysOf(SAMPLES.protocol)).toEqual(['mynet', 'othernet'])
    expect(keysOf(SAMPLES.tunnel)).toEqual(['browser'])
    for (const type of ['account', 'payment', 'web3-score', 'extension', 'library', 'standard', 'catalogue', 'dashboard', 'search', 'ai-agent'] as const) {
      expect(keysOf(SAMPLES[type]), type).toEqual([type])
    }
  })

  it('agree with what each type is keyed by', () => {
    for (const type of INTEGRATION_TYPES) {
      const kind = KEY_KIND_BY_TYPE[type]
      if (kind === 'type') expect(keysOf(SAMPLES[type])).toEqual([type])
      else expect(keysOf(SAMPLES[type]).length, type).toBeGreaterThan(0)
    }
  })

  it('give a tunnel the scope its key names', () => {
    expect(scopeOfKey('browser')).toBe('browser')
    expect(scopeOfKey('https://bisq.example')).toEqual({ origin: 'https://bisq.example' })
  })
})

describe('whether a row lets its integration run', () => {
  it('is no for a row that is off, and yes for any other, except an AI agent that is not the one in use or whose switch is off', () => {
    for (const type of INTEGRATION_TYPES) {
      expect(runsHost({ type, state: 'off' }, true), type).toBe(false)
      expect(runsHost({ type, state: 'on' }, true), type).toBe(true)
    }
    expect(runsHost({ type: 'crypto', state: 'idle' }, true)).toBe(true)
    expect(runsHost({ type: 'network-node', state: 'ask' }, true)).toBe(true)
    expect(runsHost({ type: 'ai-agent', state: 'idle' }, true)).toBe(false)
  })

  it('lets the agent in use run only while AI agents are switched on, and no other type is held back by the switch', () => {
    expect(runsHost({ type: 'ai-agent', state: 'on' }, true)).toBe(true)
    expect(runsHost({ type: 'ai-agent', state: 'on' }, false)).toBe(false)
    expect(runsHost({ type: 'ai-agent', state: 'idle' }, false)).toBe(false)
    for (const type of INTEGRATION_TYPES.filter((each) => each !== 'ai-agent')) {
      expect(runsHost({ type, state: 'on' }, false), type).toBe(true)
    }
  })

  it('names the agent in use by the same rule: a row with a host of its own that runs, never an idle one or a row with no host', () => {
    const agent = (state: 'on' | 'idle' | 'off', hosted = true): Pick<IntegrationEntry, 'type' | 'state' | 'principal'> => ({ type: 'ai-agent', state, ...(hosted ? { principal: 'integration:https://agent.example#agent' } : {}) })
    expect(agentInUse([agent('idle'), agent('on')], true)).toEqual(agent('on'))
    expect(agentInUse([agent('on')], false)).toBeUndefined()
    expect(agentInUse([agent('on', false)], true)).toBeUndefined()
    expect(agentInUse([agent('off'), agent('idle')], true)).toBeUndefined()
    expect(agentInUse([{ type: 'crypto', state: 'on', principal: 'integration:https://agent.example#agent' }], true)).toBeUndefined()
  })
})

describe('what the registry answers', () => {
  const entries = seeded(
    builtIn('helios', 'network-node', 'ETH_NET_0_1_READONLY'),
    installed(nodeDeclaration('drpc', ['ETH_NET_0_1_READONLY', 'BTC_NET_0_1']), 'ETH_NET_0_1_READONLY'),
    installed(nodeDeclaration('drpc', ['ETH_NET_0_1_READONLY', 'BTC_NET_0_1']), 'BTC_NET_0_1'),
    installed(nodeDeclaration('local', ['ETH_NET_0_1_READONLY']), 'ETH_NET_0_1_READONLY'),
    builtIn('orivon-btc', 'crypto', 'BTC_0_1'),
    installed(cryptoDeclaration('other-btc', ['BTC_0_1']), 'BTC_0_1')
  )
  const NODE = ['network-node', 'ETH_NET_0_1_READONLY'] as const

  it('walks an ordered group in the person\'s order, with the rows that ask and without the rows that are off', () => {
    const asked = accepted(setState(entries, { id: installedId('drpc'), key: NODE[1] }, 'ask'))
    const off = accepted(setState(asked, { id: installedId('local'), key: NODE[1] }, 'off'))
    expect(providersFor(off, ...NODE).map((entry) => `${entry.name}:${entry.state}`)).toEqual(['HELIOS:on', 'DRPC:ask'])
    expect(activeFor(off, ...NODE)?.name).toBe('HELIOS')
  })

  it('offers an exclusive group only its active row, and nothing when none is active', () => {
    expect(providersFor(entries, 'crypto', 'BTC_0_1').map((entry) => entry.name)).toEqual(['ORIVON-BTC'])
    expect(activeFor(entries, 'crypto', 'BTC_0_1')?.id).toBe('builtin:orivon-btc')
    const none = accepted(setState(entries, { id: 'builtin:orivon-btc', key: 'BTC_0_1' }, 'idle'))
    expect(activeFor(none, 'crypto', 'BTC_0_1')).toBeUndefined()
    expect(providersFor(none, 'crypto', 'BTC_0_1')).toEqual([])
  })

  it('finds a row by id and key, and the rows of a key in order', () => {
    expect(findEntry(entries, { id: installedId('drpc'), key: 'BTC_NET_0_1' })?.key).toBe('BTC_NET_0_1')
    expect(findEntry(entries, { id: installedId('drpc'), key: 'ETH_0_1' })).toBeUndefined()
    expect(entriesOf(entries, ...NODE).map((entry) => entry.order)).toEqual([0, 1, 2])
  })

  it('has no default for a type that keeps none', () => {
    expect(defaultFor(entries, ...NODE)).toBeUndefined()
  })
})

describe('Allow in private windows', () => {
  it('is off for an installed row, on for a built-in, and off for an Account whichever it is', () => {
    const entries = seeded(
      builtIn('helios', 'network-node', 'ETH_NET_0_1_READONLY'),
      builtIn('orivon-mnemonic', 'account', 'account'),
      installed(nodeDeclaration('drpc', ['ETH_NET_0_1_READONLY']), 'ETH_NET_0_1_READONLY'),
      installed(SAMPLES.account, 'account')
    )
    expect(entries.map((entry) => `${entry.name}:${String(allowedInPrivateWindows(entry))}`)).toEqual([
      'HELIOS:true', 'ORIVON-MNEMONIC:false', 'DRPC:false', 'Ledger:false'
    ])
    expect(entries.every((entry) => entry.privateWindows === undefined)).toBe(true)
  })

  it('is never on for a payment, whatever the row says', () => {
    const [row] = seeded(builtIn('direct', 'payment', 'payment'))
    expect(allowedInPrivateWindows(row!)).toBe(false)
    expect(allowedInPrivateWindows({ ...row!, privateWindows: true })).toBe(false)
  })

  it('is off for the built-in row that sends a link scheme\'s links to the system\'s app, while the other rows of the scheme are on', () => {
    const [ask, system, other] = seeded(
      builtIn('ask-magnet', 'link-scheme', 'magnet'),
      { ...builtIn('system-magnet', 'link-scheme', 'magnet'), id: `${SYSTEM_LINK_ROW_PREFIX}magnet` },
      installed({ type: 'link-scheme', id: 'imitation', name: 'Imitation', schemes: ['magnet'] }, 'magnet')
    )
    expect([ask, system, other].map((row) => allowedInPrivateWindows(row!))).toEqual([true, false, false])
    expect(allowedInPrivateWindows({ ...system!, privateWindows: true })).toBe(true)
  })

  it('follows the row\'s own answer for an integration loaded from a folder, as it does for an installed one: off until the person allows it', () => {
    const origin = unpackedOrigin(slugOf('/home/dev/my-names', 'ab'.repeat(32)))
    const [row] = seeded(installed(nodeDeclaration('mine', ['ETH_NET_0_1_READONLY']), 'ETH_NET_0_1_READONLY', { origin }))
    const [site] = seeded(installed(nodeDeclaration('mine', ['ETH_NET_0_1_READONLY']), 'ETH_NET_0_1_READONLY'))
    expect(allowedInPrivateWindows(row!)).toBe(allowedInPrivateWindows(site!))
    expect(allowedInPrivateWindows(row!)).toBe(false)
    expect(allowedInPrivateWindows({ ...row!, privateWindows: true })).toBe(true)
    expect(allowedInPrivateWindows({ ...row!, privateWindows: false })).toBe(false)
  })

  it('is never on for a payment, even one a hand edit switched on', () => {
    const [row] = seeded(installed({ type: 'payment', id: 'swap', name: 'Swap', legs: ['atomic-swap:BTC>XMR'] }, 'payment'))
    expect(allowedInPrivateWindows({ ...row!, privateWindows: true })).toBe(false)
  })

  it('is the person\'s answer once they gave one', () => {
    const [builtInRow] = seeded(builtIn('helios', 'network-node', 'ETH_NET_0_1_READONLY'))
    expect(allowedInPrivateWindows({ ...builtInRow!, privateWindows: false })).toBe(false)
    const [installedRow] = seeded(installed(SAMPLES.account, 'account'))
    expect(allowedInPrivateWindows({ ...installedRow!, privateWindows: true })).toBe(true)
  })
})

describe('the rows of a protocol', () => {
  const mynet = (id: string): Integration => ({ type: 'protocol', id, name: id, schemes: ['mynet', 'othernet'] })
  const rows = seeded(installed(mynet('first'), 'mynet'), installed(mynet('first'), 'othernet'), installed(mynet('second'), 'mynet', { origin: 'https://other.example' }))

  it('keeps one active row for each scheme, and a row added beside it arrives idle', () => {
    expect(entriesOf(rows, 'protocol', 'mynet').map((row) => `${row.name}:${row.state}`)).toEqual(['first:on', 'second:idle'])
    expect(entriesOf(rows, 'protocol', 'othernet').map((row) => `${row.name}:${row.state}`)).toEqual(['first:on'])
    expect(activeFor(rows, 'protocol', 'mynet')?.name).toBe('first')
  })

  it('offers a scheme only its active row, and a row the person switched off serves nothing', () => {
    expect(providersFor(rows, 'protocol', 'mynet').map((row) => row.name)).toEqual(['first'])
    const off = accepted(setState(rows, { id: installedId('first'), key: 'mynet' }, 'off'))
    expect(providersFor(off, 'protocol', 'mynet')).toEqual([])
  })

  it('is keyed by scheme and provides PROTOCOL_0_1', () => {
    expect(KEY_KIND_BY_TYPE.protocol).toBe('scheme')
    expect(providesOf(SAMPLES.protocol)).toEqual(['PROTOCOL_0_1'])
  })
})

describe('a widget key of the dashboard type', () => {
  it('groups additively, while every other key of the type and the type itself keep their group', () => {
    expect(groupOf('dashboard', widgetKey('weather'))).toBe('additive')
    expect(groupOf('dashboard', 'dashboard')).toBe('exclusive')
    expect(groupOf('crypto', widgetKey('weather'))).toBe('exclusive')
    expect(isWidgetKey('widget:weather')).toBe(true)
    expect(isWidgetKey('dashboard')).toBe(false)
  })
})
