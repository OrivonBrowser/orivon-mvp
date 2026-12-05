import { describe, expect, it, vi } from 'vitest'
import { web3 } from '../settings/sections/web3.js'
import { SettingsState } from '../settings/state.js'
import { ipfsNodeNote, ipfsNodeInUse, loadOrderSummary } from '../shared/load-order-model.js'
import { DEFAULT_LOAD_ORDER, rowNameOf, setMode } from '../../../protocols/resolution/load-order.js'
import type { LoadRow } from '../../../protocols/resolution/load-order.js'
import type { OrivonInternal } from '../shared/bridge.js'
import type { SummaryRow } from '../shared/load-order-model.js'
import type { Row } from '../settings/model.js'
import { withIpfsSource } from '../../../protocols/resolution/tests/earlier-ipfs-rows.test-helpers.js'

const LINKABLE = 'Every site published from this browser is announced under one node identity, so they can be linked to each other.'
const SUMMARY = 'Switched off. No .eth or .og name can be verified, so none loads.'

function stateWith (status: { forcedOff: boolean } | null, chosen = true): SettingsState {
  const bridge = { request: vi.fn(async () => await Promise.resolve(undefined)), onEvent: () => () => {} } as unknown as OrivonInternal
  const state = new SettingsState(bridge)
  state.web3.status = status === null ? null : { ...status, enabled: false, view: { state: 'off', summary: SUMMARY, checkpoint: '', about: '', endpoints: [] } } as unknown as typeof state.web3.status
  vi.spyOn(state, 'value').mockImplementation((key: string) => (key === 'web3.lightClient' ? chosen : undefined))
  return state
}

const row = (id: string): Row => web3.rows.find((candidate) => candidate.id === id) as Row

describe('the Web3 section while the light client is forced off for the run', () => {
  it('disables the switch, so it shows off instead of contradicting the row that says off', () => {
    const control = row('web3-light-client').control
    expect(control.type === 'toggle' && control.disabled?.(stateWith({ forcedOff: true }))).toBe(true)
    expect(row('web3-forced-off').visible?.(stateWith({ forcedOff: true }))).toBe(true)
  })

  it('leaves the switch live when the run is not forced off, and has no restart row: a change applies at once', () => {
    const state = stateWith({ forcedOff: false }, false)
    const control = row('web3-light-client').control
    expect(control.type === 'toggle' && control.disabled?.(state)).toBe(false)
    expect(row('web3-forced-off').visible?.(state)).toBe(false)
    expect(web3.rows.map((candidate) => candidate.id)).not.toContain('web3-restart')
  })
})

describe('the light client state row', () => {
  it('says the sentence main gives, never the machine word in front of it', () => {
    const control = row('web3-state').control
    const text = control.type === 'info' ? control.text(stateWith({ forcedOff: false })) : ''
    expect(text).toBe(SUMMARY)
    expect(text).not.toMatch(/^[a-z]+: /)
  })

  it('is empty until the status has arrived', () => {
    const control = row('web3-state').control
    expect(control.type === 'info' && control.text(stateWith(null))).toBe('')
  })
})

describe('the gateway redirect row', () => {
  it('is a toggle on its own setting, always shown and always usable', () => {
    const candidate = row('web3-eth-gateway')
    expect(candidate.control.type === 'toggle' && candidate.control.key).toBe('web3.ethGatewayRedirect')
    for (const status of [null, { forcedOff: true }, { forcedOff: false }]) {
      const state = stateWith(status)
      expect(candidate.visible?.(state) ?? true).toBe(true)
      expect(candidate.control.type === 'toggle' && (candidate.control.disabled?.(state) ?? false)).toBe(false)
    }
  })

  it('sits after the forced-off row', () => {
    const ids = web3.rows.map((candidate) => candidate.id)
    expect(ids.indexOf('web3-eth-gateway')).toBe(ids.indexOf('web3-forced-off') + 1)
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
    for (const status of [null, { forcedOff: true }]) {
      const state = stateWith(status)
      expect(candidate.visible?.(state) ?? true).toBe(true)
      expect(candidate.control.type === 'toggle' && (candidate.control.disabled?.(state) ?? false)).toBe(false)
    }
    const ids = web3.rows.map((each) => each.id)
    expect(ids.indexOf('web3-connect-level-4')).toBe(ids.indexOf('web3-soften-level-4') + 1)
    expect(candidate.help).toContain('moves value')
  })
})

describe('the softening row', () => {
  it('is a toggle on its own setting, always shown and always usable, under the score provider', () => {
    const candidate = row('web3-soften-level-4')
    expect(candidate.label).toBe('Soften high-risk colours for Level 4 sites')
    expect(candidate.control.type === 'toggle' && candidate.control.key).toBe('consent.softenForLevel4')
    for (const status of [null, { forcedOff: true }, { forcedOff: false }]) {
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

describe('the IPFS rows', () => {
  const named = (order: readonly LoadRow[]): SummaryRow[] => order.map((each) => ({ ...each, name: rowNameOf(each.id) }))
  function withOrder (order: readonly LoadRow[]): SettingsState {
    const state = stateWith({ forcedOff: false })
    state.web3.loadOrder = named(order)
    return state
  }
  const withSource = (source: string, view: unknown = undefined): SettingsState => {
    const state = withOrder(withIpfsSource(DEFAULT_LOAD_ORDER, source === 'gateways' ? 'gateways' : 'node'))
    if (view !== undefined) (state.web3.status as unknown as { view: unknown }).view = view
    return state
  }

  it('shows the order as a line and sends the person to Integrations, under Loading, to change it', async () => {
    const candidate = row('web3-load-order')
    expect(candidate.label).toBe('Load sites from')
    expect(candidate.visible?.(withSource('node')) ?? true).toBe(true)
    for (const word of ['ipfs', 'swarm', 'https', 'http', 'gateways', 'order', 'source', 'record', 'contenthash', 'site owner default', 'priority', 'integrations', 'loading']) expect(candidate.keywords).toContain(word)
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
    const state = withOrder(setMode(setMode(DEFAULT_LOAD_ORDER, 'owner', 'off'), 'https', 'ask'))
    expect(loadOrderSummary(state.web3.loadOrder)).toBe("Orivon's IPFS node, then IPFS Public gateways (asks first), then HTTPS The site's server (asks first)")
  })

  it('names a row an integration declared by the words its declaration gave it, where it stands among the rows', () => {
    const declared = 'https://reader.example#reader@web3'
    // The Swarm reader is the row of the Swarm package, so it is named by its declaration's words too, and stands where the order puts it.
    const swarm = 'https://swarm.orivon.eth#swarm@bzz'
    const words = { [declared]: { type: 'web3', name: 'Reader', source: 'Sites on Ethereum' }, [swarm]: { type: 'bzz', name: 'Swarm node', source: "Orivon's Swarm node" } } as const
    const order: readonly LoadRow[] = [...DEFAULT_LOAD_ORDER.slice(0, 2), { id: swarm, mode: 'on' }, DEFAULT_LOAD_ORDER[2] as LoadRow, { id: declared, mode: 'on' }, ...DEFAULT_LOAD_ORDER.slice(3)]
    const state = withOrder(order)
    state.web3.loadOrder = order.map((each) => ({ ...each, name: rowNameOf(each.id, words) }))
    expect(loadOrderSummary(state.web3.loadOrder)).toBe("Site Owner Default, then Orivon's IPFS node, then Orivon's Swarm node, then IPFS Public gateways (asks first), then Web3 Sites on Ethereum, then HTTPS The site's server")
  })

  it('sits just before the lookup switch', () => {
    const ids = web3.rows.map((each) => each.id)
    expect(ids.indexOf('web3-load-order')).toBe(ids.indexOf('web3-ipfs-lookup') - 1)
  })

  it('reads the order main last said, and counts the node as in use while it has not been said', () => {
    expect(withSource('gateways').web3.loadOrder.find((each) => each.id === 'ipfs-node')?.mode).toBe('off')
    expect(ipfsNodeInUse(stateWith({ forcedOff: false }).web3.loadOrder)).toBe(true)
    expect(ipfsNodeInUse(withSource('gateways').web3.loadOrder)).toBe(false)
  })

  it('hides the lookup switch while the node row is Off', () => {
    const state = withOrder(setMode(setMode(DEFAULT_LOAD_ORDER, 'ipfs-node', 'off'), 'ipfs-gateways', 'ask'))
    expect(row('web3-ipfs-lookup').visible?.(state)).toBe(false)
  })

  it('keeps the lookup switch while the node row is Ask, since the node runs', () => {
    expect(row('web3-ipfs-lookup').visible?.(withOrder(setMode(DEFAULT_LOAD_ORDER, 'ipfs-node', 'ask')))).toBe(true)
  })

  it('shows the lookup service switch only while the source is the node', () => {
    const candidate = row('web3-ipfs-lookup')
    expect(candidate.label).toBe('Use a lookup service to find IPFS sites faster')
    expect(candidate.control.type === 'toggle' && candidate.control.key).toBe('web3.ipfsLookupService')
    expect(candidate.visible?.(withSource('node'))).toBe(true)
    expect(candidate.visible?.(withSource('gateways'))).toBe(false)
  })

  it('says in a sentence what the lookup service learns', () => {
    expect(row('web3-ipfs-lookup').help).toMatch(/learn which sites you look up/)
  })

  it('never tells the person that nobody else learns which sites the node opens', () => {
    for (const lookupOn of [true, false]) {
      expect(ipfsNodeNote(lookupOn)).toMatch(/^Verified\. Runs on this computer/)
      expect(ipfsNodeNote(lookupOn)).not.toMatch(/nobody/i)
      expect(ipfsNodeNote(lookupOn)).toMatch(/IPFS peers/)
    }
  })

  it('names the lookup services in the node\'s note while they are asked, and only the peers once they are switched off', () => {
    expect(ipfsNodeNote(true)).toMatch(/delegated-ipfs\.dev and cid\.contact/)
    expect(ipfsNodeNote(false)).not.toMatch(/delegated-ipfs|cid\.contact|lookup service/)
  })

  it('shows the node\'s state only when main reports one, in the sentence main gives', () => {
    const candidate = row('web3-ipfs-node')
    expect(candidate.visible?.(withSource('node'))).toBe(false)
    const state = withSource('node', { state: 'off', summary: '', checkpoint: '', about: '', endpoints: [], ipfsNode: { state: 'off', summary: 'Not in use: a proxy is configured.' } })
    expect(candidate.visible?.(state)).toBe(true)
    expect(candidate.control.type === 'info' && candidate.control.text(state)).toBe('Not in use: a proxy is configured.')
  })

  it('is a text box for the relay setting, shown while the node is in use and hidden otherwise', () => {
    const candidate = row('web3-ipfs-relay')
    expect(candidate.control.type === 'text' && candidate.control.key).toBe('web3.ipfsPublishRelay')
    expect(candidate.visible?.(withSource('node'))).toBe(true)
    expect(candidate.visible?.(withSource('gateways'))).toBe(false)
  })

  it('says a relay is optional, that visitors reach the site at this computer\'s own address by default, and what a relay can see', () => {
    const help = row('web3-ipfs-relay').help ?? ''
    expect(help).toMatch(/A relay is optional/)
    expect(help).toMatch(/Visitors reach a site published here at this computer's own address/)
    expect(help).toMatch(/the relay sees this computer's address and every visitor's traffic/)
    expect(help).not.toMatch(/nothing is announced/)
  })

  it('says every site published from this browser can be linked, in the rows that publish', () => {
    for (const id of ['web3-ipfs-keep-announced']) expect(row(id).help ?? '').toContain(LINKABLE)
  })

  it('is a switch for opening a port for published sites, on by default and shown while the node is in use', () => {
    const candidate = row('web3-ipfs-open-port')
    expect(candidate.label).toBe('Open a port for published sites')
    expect(candidate.control.type === 'toggle' && candidate.control.key).toBe('web3.ipfsOpenPort')
    expect(candidate.visible?.(withSource('node'))).toBe(true)
    expect(candidate.visible?.(withSource('gateways'))).toBe(false)
    const ids = web3.rows.map((each) => each.id)
    expect(ids.indexOf('web3-ipfs-open-port')).toBe(ids.indexOf('web3-ipfs-relay') + 1)
  })

  it('says in the port switch\'s help that publishing was already the person\'s yes, what is asked of the router, and whose address is seen', () => {
    const help = row('web3-ipfs-open-port').help ?? ''
    expect(help).toMatch(/You already said yes to that when you published/)
    expect(help).toMatch(/UPnP or NAT-PMP/)
    expect(help).toMatch(/removed from the router when publishing stops and when Orivon quits/)
    expect(help).toMatch(/public internet address/)
    expect(help).toMatch(/Nothing is asked while all of Orivon's traffic goes through the tunnel/)
  })

  it('is a switch for keeping published sites announced, right after the port switch and shown as it is', () => {
    const candidate = row('web3-ipfs-keep-announced')
    expect(candidate.label).toBe('Keep published sites announced')
    expect(candidate.control.type === 'toggle' && candidate.control.key).toBe('web3.ipfsKeepAnnounced')
    expect(candidate.visible?.(withSource('node'))).toBe(true)
    expect(candidate.visible?.(withSource('gateways'))).toBe(false)
    const ids = web3.rows.map((each) => each.id)
    expect(ids.indexOf('web3-ipfs-keep-announced')).toBe(ids.indexOf('web3-ipfs-open-port') + 1)
  })

  it('says what keeping sites announced does, what it costs, what turning it off does and when a site is reachable', () => {
    const help = row('web3-ipfs-keep-announced').help ?? ''
    expect(help).toMatch(/keeps its IPFS node running while Orivon runs/)
    expect(help).toMatch(/announces and renews/)
    expect(help).toMatch(/about 180 MiB received a day for one published site/)
    expect(help).toMatch(/hourly refresh of the node's list of peers/)
    expect(help).toMatch(/a few MiB/)
    expect(help).toMatch(/Off, nothing is announced or renewed/)
    expect(help).toMatch(/unreachable and their names lapse within about two days/)
    expect(help).toMatch(/Nothing is deleted, and turning it on again resumes/)
    expect(help).toMatch(/reachable only while Orivon is running/)
    expect(help).toMatch(/no secret store on this computer, a name lasts only until Orivon quits/)
    expect(help).toMatch(/A change applies at once/)
  })

  it('comes after the node\'s state and before the Swarm rows', () => {
    const ids = web3.rows.map((each) => each.id)
    expect(ids.indexOf('web3-ipfs-relay')).toBe(ids.indexOf('web3-ipfs-node') + 1)
    expect(ids.indexOf('web3-ipfs-relay')).toBeLessThan(ids.indexOf('web3-swarm-node'))
    expect(ids, 'the Swarm node is switched in the load order and the toolbar, so Settings holds no switch for it').not.toContain('web3-swarm-enabled')
  })
})

describe('the Ethereum server rows', () => {
  function chosen (choice: string, held = false): SettingsState {
    const state = stateWith({ forcedOff: false })
    vi.spyOn(state, 'value').mockImplementation((key: string) => (key === 'web3.ethServers' ? choice : undefined))
    vi.spyOn(state, 'isHeld').mockImplementation((key: string) => held && key === 'web3.ethServers')
    return state
  }

  it('offers the choice between Orivon\'s servers and the person\'s own on its own setting, always shown', () => {
    const candidate = row('web3-eth-servers')
    expect(candidate.label).toBe('Ethereum servers')
    expect(candidate.control.type === 'choice' && candidate.control.key).toBe('web3.ethServers')
    expect(candidate.visible?.(chosen('orivon')) ?? true).toBe(true)
  })

  it('shows the address lists only once the person\'s own servers are chosen', () => {
    for (const id of ['web3-eth-rpcs', 'web3-eth-beacon']) {
      expect(row(id).visible?.(chosen('orivon')), id).toBe(false)
      expect(row(id).visible?.(chosen('custom')), id).toBe(true)
    }
  })

  it('draws each list with the full-width control of a list', () => {
    for (const id of ['web3-eth-rpcs', 'web3-eth-beacon']) {
      const { control } = row(id)
      expect(control.type, id).toBe('custom')
      expect(control.type === 'custom' && control.wide, id).toBe(true)
    }
  })

  it('locks the choice in a private window held to Nym, which uses Orivon\'s servers', () => {
    const control = row('web3-eth-servers').control
    expect(control.type === 'choice' && control.locked?.(chosen('orivon', true))).toBe(true)
    expect(control.type === 'choice' && control.locked?.(chosen('orivon', false))).toBe(false)
  })

  it('says in plain words what a server learns, that every answer is checked, that a local server is reached directly, and that a change applies at once', () => {
    const help = row('web3-eth-servers').help ?? ''
    expect(help).toMatch(/still checked on this computer/)
    expect(help).toMatch(/learns the names you open/)
    expect(help).toMatch(/reached directly, never through a tunnel/)
    expect(help).toMatch(/Nym, Orivon's servers are always used/)
    expect(help).toMatch(/A change applies at once\.$/)
    expect(help).toMatch(/not tried when yours fail/)
  })

  it('sits among the switches, before the light client\'s state', () => {
    const ids = web3.rows.map((candidate) => candidate.id)
    expect(ids.indexOf('web3-eth-servers')).toBe(ids.indexOf('web3-eth-gateway') + 1)
    expect(ids.indexOf('web3-eth-beacon')).toBeLessThan(ids.indexOf('web3-state'))
  })
})

describe('the Gnosis Chain server rows', () => {
  function chosen (choice: string, held = false): SettingsState {
    const state = stateWith({ forcedOff: false })
    vi.spyOn(state, 'value').mockImplementation((key: string) => (key === 'web3.gnosisServers' ? choice : key === 'web3.ethServers' ? 'orivon' : undefined))
    vi.spyOn(state, 'isHeld').mockImplementation((key: string) => held && key === 'web3.gnosisServers')
    return state
  }

  it('offers the choice on its own setting, always shown, and not on the Ethereum one', () => {
    const candidate = row('web3-gnosis-servers')
    expect(candidate.label).toBe('Gnosis Chain servers')
    expect(candidate.control.type === 'choice' && candidate.control.key).toBe('web3.gnosisServers')
    expect(candidate.visible?.(chosen('orivon')) ?? true).toBe(true)
  })

  it('shows the address lists only once the person\'s own servers are chosen for Gnosis Chain, whatever Ethereum\'s choice is', () => {
    for (const id of ['web3-gnosis-rpcs', 'web3-gnosis-beacon']) {
      expect(row(id).visible?.(chosen('orivon')), id).toBe(false)
      expect(row(id).visible?.(chosen('custom')), id).toBe(true)
    }
    for (const id of ['web3-eth-rpcs', 'web3-eth-beacon']) expect(row(id).visible?.(chosen('custom')), id).toBe(false)
  })

  it('draws each list with the full-width control of a list, the first for up to four addresses', () => {
    for (const id of ['web3-gnosis-rpcs', 'web3-gnosis-beacon']) {
      const { control } = row(id)
      expect(control.type, id).toBe('custom')
      expect(control.type === 'custom' && control.wide, id).toBe(true)
    }
    expect(row('web3-gnosis-rpcs').help).toMatch(/Up to four addresses/)
  })

  it('locks the choice in a private window held to Nym, which uses Orivon\'s servers', () => {
    const control = row('web3-gnosis-servers').control
    expect(control.type === 'choice' && control.locked?.(chosen('orivon', true))).toBe(true)
    expect(control.type === 'choice' && control.locked?.(chosen('orivon', false))).toBe(false)
  })

  it('says in plain words what a server learns, that every answer is checked, that a local server is reached directly, and that a change applies at once', () => {
    const help = row('web3-gnosis-servers').help ?? ''
    expect(help).toMatch(/still checked on this computer/)
    expect(help).toMatch(/which accounts and contracts a page reads on Gnosis Chain/)
    expect(help).toMatch(/Swarm node makes/)
    expect(help).toMatch(/reached directly, never through a tunnel/)
    expect(help).toMatch(/Nym, Orivon's servers are always used/)
    expect(help).toMatch(/A change applies at once\.$/)
    expect(help).toMatch(/not tried when yours fail/)
  })

  it('sits under the Gnosis Chain light client\'s state, before the checkpoint', () => {
    const ids = web3.rows.map((candidate) => candidate.id)
    expect(ids.indexOf('web3-gnosis-servers')).toBe(ids.indexOf('web3-gnosis-state') + 1)
    expect(ids.indexOf('web3-gnosis-beacon')).toBe(ids.indexOf('web3-gnosis-servers') + 2)
    expect(ids.indexOf('web3-gnosis-beacon')).toBeLessThan(ids.indexOf('web3-checkpoint'))
  })
})
