import { describe, expect, it } from 'vitest'
import { LOAD_ORDER_PLACE } from '../../../protocols/resolution/load-order.js'
import { buildNetworksView, bytesWords, dotOf, integrationCards, processMetrics } from '../networks-view.js'
import type { IntegrationFacts, NetworkFacts, NodeFacts } from '../networks-view.js'

const NOW = 1_000_000_000_000

/** A node that runs on this computer, as its row says: switched on, working, and no host process yet. */
const node = (id: string, over: Partial<NodeFacts> = {}): NodeFacts => ({ id, name: `Node ${id}`, health: { status: 'working' }, on: true, read: true, started: false, ...over })

function facts (over: Partial<NetworkFacts> = {}): NetworkFacts {
  return {
    now: NOW,
    integrations: [],
    nodes: [node('https://one.example#node'), node('https://two.example#node')],
    nym: { enabled: true, inUse: true, state: { state: 'off' }, tunnels: { connecting: 0, ready: 0 } },
    ...over
  }
}

const card = (view: ReturnType<typeof buildNetworksView>, id: string) => view.cards.find((candidate) => candidate.id === id)
const ONE = 'https://one.example#node'
const only = (over: Partial<NodeFacts>): NetworkFacts => facts({ nodes: [node(ONE, over)] })
const WORDS_FILE = 'A file of your integrations cannot be used, so this switch cannot be changed. Integrations, Health says which file and how to go on.'

describe('the cards', () => {
  it('are one for each node row that runs on this computer, in the registry\'s order, then the Nym tunnel', () => {
    expect(buildNetworksView(facts()).cards.map((entry) => entry.name)).toEqual(['Node https://one.example#node', 'Node https://two.example#node', 'Nym tunnel'])
    expect(buildNetworksView(facts()).cards.map((entry) => entry.id)).toEqual(['https://one.example#node', 'https://two.example#node', 'nym'])
    expect(buildNetworksView(facts({ nodes: [] })).cards.map((entry) => entry.id)).toEqual(['nym'])
  })

  it('draw a node with the words and the icon its package and its install gave, and the Nym tunnel with its bundled mark', () => {
    const view = buildNetworksView(only({ summary: 'Reads pages from its network.', iconUrl: 'data:image/png;base64,AAAA' }))
    expect(card(view, ONE)).toMatchObject({ does: 'Reads pages from its network.', iconUrl: 'data:image/png;base64,AAAA' })
    expect(card(view, ONE)).not.toHaveProperty('icon')
    expect(card(view, 'nym')?.icon).toBe('nym')
    expect(card(buildNetworksView(only({})), ONE)).toMatchObject({ does: '' })
  })

  it('say Asleep for a node that is on and not needed yet, with how it wakes, and show no figures', () => {
    const view = buildNetworksView(facts())
    expect(card(view, ONE)).toMatchObject({ status: 'Asleep', tone: 'idle', note: 'Asleep: it starts when a page needs it.', metrics: [] })
    expect(card(view, 'nym')).toMatchObject({ status: 'Asleep', note: expect.stringContaining('starts when a site') as string })
    expect(view.dot).toBe('none')
  })
})

describe('the card of a node', () => {
  it('shows the memory, CPU and running time of its host process while it runs', () => {
    const view = buildNetworksView(only({ started: true, process: { memoryKb: 100 * 1024, cpuPercent: 4.4, startedAt: NOW - 30_000 } }))
    expect(card(view, ONE)).toMatchObject({ status: 'Running', tone: 'ok', on: true, disabled: false })
    expect(card(view, ONE)?.metrics).toEqual([{ label: 'Memory', value: '100 MB' }, { label: 'CPU', value: '4%' }, { label: 'Running for', value: '30 s' }])
    expect(view.dot).toBe('green')
  })

  it('says Starting while its host starts, and Not running with the reason when it failed, which turns the dot red', () => {
    expect(card(buildNetworksView(only({ health: { status: 'starting' } })), ONE)).toMatchObject({ status: 'Starting', tone: 'busy' })
    const failed = buildNetworksView(only({ health: { status: 'failing', reason: 'it trapped', since: 1, strikes: 3 } }))
    expect(card(failed, ONE)).toMatchObject({ status: 'Not running', tone: 'bad', note: 'it trapped.' })
    expect(failed.dot).toBe('red')
    expect(failed.integrations).toEqual([])
  })

  it('says Not running for a node Orivon could not start, and Needs setup, with what it waits for, for one that waits for the person', () => {
    expect(card(buildNetworksView(only({ health: { status: 'needs-setup', reason: 'Could not start in the background', startFailed: true } })), ONE)).toMatchObject({ status: 'Not running', tone: 'bad', note: 'Could not start in the background.' })
    expect(card(buildNetworksView(only({ health: { status: 'needs-setup', reason: 'no Gnosis node' } })), ONE)).toMatchObject({ status: 'Needs setup', tone: 'busy', note: 'no Gnosis node.' })
    expect(card(buildNetworksView(only({ health: { status: 'needs-ok', reason: 'new publisher' } })), ONE)).toMatchObject({ status: 'Needs your OK', tone: 'busy', note: 'new publisher.' })
  })

  it('says Off with the reason when its health says it is off for one, without counting it as failed', () => {
    const view = buildNetworksView(only({ health: { status: 'off', reason: 'Turned off by Orivon' } }))
    expect(card(view, ONE)).toMatchObject({ status: 'Off', tone: 'idle', note: 'Turned off by Orivon.' })
    expect(view.dot).toBe('none')
  })

  it('holds the switch and says why while a file of the registry cannot be used, whatever else the card says', () => {
    expect(card(buildNetworksView(only({ unusable: true, started: true })), ONE)).toMatchObject({ on: true, disabled: true, status: 'Running', note: WORDS_FILE })
    expect(card(buildNetworksView(only({ unusable: true, on: false })), ONE)).toMatchObject({ on: false, disabled: true, note: expect.stringMatching(/^Switched off: .* A file of your integrations cannot be used/) as string })
    expect(card(buildNetworksView(only({ unusable: true, health: { status: 'failing', reason: 'it trapped', since: 1, strikes: 3 } })), ONE)).toMatchObject({ disabled: true, note: `it trapped. ${WORDS_FILE}` })
    expect(card(buildNetworksView(only({})), ONE)).toMatchObject({ disabled: false })
  })

  it('says one thing of a node that is switched off, whoever made it: the rows that read through it are Off', () => {
    const view = buildNetworksView(facts({ nodes: [node(ONE, { on: false }), node('https://two.example#node', { on: false, health: { status: 'off' } })] }))
    for (const entry of view.cards.slice(0, 2)) {
      expect(entry).toMatchObject({ status: 'Off', tone: 'idle', on: false, note: `Switched off: the rows that read through it are Off in ${LOAD_ORDER_PLACE.words}, so nothing is read from it.` })
    }
    expect(view.dot).toBe('none')
  })

  it('does not call a node a gateways matter: the words never say a source takes over from it', () => {
    expect(card(buildNetworksView(only({ on: false })), ONE)?.note).not.toContain('gateway')
  })

  it('says only that it is off for a node no row reads through, and is Off, not needing setup, while the rows that read through it are Off', () => {
    expect(card(buildNetworksView(only({ on: false, read: false })), ONE)?.note).toBe('Switched off.')
    expect(card(buildNetworksView(only({ on: false, health: { status: 'needs-setup', reason: `Turned off in ${LOAD_ORDER_PLACE.words}`, heldOff: true } })), ONE)).toMatchObject({ status: 'Off', tone: 'idle' })
  })

  it('says its own row is turned off in Integrations, with the switch Off so a press turns it on, when a row that reads through it stayed On', () => {
    const view = buildNetworksView(only({ health: { status: 'off' } }))
    expect(card(view, ONE)).toMatchObject({ status: 'Off', tone: 'idle', on: false, disabled: false, note: 'Node https://one.example#node is turned off in Integrations.' })
    expect(view.dot).toBe('none')
    expect(card(buildNetworksView(only({ health: { status: 'off' }, unusable: true })), ONE)).toMatchObject({ on: false, disabled: true })
    expect(card(buildNetworksView(only({ health: { status: 'off', reason: 'Turned off by Orivon: revoked' } })), ONE)).toMatchObject({ status: 'Off', on: true, note: 'Turned off by Orivon: revoked.' })
  })

  it('shows a node that is off by its health while its switch stands on, as Off', () => {
    expect(card(buildNetworksView(only({ health: { status: 'needs-setup', reason: 'x', heldOff: true } })), ONE)).toMatchObject({ status: 'Off' })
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
    expect(buildNetworksView(only({ health: { status: 'failing', reason: 'x', since: 1, strikes: 3 } })).dot).toBe('red')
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
  const through = (name: string, seen: string, over: Partial<NodeFacts> = {}): NetworkFacts => only({ through: { name, seen }, ...over })

  it('says it runs through Nym and why that is slower, in plain words', () => {
    const view = buildNetworksView(through('Nym', "Nym's exit", { started: true }))
    expect(card(view, ONE)).toMatchObject({ status: 'Running', tone: 'ok', note: expect.stringMatching(/^Connected through Nym: .*not your address\. This is slower than a direct connection\.$/) as string })
  })

  it('says it starts through Nym and takes a little while, and that a sleeping node will connect through it', () => {
    expect(card(buildNetworksView(through('Nym', "Nym's exit", { health: { status: 'starting' } })), ONE)).toMatchObject({ status: 'Starting', note: 'Starting through Nym: the first connection takes a little while.' })
    expect(card(buildNetworksView(through('Nym', "Nym's exit")), ONE)).toMatchObject({ status: 'Asleep', note: 'Asleep: it starts when a page needs it. It then connects through Nym.' })
  })

  it('names the person\'s own tunnel when that is the one, and the tunnel the person installed as its peers see it', () => {
    expect(card(buildNetworksView(through('your tunnel', 'your tunnel', { started: true })), ONE)?.note).toMatch(/^Connected through your tunnel: /)
    expect(card(buildNetworksView(through('Relay tunnel', 'Relay tunnel', { started: true })), ONE)?.note).toBe('Connected through Relay tunnel: its peers see Relay tunnel, not your address. This is slower than a direct connection.')
  })

  it('keeps the reason it failed, and says nothing of a tunnel when the node connects directly', () => {
    expect(card(buildNetworksView(through('Nym', "Nym's exit", { health: { status: 'failing', reason: 'it stopped', since: 1, strikes: 3 } })), ONE)).toMatchObject({ status: 'Not running', note: 'it stopped.' })
    expect(card(buildNetworksView(only({ started: true })), ONE)?.note).toBeUndefined()
  })
})

describe('a node at the system\'s proxy', () => {
  const at = (atProxy: NonNullable<NodeFacts['atProxy']>, over: Partial<NodeFacts> = {}): NetworkFacts => only({ atProxy, started: true, ...over })

  it('runs through it, as the pages do', () => {
    expect(card(buildNetworksView(at('through')), ONE)).toMatchObject({ status: 'Running', tone: 'ok', note: 'Connected through your system\'s proxy, as your pages are.' })
  })

  it('gets no further while it asks for a sign-in, and says which kind of answer is wanting', () => {
    expect(card(buildNetworksView(at('sign-in')), ONE)).toMatchObject({ status: 'Starting', tone: 'busy', note: expect.stringContaining('asks for a sign-in, and it has not been given one') as string })
    expect(card(buildNetworksView(at('sign-in-kind')), ONE)).toMatchObject({ status: 'Starting', tone: 'busy', note: expect.stringContaining('of a kind this node cannot give it') as string })
  })

  it('says why it failed, and that it sleeps, before anything of the proxy', () => {
    expect(card(buildNetworksView(at('sign-in', { health: { status: 'failing', reason: 'it stopped', since: 1, strikes: 3 } })), ONE)).toMatchObject({ status: 'Not running', note: 'it stopped.' })
    expect(card(buildNetworksView(at('through', { started: false })), ONE)).toMatchObject({ status: 'Asleep' })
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
    const cards = integrationCards([{ ...fact('builtin:some-row', working), icon: 'orivon' }, fact('https://site.example#coin', working)])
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
      fact('b', { status: 'needs-setup', reason: 'Waiting for a key' })
    ])).toEqual([
      { id: 'a', name: 'Row a', typeWords: 'Ethereum node', state: 'Could not start in the background', tone: 'busy' },
      { id: 'b', name: 'Row b', typeWords: 'Ethereum node', state: 'Needs setup: Waiting for a key', tone: 'busy' }
    ])
  })

  it('names an integration that waits for the person to accept its publisher, with the two buttons that answer it', () => {
    expect(integrationCards([fact('a', { status: 'needs-ok', reason: 'new publisher' })])).toEqual([
      { id: 'a', name: 'Row a', typeWords: 'Ethereum node', state: 'Needs your OK: new publisher', tone: 'busy', needsOk: true }
    ])
    expect(buildNetworksView(facts({ integrations: [fact('a', { status: 'needs-ok', reason: 'publisher not recorded' })] })).dot).toBe('amber')
  })

  it('draws a declaration once, however many codes it answers', () => {
    const health = { status: 'failing', reason: 'stopped 3 times', since: 1, strikes: 3 } as const
    expect(integrationCards([fact('a', health), fact('a', health)])).toHaveLength(1)
  })

  it('turns the toolbar dot amber while a card waits for the person, and red for a node that failed', () => {
    const waiting = [fact('a', { status: 'needs-setup', reason: 'no Bitcoin node' })]
    expect(buildNetworksView(facts({ integrations: waiting })).dot).toBe('amber')
    expect(buildNetworksView(facts({ integrations: waiting, nodes: [node(ONE, { started: true })] })).dot).toBe('amber')
    expect(buildNetworksView(facts({ integrations: waiting, nodes: [node(ONE, { health: { status: 'failing', reason: 'x', since: 1, strikes: 3 } })] })).dot).toBe('red')
    expect(dotOf([], [{ tone: 'busy' }])).toBe('amber')
    expect(dotOf([])).toBe('none')
  })

  it('turns the toolbar dot red while an integration card says it is failing, and back to amber or none as it recovers', () => {
    const failing = fact('a', { status: 'failing', reason: 'did not answer 3 times', since: 1, strikes: 3 })
    const waiting = fact('b', { status: 'needs-setup', reason: 'no Bitcoin node' })
    expect(buildNetworksView(facts({ integrations: [failing] })).dot).toBe('red')
    // A card that waits beside one that fails does not hide it, and one that fails is red whatever the nodes do.
    expect(buildNetworksView(facts({ integrations: [waiting, failing] })).dot).toBe('red')
    expect(buildNetworksView(facts({ integrations: [failing], nodes: [node(ONE, { started: true })] })).dot).toBe('red')
    expect(buildNetworksView(facts({ integrations: [waiting] })).dot).toBe('amber')
    expect(buildNetworksView(facts({ integrations: [fact('a', { status: 'working' })] })).dot).toBe('none')
    expect(dotOf([], [{ tone: 'bad' }])).toBe('red')
    expect(dotOf([], [{ tone: 'busy' }, { tone: 'bad' }])).toBe('red')
  })
})
