import { describe, expect, it } from 'vitest'
import type { BrowserTunnel, SiteInfo, SiteTunnel } from '../../main/permissions/site-info.js'
import { BROWSER_FAILED, BROWSER_LABEL, BROWSER_PROMPT, NODES_LINE, asksBeforeBrowser, browserListModel, firstPanelLabel, initialPanel, keptWords, nodesLabel } from '../site-info/browser-wide-model.js'
import { HELD_LINE, NYM_OFF_LINE, PROXY_UNSET_LINE } from '../site-info/tunnels-model.js'
import { ownRequestsWords, removedTunnelWords } from '../pages/shared/tunnel-words.js'

// The Browser-wide panel of the tunnels popup as data: which panel opens, what the two tabs are called, the rows of the whole
// browser's tunnel, the switch for the nodes and what the prompt lists.

const PROXY = { address: '127.0.0.1:9050', users: { sites: 0, apps: 0, tabs: 0, everything: false } }
const tunnel: SiteTunnel = { via: null, following: true, subject: 'site', blocked: {}, notices: {}, nodeOnly: false, unreadable: false, defaultKind: 'nym', proxy: PROXY }
const NODES = ['Alpha', 'Beta']
const browser: BrowserTunnel = { via: null, defaultKind: 'nym', nodes: false, nodeNames: NODES, blocked: {}, proxy: PROXY, unreadable: false, tabs: [] }
const base: SiteInfo = {
  origin: 'https://example.com', displayOrigin: 'example.com', claimedName: undefined, homeDomain: undefined, update: undefined, asked: true,
  capabilityRows: [], pickedPathRows: [], consentGranularity: 'all-or-nothing', extensionsOnSite: [], uses: [], chosen: [], tunnel, tunnelKind: 'nym', everywhere: false, browserTunnel: browser
}
const info = (patch: Partial<SiteInfo> = {}): SiteInfo => ({ ...base, ...patch })
/** A page with no tunnel of its own: this computer. */
const noTunnel = (patch: Partial<SiteInfo> = {}): SiteInfo => {
  const { tunnel: _omitted, ...rest } = { ...base, ...patch }
  return rest
}
const withBrowser = (patch: Partial<BrowserTunnel>, rest: Partial<SiteInfo> = {}): SiteInfo => info({ browserTunnel: { ...browser, ...patch }, ...rest })
const noView = { pending: undefined }
const row = (model: ReturnType<typeof browserListModel>, id: 'nym' | 'socks5' | 'integration') => model.rows.find((one) => one.kind.id === id)

describe('which panel opens', () => {
  it('is the first panel while the whole browser is not on a tunnel', () => {
    expect(initialPanel(info())).toBe('first')
    expect(initialPanel(noTunnel())).toBe('first')
  })

  it('is Browser-wide while the whole browser is on a tunnel and the page has no choice of its own', () => {
    expect(initialPanel(info({ everywhere: true }))).toBe('browser')
    expect(initialPanel(info({ everywhere: true, tunnel: { ...tunnel, following: true, via: 'nym' } }))).toBe('browser')
    expect(initialPanel(noTunnel({ everywhere: true }))).toBe('browser')
  })

  it('is the first panel for a page with a choice of its own, a tunnel or none, even with the whole browser on a tunnel', () => {
    expect(initialPanel(info({ everywhere: true, tunnel: { ...tunnel, following: false, via: 'socks5' } }))).toBe('first')
    expect(initialPanel(info({ everywhere: true, tunnel: { ...tunnel, subject: 'tab', following: false, via: null, tabChoice: 'direct' } }))).toBe('first')
  })

  it('is the first panel in a window held to a tunnel, whose rows are fixed there', () => {
    expect(initialPanel(info({ everywhere: true, tunnelHeld: 'nym' }))).toBe('first')
  })

  it('is Browser-wide for the popup of a page of the shell, which has no first panel, whatever the browser is on', () => {
    expect(initialPanel(noTunnel({ browserOnly: true, origin: '' }))).toBe('browser')
    expect(initialPanel(noTunnel({ browserOnly: true, everywhere: true, tunnelHeld: 'nym' }))).toBe('browser')
  })

  it('is the first panel when routes are not running, so there is no Browser-wide panel to open', () => {
    const { browserTunnel: _omitted, ...bare } = info({ everywhere: true })
    expect(initialPanel(bare)).toBe('first')
  })
})

describe('what the first tab is called', () => {
  it('says what its switches act on: a tab, whose rows a website in it is set by, or a Web3site kept offline', () => {
    expect(firstPanelLabel(info({ tunnel: { ...tunnel, subject: 'tab' } }))).toBe('This tab')
    expect(firstPanelLabel(info()), 'a website\'s page that is not about the tab (its session decides) is still the tab\'s').toBe('This tab')
    expect(firstPanelLabel(info({ tunnel: { ...tunnel, subject: 'app' } }))).toBe('This site')
  })

  it('says this tab where the page has no tunnel at all, as this computer has none', () => {
    expect(firstPanelLabel(noTunnel())).toBe('This tab')
  })

  it('names the second tab Browser-wide', () => {
    expect(BROWSER_LABEL).toBe('Browser-wide')
  })
})

describe('the rows of the whole browser\'s tunnel', () => {
  it('are Nym and the proxy, both off while the browser is on no tunnel, with no line and no note', () => {
    const model = browserListModel(info(), noView)
    expect(model.rows.map((one) => [one.kind.id, one.on, one.disabled])).toEqual([['nym', false, false], ['socks5', false, false]])
    expect(model.rows.map((one) => one.state.text)).toEqual(['', ''])
    expect(model.notes).toEqual([])
    expect(model.empty).toBeNull()
  })

  it('light the tunnel the browser is on and say what it does for the browser, in the words of a browser', () => {
    const model = browserListModel(withBrowser({ via: 'socks5', route: 'ok' }), noView)
    expect(row(model, 'socks5')).toMatchObject({ on: true, state: { text: 'This browser\'s traffic goes through your tunnel.', down: false } })
    expect(row(model, 'nym')).toMatchObject({ on: false, state: { text: '' } })
    const down = browserListModel(withBrowser({ via: 'socks5', route: 'down' }), noView)
    expect(row(down, 'socks5')?.state).toEqual({ text: 'Your tunnel is not answering, so this browser\'s traffic is stopped.', down: true })
    const nym = browserListModel(withBrowser({ via: 'nym', route: 'ok', nym: { state: 'ready' } }), noView)
    expect(row(nym, 'nym')?.state.text).toContain('This browser\'s traffic goes through Nym.')
  })

  it('show the switch moved while the prompt is open, as the storage notice does for a site', () => {
    const model = browserListModel(withBrowser({ via: null, tabs: [{ title: 'A', choice: 'nym' }] }), { pending: 'socks5' })
    expect(row(model, 'socks5')?.on).toBe(true)
    expect(row(model, 'nym')?.on).toBe(false)
  })

  it('cannot take a tunnel that cannot be used, and say why, as the first panel does', () => {
    const noProxy = browserListModel(withBrowser({ blocked: { socks5: 'no-proxy' }, proxy: { ...PROXY, address: '' } }), noView)
    expect(row(noProxy, 'socks5')).toMatchObject({ disabled: false, pressOpensEditor: true })
    expect(row(noProxy, 'socks5')?.address).toMatchObject({ saved: '', editing: true })
    const nymOff = browserListModel(withBrowser({ blocked: { nym: 'nym-off' } }), noView)
    expect(row(nymOff, 'nym')).toMatchObject({ disabled: true, state: { text: NYM_OFF_LINE, down: true } })
    expect(PROXY_UNSET_LINE).toBe('No proxy address is set.')
  })

  it('keep the lit tunnel switchable off even when it can no longer be used', () => {
    const model = browserListModel(withBrowser({ via: 'nym', blocked: { nym: 'nym-off' } }), noView)
    expect(row(model, 'nym')).toMatchObject({ on: true, disabled: false })
  })

  it('show Nym on and both rows fixed in a window held to Nym, with the line that says why', () => {
    const model = browserListModel(withBrowser({ via: 'nym' }, { tunnelHeld: 'nym', everywhere: true }), noView)
    expect(row(model, 'nym')).toMatchObject({ on: true, disabled: true })
    expect(row(model, 'socks5')).toMatchObject({ on: false, disabled: true })
    expect(model.notes.map((note) => note.text)).toContain(HELD_LINE)
  })

  it('are fixed, with the reason, while the tunnel settings cannot be read', () => {
    const model = browserListModel(withBrowser({ via: 'nym', unreadable: true }, { everywhere: true }), noView)
    expect(model.rows.every((one) => one.disabled)).toBe(true)
    expect(model.notes[0]).toMatchObject({ down: true })
    expect(model.notes[0]?.text).toContain('could not read your tunnel settings')
  })

  it('say nothing of a site, a tab or an app: no extensions, no storage, no updates, no tab note', () => {
    const model = browserListModel(withBrowser({ via: 'nym' }, { tunnel: { ...tunnel, subject: 'tab', following: false, via: 'socks5', tabChoice: 'socks5' }, extensionsOnSite: ['uBlock Origin'] }), noView)
    expect(model.notes).toEqual([])
  })

  it('open the proxy\'s address and ask before a change that sites and apps feel, from the browser\'s facts', () => {
    const users = { sites: 2, apps: 1, tabs: 0, everything: false }
    const model = browserListModel(withBrowser({ proxy: { address: '127.0.0.1:9050', users } }), { pending: undefined, editor: { text: '127.0.0.1:9150', error: null, confirm: true } })
    expect(row(model, 'socks5')?.address?.confirm).toContain('3 sites go through your proxy')
  })

  it('end in the one link to Tunnels settings, with no hint of its own', () => {
    expect(browserListModel(info(), noView)).not.toHaveProperty('hint')
  })

  it('ask before a change that only tabs feel, from the browser\'s facts', () => {
    const users = { sites: 0, apps: 0, tabs: 2, everything: false }
    const model = browserListModel(withBrowser({ proxy: { address: '127.0.0.1:9050', users } }), { pending: undefined, editor: { text: '127.0.0.1:9150', error: null, confirm: true } })
    expect(row(model, 'socks5')?.address?.confirm).toContain('2 tabs go through your proxy')
  })
})

describe('the installed tunnel in the rows of the whole browser\'s tunnel', () => {
  const TOR = { name: 'Tor', origin: 'https://tor.example' }

  it('is a third row after Nym and the proxy while one is active, named as it named itself and off until the browser is on it', () => {
    const model = browserListModel(withBrowser({ integration: TOR }), noView)
    expect(model.rows.map((one) => [one.kind.id, one.on, one.disabled])).toEqual([['nym', false, false], ['socks5', false, false], ['integration', false, false]])
    expect(row(model, 'integration')).toMatchObject({ kind: { id: 'integration', name: 'Tor' }, from: 'from https://tor.example' })
  })

  it('is not a row while none is active', () => {
    expect(browserListModel(withBrowser({}), noView).rows.map((one) => one.kind.id)).toEqual(['nym', 'socks5'])
  })

  it('is lit while the browser is on it, and says what it does for the browser', () => {
    const model = browserListModel(withBrowser({ via: 'integration', integration: TOR, route: 'ok' }), noView)
    expect(row(model, 'integration')?.on).toBe(true)
    expect(row(model, 'integration')?.state.text).toContain('This browser\'s traffic goes through your tunnel.')
    expect(row(model, 'nym')?.on).toBe(false)
  })

  it('shows its switch moved while the question is open', () => {
    const model = browserListModel(withBrowser({ via: 'nym', integration: TOR }), { pending: 'integration' })
    expect(row(model, 'integration')?.on).toBe(true)
    expect(row(model, 'nym')?.on).toBe(false)
  })

  it('is fixed in a held window and while the settings cannot be read, like the other two', () => {
    const held = browserListModel(withBrowser({ via: 'nym', integration: TOR }, { tunnelHeld: 'nym' }), noView)
    expect(row(held, 'integration')).toMatchObject({ on: false, disabled: true })
    const unreadable = browserListModel(withBrowser({ via: 'nym', unreadable: true, integration: TOR }), noView)
    expect(row(unreadable, 'integration')?.disabled).toBe(true)
  })

  it('says, once it was removed, what the browser uses again', () => {
    const removed = { name: 'Tor', builtIn: 'nym' as const }
    expect(browserListModel(withBrowser({ removed }), noView).notes.map((note) => note.text)).toContain(removedTunnelWords(removed))
    expect(browserListModel(withBrowser({ removed: { ...removed, stillInstalled: true } }), noView).notes.map((note) => note.text)).toContain('Tor is no longer your tunnel, so sites use Nym again.')
  })

  it('asks before the browser depends on it, with no tab keeping a choice of its own, and says what Orivon\'s own requests then rely on', () => {
    const browserWith = { ...browser, integration: TOR }
    expect(asksBeforeBrowser(browserWith, 'integration')).toBe(true)
    expect(asksBeforeBrowser(browserWith, 'nym')).toBe(false)
    expect(asksBeforeBrowser(browserWith, null)).toBe(false)
    const prompt = browserListModel(withBrowser({ integration: TOR }), { pending: 'integration' }).prompt
    expect(prompt).toEqual({ text: '', tabs: [], installed: ownRequestsWords('Tor') })
  })

  it('asks about the tabs and about its own requests together when both apply, and names the installed tunnel a tab keeps', () => {
    const tabs: BrowserTunnel['tabs'] = [{ title: 'News', choice: 'integration' }, { title: 'Bank', choice: 'direct' }]
    const prompt = browserListModel(withBrowser({ integration: TOR, tabs }), { pending: 'integration' }).prompt
    expect(prompt).toMatchObject({ text: BROWSER_PROMPT, installed: ownRequestsWords('Tor') })
    expect(prompt?.tabs).toEqual([{ title: 'News', kept: 'Tor' }, { title: 'Bank', kept: 'Direct' }])
    const other = browserListModel(withBrowser({ integration: TOR, tabs }), { pending: 'nym' }).prompt
    expect(other).toMatchObject({ text: BROWSER_PROMPT })
    expect(other).not.toHaveProperty('installed')
  })

  it('names a tab\'s choice of it as the tunnel you installed once it is gone', () => {
    expect(keptWords('integration', { name: 'Tor', origin: 'https://tor.example' })).toBe('Tor')
    expect(keptWords('integration')).toBe('The tunnel you installed')
  })
})

describe('the switch for the nodes', () => {
  it('is on the Browser-wide panel only, worded as the owner asked, naming the nodes that run on this computer', () => {
    expect(NODES_LINE).toBe('More private, but pages from these networks load more slowly.')
    expect(browserListModel(info(), noView).nodes).toMatchObject({ label: 'Also use for Alpha and Beta nodes', line: NODES_LINE })
  })

  it('names one node, two and three the way a sentence does', () => {
    expect(nodesLabel(['Alpha'])).toBe('Also use for Alpha node')
    expect(nodesLabel(['Alpha', 'Beta'])).toBe('Also use for Alpha and Beta nodes')
    expect(nodesLabel(['Alpha', 'Beta', 'Gamma'])).toBe('Also use for Alpha, Beta and Gamma nodes')
  })

  it('is not there while no network node runs, since it would switch nothing', () => {
    const { nodeNames: _omitted, ...bare } = browser
    expect(browserListModel(info({ browserTunnel: bare }), noView).nodes).toBeNull()
  })

  it('is there while network nodes run and none says it runs on this computer, worded as Settings words the nodes, and still moves', () => {
    expect(nodesLabel([])).toBe('Also use for network nodes')
    expect(browserListModel(withBrowser({ nodeNames: [], via: 'nym', nodes: false }), noView).nodes).toMatchObject({ label: 'Also use for network nodes', line: NODES_LINE, on: false, disabled: false })
    expect(browserListModel(withBrowser({ nodeNames: [], via: null, nodes: true }), noView).nodes).toMatchObject({ label: 'Also use for network nodes', on: true, disabled: false })
  })

  it('cannot be turned on while no tunnel is on browser-wide, and can still be turned off when it is saved on, because the nodes keep their rule about tunnelled sites then', () => {
    expect(browserListModel(withBrowser({ via: null, nodes: false }), noView).nodes).toMatchObject({ on: false, disabled: true })
    expect(browserListModel(withBrowser({ via: null, nodes: true }), noView).nodes).toMatchObject({ on: true, disabled: false })
  })

  it('moves while a tunnel is on browser-wide, and shows what is saved', () => {
    expect(browserListModel(withBrowser({ via: 'nym', nodes: false }), noView).nodes).toMatchObject({ on: false, disabled: false })
    expect(browserListModel(withBrowser({ via: 'socks5', nodes: true }), noView).nodes).toMatchObject({ on: true, disabled: false })
  })

  it('cannot be moved in a held window, or while the settings cannot be read', () => {
    expect(browserListModel(withBrowser({ via: 'nym' }, { tunnelHeld: 'nym' }), noView).nodes?.disabled).toBe(true)
    expect(browserListModel(withBrowser({ via: 'nym', unreadable: true }), noView).nodes?.disabled).toBe(true)
  })

  it('is not part of the first panel', async () => {
    const { tunnelListModel } = await import('../site-info/tunnels-model.js')
    expect(tunnelListModel(info(), noView).nodes).toBeNull()
  })
})

describe('the prompt before a tunnel is set browser-wide', () => {
  const tabs: BrowserTunnel['tabs'] = [{ title: 'News', choice: 'nym' }, { title: 'Bank', choice: 'direct' }, { title: '', choice: 'socks5' }]

  it('is not open until a switch asked for it', () => {
    expect(browserListModel(withBrowser({ tabs }), noView).prompt).toBeNull()
  })

  it('says some tabs keep their own tunnel and lists each, with the tunnel it keeps, direct ones included', () => {
    expect(BROWSER_PROMPT).toBe('You are setting this tunnel browser-wide, but some tabs will keep using their tab-specific tunnel.')
    const prompt = browserListModel(withBrowser({ tabs }), { pending: 'nym' }).prompt
    expect(prompt?.text).toBe(BROWSER_PROMPT)
    expect(prompt?.tabs).toEqual([{ title: 'News', kept: 'Nym' }, { title: 'Bank', kept: 'Direct' }, { title: 'New tab', kept: 'Your proxy' }])
  })

  it('names what a tab keeps in the words of the rows', () => {
    expect([keptWords('nym'), keptWords('socks5'), keptWords('direct')]).toEqual(['Nym', 'Your proxy', 'Direct'])
  })

  it('is not open for the lit tunnel turned off, which asks nothing', () => {
    expect(browserListModel(withBrowser({ via: 'nym', tabs }), { pending: null }).prompt).toBeNull()
  })

  it('is not open when no tab keeps a choice of its own', () => {
    expect(browserListModel(withBrowser({ tabs: [] }), { pending: 'socks5' }).prompt).toBeNull()
  })

  it('has a sentence for a change that could not be made', () => {
    expect(BROWSER_FAILED).toBe('The tunnel could not be changed for the browser.')
  })
})
