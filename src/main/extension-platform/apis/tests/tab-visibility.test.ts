import { describe, expect, it, vi } from 'vitest'

// What an extension may see of a tab, judged by the document the tab holds and the one it is loading, each apart.
const manifests = new Map<string, unknown>()
vi.mock('electron', () => ({
  session: { defaultSession: { extensions: { getExtension: (id: string) => manifests.has(id) ? { id, manifest: manifests.get(id) } : null } } }
}))

const { extension, fakeTab, fakeWindow, setup, EXTENSION_ID } = await import('./tab-harness.js')
const { resetExtensionPolicy } = await import('../../policy.js')
const { eventListenerFilter } = await import('../../../extensions/extension-event-filter.js')

const MINE = 'https://mine.example/'
const THEIRS = 'https://theirs.example/inbox'
const HOSTS = [`${MINE}*`]

function holding (committed: string, next: string, permissions: string[] = [], hosts: string[] = HOSTS, host: Parameters<typeof setup>[0] = {}) {
  const ctl = setup({ permissions, hosts, ...host })
  const tab = fakeTab(committed, { url: next, loading: committed !== next, title: 'Title of the page that is there' })
  ctl.add(tab, fakeWindow())
  tab.emit('page-favicon-updated', ['https://theirs.example/icon.png'])
  return { ...ctl, tab, get: () => ctl.call('tabs.get', tab.tabId) }
}

describe('a tab on its way to another page', () => {
  it('keeps the title and icon of the page that is there from an extension that only has the next one', () => {
    const seen = holding(THEIRS, MINE).get()
    expect(seen.url).toBeUndefined()
    expect(seen.title).toBeUndefined()
    expect(seen.favIconUrl).toBeUndefined()
    expect(seen.pendingUrl).toBe(MINE)
  })

  it('shows an extension with the tabs permission both addresses, and matches the pending one', () => {
    const ctl = holding(THEIRS, MINE, ['tabs'])
    expect(ctl.get()).toMatchObject({ url: THEIRS, pendingUrl: MINE })
    expect(ctl.call('tabs.query', { url: 'https://mine.example/*' })).toHaveLength(1)
  })

  it('keeps the next address from an extension that only has the page that is there', () => {
    const seen = holding(MINE, THEIRS).get()
    expect(seen.url).toBe(MINE)
    expect(seen.pendingUrl).toBeUndefined()
  })

  it('names the address being loaded for a tab that holds nothing yet, with no pending one', () => {
    const seen = holding('', MINE).get()
    expect(seen.url).toBe(MINE)
    expect(seen.pendingUrl).toBeUndefined()
  })

  it('still answers for a tab whose frame cannot be read', () => {
    const ctl = setup({ permissions: [], hosts: HOSTS })
    const tab = fakeTab(MINE)
    Object.defineProperty(tab, 'mainFrame', { get: () => { throw new Error('Render frame was disposed') } })
    ctl.add(tab, fakeWindow())
    expect(ctl.call('tabs.get', tab.tabId).url).toBe(MINE)
  })

  it('names no address it may not see when the load fails', async () => {
    const navigateTab = vi.fn(async () => { throw Object.assign(new Error(`loading '${THEIRS}?code=1'`), { code: 'ERR_REFUSED' }) })
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const ctl = holding(THEIRS, THEIRS, [], [], { host: { navigateTab } })
    const answer = ctl.call('tabs.update', ctl.tab.tabId, { url: MINE })
    await Promise.resolve()
    await Promise.resolve()
    expect(JSON.stringify(answer)).not.toContain('theirs.example/inbox')
    expect(answer.id).toBe(ctl.tab.tabId)
    expect(JSON.stringify(log.mock.calls)).not.toContain('theirs.example')
    log.mockRestore()
  })

  it.each([[THEIRS, MINE], [MINE, THEIRS]])('takes no style while %s is there and %s is coming', (committed, next) => {
    const ctl = holding(committed, next)
    expect(() => ctl.call('tabs.insertCSS', ctl.tab.tabId, { code: 'body {}' })).toThrow(/host access/)
    expect(ctl.tab.insertCSS).not.toHaveBeenCalled()
  })
})

describe('tabs.insertCSS needs host access', () => {
  it.each([[[]], [['tabs']]])('is refused with %j', (permissions) => {
    const ctl = holding(THEIRS, THEIRS, permissions, [])
    expect(() => ctl.call('tabs.insertCSS', ctl.tab.tabId, { code: 'body {}' })).toThrow("tabs.insertCSS requires host access to the tab's URL")
  })

  it('applies the code with it, and nothing without code or a tab', () => {
    const ctl = holding(MINE, MINE)
    ctl.call('tabs.insertCSS', ctl.tab.tabId, { code: 'body {}' })
    ctl.call('tabs.insertCSS', ctl.tab.tabId, { file: 'a.css' })
    ctl.call('tabs.insertCSS', 999, { code: 'b {}' })
    ctl.call('tabs.insertCSS', { code: 'b {}' })
    expect(ctl.tab.insertCSS).toHaveBeenCalledExactlyOnceWith('body {}')
  })
})

describe('every path out of tabs', () => {
  it('hides the fields without permission and matches no filter on them', async () => {
    const ctl = setup({ permissions: [], hosts: HOSTS })
    const tab = fakeTab(THEIRS, { title: 'Secret' })
    ctl.add(tab, fakeWindow())
    const answers = [
      ctl.call('tabs.get', tab.tabId), ctl.callFrom(tab, 'tabs.getCurrent'), ...ctl.call('tabs.getAllInWindow'),
      ...ctl.call('tabs.query', {}), ctl.call('tabs.update', tab.tabId, {})
    ]
    expect(answers).toHaveLength(5)
    for (const answer of answers) {
      expect(answer.id).toBe(tab.tabId)
      expect(Object.keys(answer)).not.toEqual(expect.arrayContaining(['url']))
      expect(answer.title).toBeUndefined()
    }
    expect((await ctl.call('tabs.create', { url: THEIRS })).url).toBeUndefined()
    expect(ctl.call('tabs.query', { url: 'https://theirs.example/*' })).toEqual([])
    expect(ctl.call('tabs.query', { title: '*' })).toEqual([])
    expect(ctl.details.read(tab as never).title).toBe('Secret')
  })

  it('shows them for a matching host, and not for a content-script match', () => {
    expect(holding(MINE, MINE).get().url).toBe(MINE)
    const ctl = setup({ permissions: [] })
    const tab = fakeTab(MINE)
    ctl.add(tab, fakeWindow())
    const scripted = { ...ctl.extension, manifest: { manifest_version: 3, name: 'x', version: '1', content_scripts: [{ matches: ['<all_urls>'] }] } }
    expect(ctl.details.seenBy(scripted as never, ctl.details.read(tab as never)).url).toBeUndefined()
  })

  it('shows nothing while the browser has supplied no check', () => {
    const ctl = holding(MINE, MINE, ['tabs'])
    resetExtensionPolicy()
    expect(ctl.get().url).toBeUndefined()
  })

  it('sends events whole, for the event filter to strip per listener', () => {
    const ctl = setup({ permissions: [] })
    const tab = fakeTab(MINE)
    ctl.add(tab, fakeWindow())
    tab.state.title = 'A2'
    tab.emit('page-title-updated')
    const args = ctl.named('tabs.onUpdated')[0] as unknown[]
    expect(args[2]).toMatchObject({ url: MINE, title: 'A2' })
    const delivered = (permissions: string[], hosts: string[] = []): any => {
      manifests.set(EXTENSION_ID, extension(permissions, hosts).manifest)
      return eventListenerFilter(EXTENSION_ID, 'tabs.onUpdated', args)
    }
    expect(delivered([])[2].url).toBeUndefined()
    expect(delivered([])[1].title).toBeUndefined()
    expect(delivered(['tabs'])[2].title).toBe('A2')
    expect(delivered([], HOSTS)[2].url).toBe(MINE)
  })
})

describe('the tab a click hands an extension', () => {
  const PAGE = 'https://a.example/page'
  const clicked = (permissions: string[], hosts: string[] = [], url = PAGE) => {
    const ctl = setup({ permissions, hosts })
    const tab = fakeTab(url, { title: 'A page' })
    ctl.add(tab, fakeWindow())
    return { seen: ctl.details.asInvoked(ctl.extension, tab as never), ctl, tab }
  }

  it.each([['tabs', ['tabs'], []], ['activeTab', ['activeTab'], []], ['the host', [], ['https://a.example/*']]])('is whole with %s', (_name, permissions, hosts) => {
    expect(clicked(permissions, hosts).seen).toMatchObject({ url: PAGE, title: 'A page' })
  })

  it('has no address or title without any of them, and what is kept stays whole', () => {
    const { seen, ctl, tab } = clicked(['contextMenus'], ['https://b.example/*'])
    expect(seen?.id).toBe(tab.tabId)
    expect(seen?.url).toBeUndefined()
    expect(seen?.title).toBeUndefined()
    expect(ctl.details.cached(tab as never)?.url).toBe(PAGE)
  })

  it("gives activeTab nothing on another extension's page", () => {
    expect(clicked(['activeTab'], [], `chrome-extension://${'b'.repeat(32)}/options.html`).seen?.url).toBeUndefined()
  })

  it('never gives activeTab the address being loaded', () => {
    const ctl = setup({ permissions: ['activeTab'] })
    const tab = fakeTab(PAGE, { url: THEIRS, loading: true })
    ctl.add(tab, fakeWindow())
    expect(ctl.details.asInvoked(ctl.extension, tab as never)).toMatchObject({ url: PAGE })
    expect(ctl.details.asInvoked(ctl.extension, tab as never)?.pendingUrl).toBeUndefined()
  })

  it('is nothing for a tab nothing is known of', () => {
    const ctl = setup()
    expect(ctl.details.asInvoked(ctl.extension, fakeTab() as never)).toBeUndefined()
  })
})
