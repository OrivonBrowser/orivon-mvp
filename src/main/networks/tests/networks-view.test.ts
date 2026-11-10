import { describe, expect, it } from 'vitest'
import { LOAD_ORDER_PLACE } from '../../../protocols/resolution/load-order.js'
import { buildNetworksView, bytesWords, dotOf, gnosisReading, integrationCards, processMetrics } from '../networks-view.js'
import type { IntegrationFacts, NetworkFacts } from '../networks-view.js'
import { MNEMONIC_ACCOUNT_ID } from '../../wallet/builtins.js'
import type { LightClientView } from '../../verifier/status-view.js'

const NOW = 1_000_000_000_000
const VIEW = (over: Partial<LightClientView> = {}): LightClientView => ({ state: 'waiting', summary: 'On, and waiting.', checkpoint: '', about: '', endpoints: [], ...over })

function facts (over: Partial<NetworkFacts> = {}): NetworkFacts {
  return {
    now: NOW,
    integrations: [],
    lightClient: { view: VIEW(), enabled: true, forcedOff: false },
    ipfs: { enabled: true, gatewaysOn: false, state: { state: 'off' }, traffic: { active: 0, bytes: 0 } },
    swarm: { enabled: true, state: { state: 'off' }, traffic: { active: 0, bytes: 0 } },
    nym: { enabled: true, inUse: true, state: { state: 'off' }, tunnels: { connecting: 0, ready: 0 } },
    ...over
  }
}

const card = (view: ReturnType<typeof buildNetworksView>, id: string) => view.cards.find((candidate) => candidate.id === id)

describe('the four cards', () => {
  it('are the light client, the IPFS node, the Swarm node and the Nym tunnel, in that order', () => {
    expect(buildNetworksView(facts()).cards.map((entry) => entry.name)).toEqual(['Helios', 'IPFS node', 'Swarm node', 'Nym tunnel'])
  })

  it('carry the mark of the service each stands for, whatever state it is in', () => {
    expect(buildNetworksView(facts()).cards.map((entry) => entry.icon)).toEqual(['helios', 'ipfs', 'swarm', 'nym'])
    const off = buildNetworksView(facts({ lightClient: { view: VIEW(), enabled: false, forcedOff: false }, nym: { enabled: false, inUse: false, state: { state: 'off' }, tunnels: { connecting: 0, ready: 0 } } }))
    expect(off.cards.map((entry) => entry.icon)).toEqual(['helios', 'ipfs', 'swarm', 'nym'])
  })

  it('say Asleep for a node that is on and not needed yet, with how it wakes, and show no figures', () => {
    const view = buildNetworksView(facts())
    for (const id of ['light-client', 'ipfs', 'swarm']) {
      expect(card(view, id)).toMatchObject({ status: 'Asleep', tone: 'idle', note: 'Asleep: it starts when a page needs it.', metrics: [] })
    }
    expect(card(view, 'nym')).toMatchObject({ status: 'Asleep', note: expect.stringContaining('starts when a site') as string })
    expect(view.dot).toBe('none')
  })
})

describe('the Helios card', () => {
  it('says one hour, not 1 hours, for a checkpoint an hour old', () => {
    const view = buildNetworksView(facts({ lightClient: { view: VIEW({ state: 'synced', block: 1, headAt: NOW, checkpointAgeSeconds: 3700 }), enabled: true, forcedOff: false } }))
    expect(card(view, 'light-client')?.metrics).toContainEqual({ label: 'Checkpoint', value: '1 hour old' })
  })

  it('says the checkpoint was fetched from beacon servers when it was', () => {
    const view = buildNetworksView(facts({ lightClient: { view: VIEW({ state: 'synced', block: 21_000_123, headAt: NOW - 60_000, checkpointAgeSeconds: 2 * 3600, checkpointFetched: true }), enabled: true, forcedOff: false } }))
    expect(card(view, 'light-client')?.metrics).toContainEqual({ label: 'Checkpoint', value: '2 hours old, fetched from beacon servers' })
  })

  it('shows the verified block, how old it is and the checkpoint while it follows the chain, with its process', () => {
    const view = buildNetworksView(facts({ lightClient: { view: VIEW({ state: 'synced', block: 21_000_123, headAt: NOW - 60_000, checkpointAgeSeconds: 5 * 3600 }), enabled: true, forcedOff: false, process: { memoryKb: 51_200, cpuPercent: 2.4, startedAt: NOW - 125_000 } } }))
    expect(card(view, 'light-client')).toMatchObject({ status: 'Running', tone: 'ok', on: true })
    expect(card(view, 'light-client')?.metrics).toEqual([
      { label: 'Latest verified block', value: '21,000,123' },
      { label: 'Block produced', value: '1 minute ago' },
      { label: 'Checkpoint', value: '5 hours old' },
      { label: 'Memory', value: '50 MB' },
      { label: 'CPU', value: '2%' },
      { label: 'Running for', value: '2 min' }
    ])
  })

  it('says Syncing while it catches up and Starting before that, both counting as busy', () => {
    expect(card(buildNetworksView(facts({ lightClient: { view: VIEW({ state: 'syncing' }), enabled: true, forcedOff: false } })), 'light-client')).toMatchObject({ status: 'Syncing', tone: 'busy' })
    expect(card(buildNetworksView(facts({ lightClient: { view: VIEW({ state: 'starting' }), enabled: true, forcedOff: false } })), 'light-client')).toMatchObject({ status: 'Starting', tone: 'busy' })
  })

  it('says Not running with the reason when it failed or its host is down', () => {
    for (const state of ['failed', 'down'] as const) {
      expect(card(buildNetworksView(facts({ lightClient: { view: VIEW({ state, summary: 'Failed: no route.' }), enabled: true, forcedOff: false } })), 'light-client')).toMatchObject({ status: 'Not running', tone: 'bad', note: 'Failed: no route.' })
    }
  })

  it('is Off with its switch off when the person switched it off, and Off with the switch fixed when the run forces it', () => {
    expect(card(buildNetworksView(facts({ lightClient: { view: VIEW({ state: 'off' }), enabled: false, forcedOff: false } })), 'light-client')).toMatchObject({ status: 'Off', on: false, disabled: false })
    expect(card(buildNetworksView(facts({ lightClient: { view: VIEW({ state: 'off' }), enabled: true, forcedOff: true } })), 'light-client')).toMatchObject({ status: 'Off', on: false, disabled: true, note: expect.stringContaining('started with Helios switched off') as string })
  })
})

describe('the IPFS and Swarm cards', () => {
  it('show requests in flight, data read and the process for a node that is ready, and peers for Swarm only', () => {
    const view = buildNetworksView(facts({
      ipfs: { enabled: true, gatewaysOn: false, state: { state: 'ready', peers: 0 }, traffic: { active: 2, bytes: 3 * 1024 * 1024 }, process: { memoryKb: 100 * 1024, startedAt: NOW - 30_000 } },
      swarm: { enabled: true, state: { state: 'ready', peers: 17 }, traffic: { active: 0, bytes: 900 } }
    }))
    expect(card(view, 'ipfs')).toMatchObject({ status: 'Running', tone: 'ok' })
    expect(card(view, 'ipfs')?.metrics).toEqual([
      { label: 'Requests now', value: '2' },
      { label: 'Data read this session', value: '3.0 MB' },
      { label: 'Memory', value: '100 MB' },
      { label: 'Running for', value: '30 s' }
    ])
    expect(card(view, 'swarm')?.metrics).toEqual([
      { label: 'Peers', value: '17' },
      { label: 'Requests now', value: '0' },
      { label: 'Data read this session', value: '900 bytes' }
    ])
  })

  it('says Starting while the node finds its peers, and Not running with the reason when it failed', () => {
    expect(card(buildNetworksView(facts({ swarm: { enabled: true, state: { state: 'starting', peers: 2 }, traffic: { active: 0, bytes: 0 } } })), 'swarm')).toMatchObject({ status: 'Starting', tone: 'busy' })
    expect(card(buildNetworksView(facts({ ipfs: { enabled: true, gatewaysOn: false, state: { state: 'failed', reason: 'it trapped' }, traffic: { active: 0, bytes: 0 } } })), 'ipfs')).toMatchObject({ status: 'Not running', tone: 'bad', note: 'it trapped.' })
  })

  it('says Off with the reason when the node is off for one (a tunnel for the whole browser, say), without counting it as failed', () => {
    const view = buildNetworksView(facts({ ipfs: { enabled: true, gatewaysOn: false, state: { state: 'off', reason: 'all of Orivon\'s traffic goes through the tunnel' }, traffic: { active: 0, bytes: 0 } } }))
    expect(card(view, 'ipfs')).toMatchObject({ status: 'Off', tone: 'idle', note: 'all of Orivon\'s traffic goes through the tunnel.' })
    expect(view.dot).toBe('none')
  })

  it('holds the IPFS switch and says why while a file of the registry cannot be used, whatever else the card says', () => {
    const held = { unusable: true, gatewaysOn: false, traffic: { active: 0, bytes: 0 } }
    const words = 'A file of your integrations cannot be used, so this switch cannot be changed. Integrations, Health says which file and how to go on.'
    const running = card(buildNetworksView(facts({ ipfs: { ...held, enabled: true, state: { state: 'ready', peers: 3 } } })), 'ipfs')
    expect(running).toMatchObject({ on: true, disabled: true, note: words })
    expect(card(buildNetworksView(facts({ ipfs: { ...held, enabled: false, state: { state: 'off' } } })), 'ipfs')).toMatchObject({ on: false, disabled: true, note: expect.stringMatching(/^Switched off: .* A file of your integrations cannot be used/) as string })
    expect(card(buildNetworksView(facts({ ipfs: { ...held, enabled: true, state: { state: 'failed', reason: 'it trapped' } } })), 'ipfs')).toMatchObject({ disabled: true, note: `it trapped. ${words}` })
    expect(card(buildNetworksView(facts()), 'ipfs')).toMatchObject({ disabled: false })
    expect(card(buildNetworksView(facts({ swarm: { enabled: true, state: { state: 'ready', peers: 1 }, traffic: { active: 0, bytes: 0 } } })), 'swarm')).toMatchObject({ disabled: false })
  })

  it('says what a switched-off node means for the person', () => {
    const view = buildNetworksView(facts({ ipfs: { enabled: false, gatewaysOn: true, state: { state: 'off' }, traffic: { active: 0, bytes: 0 } }, swarm: { enabled: false, state: { state: 'off' }, traffic: { active: 0, bytes: 0 } } }))
    expect(card(view, 'ipfs')).toMatchObject({ status: 'Off', on: false, note: expect.stringContaining('public gateways') as string })
    expect(card(view, 'swarm')).toMatchObject({ status: 'Off', on: false, note: expect.stringContaining('says Swarm is off') as string })
  })

  it('names the table, not the gateways, when the node is off and the gateways row is not On', () => {
    const view = buildNetworksView(facts({ ipfs: { enabled: false, gatewaysOn: false, state: { state: 'off' }, traffic: { active: 0, bytes: 0 } } }))
    const note = card(view, 'ipfs')?.note ?? ''
    expect(note).toContain(LOAD_ORDER_PLACE.words)
    expect(note).not.toContain('public gateways')
  })

  it('keeps saying the gateways answer while their row is On', () => {
    const view = buildNetworksView(facts({ ipfs: { enabled: false, gatewaysOn: true, state: { state: 'off' }, traffic: { active: 0, bytes: 0 } } }))
    expect(card(view, 'ipfs')?.note).toBe('Switched off: ipfs:// pages load through public gateways, which learn which sites you open.')
  })
})

describe('the Nym card', () => {
  it('counts tunnels open and connecting while it runs', () => {
    const view = buildNetworksView(facts({ nym: { enabled: true, inUse: true, state: { state: 'connecting' }, tunnels: { connecting: 1, ready: 3 } } }))
    expect(card(view, 'nym')).toMatchObject({ status: 'Starting', tone: 'busy' })
    expect(card(view, 'nym')?.metrics).toEqual([{ label: 'Tunnels open', value: '3' }, { label: 'Tunnels connecting', value: '1' }])
  })

  it('says Running with no tunnel open when only the host is up', () => {
    expect(card(buildNetworksView(facts({ nym: { enabled: true, inUse: true, state: { state: 'idle' }, tunnels: { connecting: 0, ready: 0 } } })), 'nym')).toMatchObject({ status: 'Running', note: 'No tunnel is open now.' })
  })

  it('is Off and says apps are stopped, not sent direct, when the person switched it off', () => {
    expect(card(buildNetworksView(facts({ nym: { enabled: false, inUse: true, state: { state: 'unavailable', cause: 'other', reason: 'Nym is switched off' }, tunnels: { connecting: 0, ready: 0 } } })), 'nym')).toMatchObject({ status: 'Off', on: false, disabled: false, note: expect.stringContaining('not sent directly') as string })
  })

  it('says Nym is not in use, with the switch fixed, while the tunnel is the person\'s own SOCKS5 address', () => {
    expect(card(buildNetworksView(facts({ nym: { enabled: true, inUse: false, state: { state: 'off' }, tunnels: { connecting: 0, ready: 0 } } })), 'nym')).toMatchObject({ status: 'Off', disabled: true, note: expect.stringContaining('not in use') as string })
  })
})

describe('the Nym card while the default tunnel is not Nym', () => {
  const unused = (over: Partial<NetworkFacts['nym']>): NetworkFacts['nym'] => ({ enabled: true, inUse: false, state: { state: 'off' }, tunnels: { connecting: 0, ready: 0 }, ...over })

  it('names the person\'s proxy, and the tunnel they installed only when one is active', () => {
    expect(card(buildNetworksView(facts({ nym: unused({}) })), 'nym')?.note).toBe('Nym is not in use: your tunnel is your own SOCKS5 address. Choose Nym under Tunnels in Settings to use it.')
    expect(card(buildNetworksView(facts({ nym: unused({ alongside: 'Relay tunnel' }) })), 'nym')?.note).toBe('Nym is not in use: your tunnel is your own SOCKS5 address. Relay tunnel, the tunnel you installed, carries the sites that chose it. Choose Nym under Tunnels in Settings to use it.')
  })

  it('names the tunnel they installed on the card of a Nym that carries sites, too', () => {
    const inUse = card(buildNetworksView(facts({ nym: { enabled: true, inUse: true, alongside: 'Relay tunnel', state: { state: 'off' }, tunnels: { connecting: 0, ready: 0 } } })), 'nym')
    expect(inUse?.does).toContain('Relay tunnel, the tunnel you installed, carries the sites that chose it.')
  })

  it('names the tunnel they installed when that is the default, never the proxy', () => {
    const note = card(buildNetworksView(facts({ nym: unused({ instead: 'Relay tunnel, the tunnel you installed' }) })), 'nym')?.note
    expect(note).toBe('Nym is not in use: your tunnel is Relay tunnel, the tunnel you installed. Choose Nym under Tunnels in Settings to use it.')
    expect(note).not.toContain('SOCKS5')
  })
})

describe('the Nym card of a private window that always goes through Nym', () => {
  it('has its switch on and fixed, and says why', () => {
    const held = card(buildNetworksView(facts({ nym: { enabled: true, held: true, inUse: true, state: { state: 'ready' }, tunnels: { connecting: 0, ready: 1 } } })), 'nym')
    expect(held).toMatchObject({ on: true, disabled: true, status: 'Running' })
    expect(held?.does).toContain('This private window always goes through Nym, so this switch cannot be changed.')
    const other = card(buildNetworksView(facts()), 'nym')
    expect(other?.disabled).toBe(false)
    expect(other?.does).not.toContain('private window')
  })
})

describe('the dot on the toolbar button', () => {
  const card = (on: boolean, tone: 'ok' | 'busy' | 'bad' | 'idle'): { on: boolean, tone: 'ok' | 'busy' | 'bad' | 'idle' } => ({ on, tone })

  it('is none when nothing runs, green when a node runs, amber while one starts or syncs, red when one failed', () => {
    expect(dotOf([card(true, 'idle'), card(true, 'idle')])).toBe('none')
    expect(dotOf([card(true, 'ok'), card(true, 'idle')])).toBe('green')
    expect(dotOf([card(true, 'ok'), card(true, 'busy')])).toBe('amber')
    expect(dotOf([card(true, 'ok'), card(true, 'busy'), card(true, 'bad')])).toBe('red')
  })

  it('ignores a node the person switched off, whatever it says', () => {
    expect(dotOf([card(false, 'bad'), card(true, 'ok')])).toBe('green')
    expect(dotOf([card(false, 'ok')])).toBe('none')
  })

  it('is read from the cards of a view', () => {
    expect(buildNetworksView(facts({ ipfs: { enabled: true, gatewaysOn: false, state: { state: 'failed', reason: 'x' }, traffic: { active: 0, bytes: 0 } } })).dot).toBe('red')
  })
})

describe('the words for sizes and processes', () => {
  it('reads sizes as a person would', () => {
    expect(bytesWords(0)).toBe('0 bytes')
    expect(bytesWords(1536)).toBe('1.5 KB')
    expect(bytesWords(15 * 1024)).toBe('15 KB')
    expect(bytesWords(1_048_300)).toBe('1.0 MB')
    expect(bytesWords(3 * 1024 ** 3)).toBe('3.0 GB')
  })

  it('shows only the figures known of a process, and none for a process that does not run', () => {
    expect(processMetrics(undefined, NOW)).toEqual([])
    expect(processMetrics({ memoryKb: 2048 }, NOW)).toEqual([{ label: 'Memory', value: '2.0 MB' }])
    expect(processMetrics({ startedAt: NOW - 3 * 3600_000 - 5 * 60_000 }, NOW)).toEqual([{ label: 'Running for', value: '3 h 5 min' }])
  })
})

describe('a node while the whole browser is on a tunnel', () => {
  const through = (over: Partial<NetworkFacts['ipfs']>): NetworkFacts['ipfs'] => ({ enabled: true, gatewaysOn: false, state: { state: 'off' }, traffic: { active: 0, bytes: 0 }, through: { name: 'Nym', seen: "Nym's exit" }, ...over })

  it('says it runs through Nym and why that is slower, in plain words', () => {
    const view = buildNetworksView(facts({ ipfs: through({ state: { state: 'ready', peers: 0 } }) }))
    expect(card(view, 'ipfs')).toMatchObject({ status: 'Running', tone: 'ok', note: expect.stringMatching(/^Connected through Nym: .*not your address\. This is slower than a direct connection\.$/) as string })
  })

  it('says it starts through Nym and takes a little while, and that a sleeping node will connect through it', () => {
    expect(card(buildNetworksView(facts({ ipfs: through({ state: { state: 'starting' } }) })), 'ipfs')).toMatchObject({ status: 'Starting', note: 'Starting through Nym: the first connection takes a little while.' })
    expect(card(buildNetworksView(facts({ swarm: through({}) })), 'swarm')).toMatchObject({ status: 'Asleep', note: 'Asleep: it starts when a page needs it. It then connects through Nym.' })
  })

  it('says in plain words that a key from an earlier version is still kept unprotected, whatever else the Swarm card says, and says it of no other card', () => {
    const kept = { plainKeyLeft: true }
    const words = expect.stringContaining('still kept unprotected on this computer until Orivon can seal it') as string
    expect(card(buildNetworksView(facts({ swarm: { enabled: true, state: { state: 'ready', peers: 9 }, traffic: { active: 0, bytes: 0 }, ...kept } })), 'swarm')).toMatchObject({ status: 'Running', note: words })
    expect(card(buildNetworksView(facts({ swarm: { enabled: true, state: { state: 'off' }, traffic: { active: 0, bytes: 0 }, ...kept } })), 'swarm')?.note).toMatch(/^Asleep: it starts when a page needs it\. A key from an earlier version/)
    expect(card(buildNetworksView(facts({ swarm: { enabled: false, state: { state: 'off' }, traffic: { active: 0, bytes: 0 }, ...kept } })), 'swarm')).toMatchObject({ status: 'Off', note: words })
    expect(card(buildNetworksView(facts({ swarm: { ...through({}), ...kept } })), 'swarm')?.note).toMatch(/It then connects through Nym\. A key from an earlier version/)
    expect(card(buildNetworksView(facts({ swarm: { enabled: true, state: { state: 'ready', peers: 9 }, traffic: { active: 0, bytes: 0 } } })), 'swarm')?.note).toBeUndefined()
    expect(card(buildNetworksView(facts({ swarm: { enabled: true, state: { state: 'ready', peers: 9 }, traffic: { active: 0, bytes: 0 }, plainKeyLeft: false } })), 'swarm')?.note).toBeUndefined()
    expect(card(buildNetworksView(facts({ swarm: { enabled: true, state: { state: 'ready', peers: 9 }, traffic: { active: 0, bytes: 0 }, ...kept } })), 'ipfs')?.note ?? '').not.toContain('unprotected')
  })

  it('names the person\'s own tunnel when that is the one', () => {
    const view = buildNetworksView(facts({ ipfs: through({ through: { name: 'your tunnel', seen: 'your tunnel' }, state: { state: 'ready', peers: 0 } }) }))
    expect(card(view, 'ipfs')?.note).toMatch(/^Connected through your tunnel: /)
  })

  it('names the tunnel the person installed, as its peers see it', () => {
    const view = buildNetworksView(facts({ ipfs: through({ through: { name: 'Relay tunnel', seen: 'Relay tunnel' }, state: { state: 'ready', peers: 0 } }) }))
    expect(card(view, 'ipfs')?.note).toBe('Connected through Relay tunnel: its peers see Relay tunnel, not your address. This is slower than a direct connection.')
  })

  it('keeps the reason it is off or failed, and says nothing of a tunnel when the node connects directly', () => {
    expect(card(buildNetworksView(facts({ ipfs: through({ state: { state: 'off', reason: 'the tunnel cannot carry it' } }) })), 'ipfs')).toMatchObject({ status: 'Off', note: 'the tunnel cannot carry it.' })
    expect(card(buildNetworksView(facts({ ipfs: through({ state: { state: 'failed', reason: 'it stopped' } }) })), 'ipfs')).toMatchObject({ status: 'Not running', note: 'it stopped.' })
    const direct = { enabled: true, gatewaysOn: false, state: { state: 'ready', peers: 0 } as const, traffic: { active: 0, bytes: 0 } }
    expect(card(buildNetworksView(facts({ ipfs: direct })), 'ipfs')?.note).toBeUndefined()
  })
})

describe('the integrations that do not work', () => {
  const fact = (id: string, health: IntegrationFacts['health']): IntegrationFacts => ({ id, name: `Row ${id}`, typeWords: 'Ethereum node', health })

  it('has no card while every integration works, is starting or is turned off', () => {
    expect(integrationCards([fact('a', { status: 'working' }), fact('b', { status: 'starting' }), fact('c', { status: 'off' })])).toEqual([])
    expect(buildNetworksView(facts()).integrations).toEqual([])
  })

  it('carries the mark of a built-in row, and none for an installed integration', () => {
    const working = { status: 'needs-setup', reason: 'no Bitcoin node' } as const
    const cards = integrationCards([{ ...fact(MNEMONIC_ACCOUNT_ID, working), icon: 'orivon' }, fact('https://site.example#coin', working)])
    expect(cards.map((entry) => entry.icon)).toEqual(['orivon', undefined])
    expect(cards[1]).not.toHaveProperty('icon')
  })

  it('names a failing one with why, and one that waits for the person with what it needs', () => {
    const cards = integrationCards([
      fact('a', { status: 'failing', reason: 'did not answer 3 times', since: 1, strikes: 3 }),
      fact('b', { status: 'needs-setup', reason: 'no Bitcoin node' })
    ])
    expect(cards).toEqual([
      { id: 'a', name: 'Row a', typeWords: 'Ethereum node', state: 'Failing: did not answer 3 times', tone: 'bad' },
      { id: 'b', name: 'Row b', typeWords: 'Ethereum node', state: 'Needs setup: no Bitcoin node', tone: 'busy' }
    ])
  })

  it('says that Orivon could not start an integration, not that the person owes a setup', () => {
    expect(integrationCards([
      fact('a', { status: 'needs-setup', reason: 'Could not start in the background', startFailed: true }),
      fact('b', { status: 'needs-setup', reason: 'Too many integrations run in the background' })
    ])).toEqual([
      { id: 'a', name: 'Row a', typeWords: 'Ethereum node', state: 'Could not start in the background', tone: 'busy' },
      { id: 'b', name: 'Row b', typeWords: 'Ethereum node', state: 'Needs setup: Too many integrations run in the background', tone: 'busy' }
    ])
  })

  it('names an integration that waits for the person to accept its publisher, with the two buttons that answer it', () => {
    expect(integrationCards([fact('a', { status: 'needs-ok', reason: 'new publisher' })])).toEqual([
      { id: 'a', name: 'Row a', typeWords: 'Ethereum node', state: 'Needs your OK: new publisher', tone: 'busy', needsOk: true }
    ])
    expect(buildNetworksView(facts({ integrations: [fact('a', { status: 'needs-ok', reason: 'publisher not recorded' })] })).dot).toBe('amber')
  })

  it('offers Import a recovery phrase on the built-in Account while it needs setup, and on no other card', () => {
    const waiting = { status: 'needs-setup', reason: 'no OS keyring' } as const
    expect(integrationCards([fact(MNEMONIC_ACCOUNT_ID, waiting)])).toMatchObject([{ id: MNEMONIC_ACCOUNT_ID, importPhrase: true }])
    expect(integrationCards([fact(MNEMONIC_ACCOUNT_ID, { status: 'failing', reason: 'x', since: 1, strikes: 3 }), fact('b', waiting)]).some((card) => card.importPhrase === true)).toBe(false)
  })

  it('draws a declaration once, however many codes it answers', () => {
    const health = { status: 'failing', reason: 'stopped 3 times', since: 1, strikes: 3 } as const
    expect(integrationCards([fact('a', health), fact('a', health)])).toHaveLength(1)
  })

  it('turns the toolbar dot amber while any card shows, and leaves red to a node that failed', () => {
    const waiting = [fact('a', { status: 'needs-setup', reason: 'no Bitcoin node' })]
    expect(buildNetworksView(facts({ integrations: waiting })).dot).toBe('amber')
    expect(buildNetworksView(facts({ integrations: waiting, ipfs: { enabled: true, gatewaysOn: false, state: { state: 'ready', peers: 1 }, traffic: { active: 0, bytes: 0 } } })).dot).toBe('amber')
    expect(buildNetworksView(facts({ integrations: waiting, ipfs: { enabled: true, gatewaysOn: false, state: { state: 'failed', reason: 'x' }, traffic: { active: 0, bytes: 0 } } })).dot).toBe('red')
    expect(dotOf([], [{}])).toBe('amber')
    expect(dotOf([])).toBe('none')
  })
})

describe('Gnosis Chain\'s light client in a report', () => {
  const reading = (gnosis: LightClientView['gnosis'], over: Partial<NetworkFacts['lightClient']> = {}): ReturnType<typeof gnosisReading> => gnosisReading({ view: VIEW(gnosis === undefined ? {} : { gnosis }), enabled: true, forcedOff: false, ...over })

  it('is a reading with no card on the popup, which stays the four it was', () => {
    expect(buildNetworksView(facts()).cards).toHaveLength(4)
    expect(reading(undefined).id).toBe('gnosis')
  })

  it('is asleep until something has read the chain, and while it is off between reads', () => {
    expect(reading(undefined)).toEqual({ id: 'gnosis', status: 'Asleep', tone: 'idle', on: true })
    expect(reading({ state: 'off', summary: '' })).toMatchObject({ status: 'Asleep', tone: 'idle' })
  })

  it('says what it is doing in the words of the other nodes', () => {
    expect(reading({ state: 'starting', summary: '' })).toMatchObject({ status: 'Starting', tone: 'busy' })
    expect(reading({ state: 'syncing', summary: '' })).toMatchObject({ status: 'Syncing', tone: 'busy' })
    expect(reading({ state: 'synced', summary: '' })).toMatchObject({ status: 'Running', tone: 'ok' })
    expect(reading({ state: 'failed', summary: 'Failed: a reason' })).toMatchObject({ status: 'Not running', tone: 'bad' })
  })

  it('holds no summary, so no reason, address or message can reach a report through it', () => {
    expect(Object.keys(reading({ state: 'failed', summary: 'Failed: https://secret.example/KEY' })).sort()).toEqual(['id', 'on', 'status', 'tone'])
  })

  it('is off with the light client, whether the person switched it off or this run was started without it', () => {
    expect(reading({ state: 'synced', summary: '' }, { enabled: false })).toEqual({ id: 'gnosis', status: 'Off', tone: 'idle', on: false })
    expect(reading(undefined, { forcedOff: true })).toMatchObject({ status: 'Off', on: false })
  })
})

