import { describe, expect, it, vi } from 'vitest'
import { web3 } from '../settings/sections/web3.js'
import { SettingsState } from '../settings/state.js'
import { NO_WORDS } from '../settings/profile-words.js'
import { searchRows } from '../settings/search.js'
import { ipfsNodeInUse, loadOrderSummary } from '../shared/load-order-model.js'
import { rowNameOf, setMode } from '../../../protocols/resolution/load-order.js'
import type { LoadRow } from '../../../protocols/resolution/load-order.js'
import type { OrivonInternal } from '../shared/bridge.js'
import type { SummaryRow } from '../shared/load-order-model.js'
import type { Row } from '../settings/model.js'
import { DEFAULT_WITH_IPFS, GATEWAYS_ROW_ID as IPFS_GATEWAYS, IPFS_INSTALLED_ROWS, NODE_ROW_ID as IPFS_NODE, withIpfsRows } from '../../../packages/ipfs/integration/tests/ipfs-rows.test-helpers.js'

function stateWith (status: object | null): SettingsState {
  const bridge = { request: vi.fn(async () => await Promise.resolve(undefined)), onEvent: () => () => {} } as unknown as OrivonInternal
  const state = new SettingsState(bridge)
  state.web3.status = status === null ? null : { view: { endpoints: [] } } as unknown as typeof state.web3.status
  vi.spyOn(state, 'value').mockImplementation(() => undefined)
  return state
}

const row = (id: string): Row => web3.rows.find((candidate) => candidate.id === id) as Row

describe('the Web3 section has no control for the Ethereum light client', () => {
  it('keeps its servers, its switch and its state on the package page and the row, never in Settings', () => {
    const ids = web3.rows.map((candidate) => candidate.id)
    for (const id of ['web3-light-client', 'web3-forced-off', 'web3-state', 'web3-eth-servers', 'web3-eth-rpcs', 'web3-eth-beacon', 'web3-restart', 'web3-checkpoint', 'web3-about']) expect(ids, id).not.toContain(id)
  })
})

describe('the gateway redirect row', () => {
  it('is a toggle on its own setting, always shown and always usable', () => {
    const candidate = row('web3-eth-gateway')
    expect(candidate.control.type === 'toggle' && candidate.control.key).toBe('web3.ethGatewayRedirect')
    for (const status of [null, {}]) {
      const state = stateWith(status)
      expect(candidate.visible?.(state) ?? true).toBe(true)
      expect(candidate.control.type === 'toggle' && (candidate.control.disabled?.(state) ?? false)).toBe(false)
    }
  })

  it('sits after the Level 4 connection row', () => {
    const ids = web3.rows.map((candidate) => candidate.id)
    expect(ids.indexOf('web3-eth-gateway')).toBe(ids.indexOf('web3-connect-level-4') + 1)
  })
})

describe('the Web3 Score providers row', () => {
  it('is an info row that says where the providers are changed, with no setting of its own', () => {
    const candidate = row('web3-score-provider')
    expect(candidate.label).toBe('Web3 Score providers')
    expect(candidate.control.type).toBe('info')
    expect(candidate.control.type === 'info' && candidate.control.text(stateWith(null))).toBe('Change in Integrations, under Scores')
    expect(candidate.help).toContain('orivon://settings/integrations/type/web3-score')
    expect('key' in candidate.control).toBe(false)
  })
})

describe('the Level 4 connection row', () => {
  it('is a toggle on its own setting, always shown and usable, straight after the softening row', () => {
    const candidate = row('web3-connect-level-4')
    expect(candidate.control.type === 'toggle' && candidate.control.key).toBe('wallet.connectAtLevel4')
    for (const status of [null, {}]) {
      const state = stateWith(status)
      expect(candidate.visible?.(state) ?? true).toBe(true)
      expect(candidate.control.type === 'toggle' && (candidate.control.disabled?.(state) ?? false)).toBe(false)
    }
    const ids = web3.rows.map((each) => each.id)
    expect(ids.indexOf('web3-connect-level-4')).toBe(ids.indexOf('web3-soften-level-4') + 1)
    expect(candidate.help).toContain('moves value')
  })

  it('names the Crypto rows the profile holds for the addresses a connected site is given, and none while it holds none', () => {
    const candidate = row('web3-connect-level-4')
    const state = stateWith({})
    expect(candidate.helpFor?.(state)).toContain('the site is given your addresses when it first asks, with no question')
    state.profile.words = { ...NO_WORDS, coins: ['Alpha Coin', 'Beta Coin', 'Gamma Coin'] }
    expect(candidate.helpFor?.(state)).toContain('the site is given your addresses from Alpha Coin, Beta Coin and Gamma Coin when it first asks, with no question')
    expect(candidate.helpFor?.(state)).toContain('Anything that moves value')
    expect(candidate.keywordsFor?.(state)).toEqual(['Alpha Coin', 'Beta Coin', 'Gamma Coin'])
    for (const word of [...candidate.keywords ?? [], candidate.help ?? '']) expect(word.toLowerCase(), 'no coin is named in the fixed words').not.toMatch(/ethereum|bitcoin|nostr/)
  })

  it('is found by the name of a Crypto row, the way it is by its own words', () => {
    const state = stateWith({})
    state.profile.words = { ...NO_WORDS, coins: ['Alpha Coin'] }
    expect(searchRows([web3], 'alpha coin', () => true, state).map((hit) => hit.row.id)).toContain('web3-connect-level-4')
    expect(searchRows([web3], 'alpha coin', () => true).map((hit) => hit.row.id)).not.toContain('web3-connect-level-4')
  })
})

describe('the softening row', () => {
  it('is a toggle on its own setting, always shown and always usable, under the score provider', () => {
    const candidate = row('web3-soften-level-4')
    expect(candidate.label).toBe('Soften high-risk colours for Level 4 sites')
    expect(candidate.control.type === 'toggle' && candidate.control.key).toBe('consent.softenForLevel4')
    for (const status of [null, {}]) {
      const state = stateWith(status)
      expect(candidate.visible?.(state) ?? true).toBe(true)
      expect(candidate.control.type === 'toggle' && (candidate.control.disabled?.(state) ?? false)).toBe(false)
    }
    const ids = web3.rows.map((each) => each.id)
    expect(ids.indexOf('web3-soften-level-4')).toBe(ids.indexOf('web3-score-provider') + 1)
  })

  it('says what changes and what does not', () => {
    const help = row('web3-soften-level-4').help ?? ''
    expect(help).toContain('first Web3 Score provider rates a site Level 4')
    expect(help).toContain('Severe requests never change')
    expect(help).toContain('What the site may do does not change')
  })
})

describe('the load order row', () => {
  it('is found by the names of the sources of the profile\'s order and the record types it loads', () => {
    const state = stateWith({})
    state.profile.words = { ...NO_WORDS, loading: { names: ['Alpha node', 'Beta gateways'], records: ['ALPHA'] } }
    expect(searchRows([web3], 'alpha node', () => true, state).map((hit) => hit.row.id)).toContain('web3-load-order')
    expect(searchRows([web3], 'alpha', () => true, state).map((hit) => hit.row.id)).toContain('web3-load-order')
    expect(searchRows([web3], 'alpha node', () => true).map((hit) => hit.row.id)).not.toContain('web3-load-order')
  })
})

describe('the IPFS rows', () => {
  // Main flags the rows that read through a node on this computer, from what each row's integration declares: here, the package's node row.
  const named = (order: readonly LoadRow[]): SummaryRow[] => order.map((each) => ({ ...each, name: rowNameOf(each.id, IPFS_INSTALLED_ROWS), ...(each.id === IPFS_NODE ? { reachesNode: true as const } : {}) }))
  function withOrder (order: readonly LoadRow[]): SettingsState {
    const state = stateWith({})
    state.web3.loadOrder = named(order)
    return state
  }
  const withSource = (source: string): SettingsState => withOrder(withIpfsRows(DEFAULT_WITH_IPFS, source === 'gateways' ? 'gateways' : 'node'))

  it('shows the order as a line and sends the person to Integrations, under Loading, to change it', async () => {
    const candidate = row('web3-load-order')
    expect(candidate.label).toBe('Load sites from')
    expect(candidate.visible?.(withSource('node')) ?? true).toBe(true)
    for (const word of ['https', 'http', 'gateways', 'order', 'source', 'record', 'contenthash', 'site owner default', 'priority', 'integrations', 'loading']) expect(candidate.keywords).toContain(word)
    expect(candidate.help).toContain('set in Integrations, under Loading')
    const control = candidate.control
    expect(control.type).toBe('action')
    if (control.type !== 'action') return
    expect(control.label).toBe('Change in Integrations')
    expect(control.wrap).toBe(true)
    expect(control.shows?.(withSource('node'))).toBe("Site Owner Default, then Orivon's IPFS node, then IPFS Public gateways (asks first), then HTTPS The site's server")
    const state = withSource('node')
    const showSection = vi.spyOn(state, 'showSection').mockReturnValue()
    await control.run(state)
    expect(showSection).toHaveBeenCalledExactlyOnceWith('integrations', '/loading')
  })

  it('leaves out of the line a source that is Off, and says which ones ask first', () => {
    const state = withOrder(setMode(setMode(DEFAULT_WITH_IPFS, 'owner', 'off'), 'https', 'ask'))
    expect(loadOrderSummary(state.web3.loadOrder)).toBe("Orivon's IPFS node, then IPFS Public gateways (asks first), then HTTPS The site's server (asks first)")
  })

  it('names a row an integration declared by the words its declaration gave it, where it stands among the rows', () => {
    const declared = 'https://reader.example#reader@web3'
    // The Swarm reader is the row of the Swarm package, so it is named by its declaration's words too, and stands where the order puts it.
    const swarm = 'https://swarm.orivon.eth#swarm@bzz'
    const words = { ...IPFS_INSTALLED_ROWS, [declared]: { type: 'web3', name: 'Reader', source: 'Sites on Ethereum' }, [swarm]: { type: 'bzz', name: 'Swarm node', source: "Orivon's Swarm node" } } as const
    const order: readonly LoadRow[] = [...DEFAULT_WITH_IPFS.slice(0, 2), { id: swarm, mode: 'on' }, DEFAULT_WITH_IPFS[2] as LoadRow, { id: declared, mode: 'on' }, ...DEFAULT_WITH_IPFS.slice(3)]
    const state = withOrder(order)
    state.web3.loadOrder = order.map((each) => ({ ...each, name: rowNameOf(each.id, words) }))
    expect(loadOrderSummary(state.web3.loadOrder)).toBe("Site Owner Default, then Orivon's IPFS node, then Orivon's Swarm node, then IPFS Public gateways (asks first), then Web3 Sites on Ethereum, then HTTPS The site's server")
  })

  it('has no rows for the state of the IPFS node or the Swarm node: a node\'s status is on its card in Available networks and on its package\'s page', () => {
    const ids = web3.rows.map((each) => each.id)
    expect(ids).not.toContain('web3-ipfs-node')
    expect(ids).not.toContain('web3-swarm-node')
  })

  it('reads the order main last said, and counts no node as in use while no row that reaches one has been said', () => {
    expect(withSource('gateways').web3.loadOrder.find((each) => each.id === IPFS_NODE)?.mode).toBe('off')
    expect(ipfsNodeInUse(stateWith({}).web3.loadOrder)).toBe(false)
    expect(ipfsNodeInUse(withSource('node').web3.loadOrder)).toBe(true)
    expect(ipfsNodeInUse(withSource('gateways').web3.loadOrder)).toBe(false)
  })

  it('is a switch for opening a port for published sites, on by default and shown while the node is in use', () => {
    const candidate = row('web3-ipfs-open-port')
    expect(candidate.label).toBe('Open a port for published sites')
    expect(candidate.control.type === 'toggle' && candidate.control.key).toBe('web3.ipfsOpenPort')
    expect(candidate.visible?.(withSource('node'))).toBe(true)
    expect(candidate.visible?.(withSource('gateways'))).toBe(false)
    const ids = web3.rows.map((each) => each.id)
    expect(ids.indexOf('web3-ipfs-open-port')).toBe(ids.indexOf('web3-load-order') + 1)
  })

  it('says in the port switch\'s help that publishing was already the person\'s yes, what is asked of the router, and whose address is seen', () => {
    const help = row('web3-ipfs-open-port').help ?? ''
    expect(help).toMatch(/You already said yes to that when you published/)
    expect(help).toMatch(/UPnP or NAT-PMP/)
    expect(help).toMatch(/removed from the router when publishing stops and when Orivon quits/)
    expect(help).toMatch(/public internet address/)
    expect(help).toMatch(/Nothing is asked while all of Orivon's traffic goes through the tunnel/)
  })
})

describe('the Web3 section has no server rows for Gnosis Chain', () => {
  it('keeps its servers on the Helios package page, never in Settings', () => {
    const ids = web3.rows.map((candidate) => candidate.id)
    for (const id of ['web3-gnosis-servers', 'web3-gnosis-rpcs', 'web3-gnosis-beacon']) expect(ids, id).not.toContain(id)
  })
})
