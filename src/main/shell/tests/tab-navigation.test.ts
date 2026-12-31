import { describe, expect, it, vi } from 'vitest'

vi.mock('../tab-factory.js', () => ({ BLANK_URL: 'about:blank' }))
vi.mock('../load-in-tab.js', () => ({ repartitionForTarget: vi.fn(() => false) }))
vi.mock('../tab-view.js', () => ({ EXIT_FULLSCREEN_WORLD_ID: 1001 }))

const { openWebContent } = await import('../../startup/web-ready.js')
const { navigateTab, reloadTab } = await import('../tab-navigation.js')

// Web pages may load: tab-navigation-web-ready.test.ts is the one that holds the gate shut.
openWebContent()

type Env = Parameters<typeof navigateTab>[0]

function setup (gatewayTarget?: (url: string) => string | undefined): { navigate: (input: string) => void, openInternal: ReturnType<typeof vi.fn>, viewSource: ReturnType<typeof vi.fn>, loadURL: ReturnType<typeof vi.fn> } {
  const loadURL = vi.fn(async () => {})
  const openInternal = vi.fn()
  const viewSource = vi.fn(() => true)
  const env = {
    record: () => ({ view: { webContents: { isDestroyed: () => false, loadURL, getURL: () => '' } }, partition: undefined }),
    liveWebContents: () => undefined,
    openInternal,
    viewSource,
    searchUrl: (query: string) => `https://search.example/?q=${encodeURIComponent(query)}`,
    ...(gatewayTarget === undefined ? {} : { gatewayTarget })
  } as unknown as Env
  return { navigate: (input) => { navigateTab(env, 'tab-1', input) }, openInternal, viewSource, loadURL }
}

describe('typing into the address bar', () => {
  it('opens Orivon\'s page for an about: or chrome:// name other browsers use', () => {
    const { navigate, openInternal, loadURL } = setup()
    navigate('about:version')
    navigate('chrome://gpu')
    navigate('chrome://history')
    expect(openInternal.mock.calls).toEqual([['about', '/'], ['about', '/gpu'], ['history', '/']])
    expect(loadURL).not.toHaveBeenCalled()
  })

  it('still opens an orivon:// address', () => {
    const { navigate, openInternal } = setup()
    navigate('orivon://settings/privacy')
    expect(openInternal).toHaveBeenCalledWith('settings', '/privacy')
  })

  it('leaves about:blank refused and a name Orivon has no page for a search, as before', () => {
    const { navigate, openInternal, loadURL } = setup()
    navigate('about:blank')
    navigate('chrome://net-internals')
    expect(openInternal).not.toHaveBeenCalled()
    expect(loadURL.mock.calls.map((call) => call[0])).toEqual(['about:blank', 'https://search.example/?q=chrome%3A%2F%2Fnet-internals'])
  })

  it('shows the source of a typed view-source: web address, and loads nothing itself', () => {
    const { navigate, viewSource, loadURL } = setup()
    navigate('view-source:https://a.example/page')
    expect(viewSource).toHaveBeenCalledWith('https://a.example/page')
    expect(loadURL).not.toHaveBeenCalled()
  })

  it('does not swallow the input when no source tab could be opened', () => {
    const { navigate, viewSource, loadURL } = setup()
    viewSource.mockReturnValueOnce(false)
    navigate('view-source:https://a.example/page')
    expect(viewSource).toHaveBeenCalledTimes(1)
    expect(loadURL).toHaveBeenCalledTimes(1)
    expect(String(loadURL.mock.calls[0]?.[0])).not.toMatch(/^view-source:/i)
  })

  it('treats view-source: of anything else as it always did: a search, never a view-source load', () => {
    const { navigate, viewSource, loadURL } = setup()
    navigate('view-source:javascript:1')
    navigate('view-source:file:///etc/passwd')
    expect(viewSource).not.toHaveBeenCalled()
    for (const call of loadURL.mock.calls) expect(String(call[0])).not.toMatch(/^(view-source|javascript|file):/i)
  })
})

describe('typing a gateway address', () => {
  const target = (url: string): string | undefined => (url.startsWith('https://site.eth.limo/') ? url.replace('site.eth.limo', 'site.eth') : undefined)

  it('opens the .eth address with its path, query and fragment kept', () => {
    const { navigate, loadURL } = setup(target)
    navigate('site.eth.limo/page.html?q=1#f')
    expect(loadURL).toHaveBeenCalledExactlyOnceWith('https://site.eth/page.html?q=1#f')
  })

  it('loads the gateway as typed when nothing maps it', () => {
    const { navigate, loadURL } = setup()
    navigate('site.eth.limo/page.html?q=1#f')
    expect(loadURL).toHaveBeenCalledExactlyOnceWith('https://site.eth.limo/page.html?q=1#f')
  })

  it('leaves a typed address the mapping does not know alone', () => {
    const { navigate, loadURL } = setup(target)
    navigate('example.com/x')
    expect(loadURL).toHaveBeenCalledExactlyOnceWith('https://example.com/x')
  })
})

describe('reload while a page is loading', () => {
  function loading (opts: { loadingMain: boolean, inflightUrl?: string, inflightTarget?: string, active?: string, visible?: string, goingTo?: string }): { reload: () => void, wcReload: ReturnType<typeof vi.fn>, loadURL: ReturnType<typeof vi.fn>, inPage: ReturnType<typeof vi.fn>, stop: ReturnType<typeof vi.fn> } {
    const stop = vi.fn()
    const inPage = vi.fn(async () => {})
    const wcReload = vi.fn()
    const loadURL = vi.fn(async () => {})
    const wc = {
      isDestroyed: () => false,
      isLoadingMainFrame: () => opts.loadingMain,
      reload: wcReload,
      stop,
      loadURL,
      // `active` is the document there; the history entry is already the one a step back is on its way to.
      mainFrame: { url: opts.active ?? '', executeJavaScript: inPage },
      // A load the browser started shows its address before it commits; a page's shows the committed one.
      getURL: () => opts.visible ?? opts.inflightUrl ?? opts.active ?? '',
      navigationHistory: { getActiveIndex: () => (opts.active === undefined ? -1 : 0), getEntryAtIndex: (index: number) => (index === 0 ? { url: opts.goingTo ?? opts.active } : null) }
    }
    const env = {
      record: () => ({ view: { webContents: wc }, partition: undefined, inflightUrl: opts.inflightUrl, inflightTarget: opts.inflightTarget }),
      liveWebContents: () => wc,
      openInternal: vi.fn(),
      viewSource: vi.fn(),
      searchUrl: undefined
    } as unknown as Env
    return { reload: () => { reloadTab(env, 'tab-1') }, wcReload, loadURL, inPage, stop }
  }

  it.each([
    ['over another page', 'https://old.example/', 'https://old.example/'],
    ['in a window with nothing committed', undefined, '']
  ])('restarts a load the page started from the page, so the address bar keeps what it showed: %s', (_name, active, visible) => {
    const { reload, loadURL, inPage } = loading({ loadingMain: true, inflightUrl: 'https://slow.example/next', ...(active === undefined ? {} : { active }), visible })
    reload()
    expect(loadURL).not.toHaveBeenCalled()
    expect(inPage).toHaveBeenCalledExactlyOnceWith('location.assign("https://slow.example/next")')
  })

  // Chromium drops a navigation that repeats the pending one, so the page's own call alone would send nothing.
  it('stops the pending load before the page starts it again', () => {
    const { reload, stop, inPage } = loading({ loadingMain: true, inflightUrl: 'https://slow.example/next', active: 'https://old.example/', visible: 'https://old.example/' })
    reload()
    expect(stop).toHaveBeenCalledTimes(1)
    expect(stop.mock.invocationCallOrder[0]).toBeLessThan(inPage.mock.invocationCallOrder[0] as number)
  })

  it('restarts a typed load that a redirect has moved, as the browser\'s', () => {
    const { reload, loadURL } = loading({ loadingMain: true, inflightUrl: 'https://short.example/a', inflightTarget: 'https://long.example/a', active: 'https://old.example/', visible: 'https://long.example/a' })
    reload()
    expect(loadURL).toHaveBeenCalledWith('https://short.example/a')
  })

  it('restarts the load that has not committed, instead of reloading the page before it', () => {
    const { reload, wcReload, loadURL } = loading({ loadingMain: true, inflightUrl: 'https://slow.example/next', active: 'https://old.example/' })
    reload()
    expect(loadURL).toHaveBeenCalledWith('https://slow.example/next')
    expect(wcReload).not.toHaveBeenCalled()
  })

  it('judges by the document that is there during a step back, not by the history entry it is going to', () => {
    const { reload, wcReload, inPage } = loading({ loadingMain: true, inflightUrl: 'https://old.example/back', active: 'https://old.example/', goingTo: 'https://old.example/back', visible: 'https://old.example/' })
    reload()
    expect(wcReload).not.toHaveBeenCalled()
    expect(inPage).toHaveBeenCalledExactlyOnceWith('location.assign("https://old.example/back")')
  })

  it('reloads a committed page that is still loading its subresources', () => {
    const { reload, wcReload, loadURL } = loading({ loadingMain: true, active: 'https://old.example/' })
    reload()
    expect(wcReload).toHaveBeenCalledTimes(1)
    expect(loadURL).not.toHaveBeenCalled()
  })

  it('reloads when nothing is loading', () => {
    const { reload, wcReload, loadURL } = loading({ loadingMain: false, inflightUrl: 'https://stale.example/' })
    reload()
    expect(wcReload).toHaveBeenCalledTimes(1)
    expect(loadURL).not.toHaveBeenCalled()
  })

  it('reloads the page itself when the load in flight is for the address already shown', () => {
    const { reload, wcReload, loadURL } = loading({ loadingMain: true, inflightUrl: 'https://same.example/', active: 'https://same.example/' })
    reload()
    expect(wcReload).toHaveBeenCalledTimes(1)
    expect(loadURL).not.toHaveBeenCalled()
  })

  it.each(['file:///etc/passwd', 'data:text/html,hi', 'javascript:alert(1)', 'orivon://settings/', 'about:blank'])(
    'never sends the in-flight address %s through the address bar\'s path',
    (inflightUrl) => {
      const { reload, wcReload, loadURL } = loading({ loadingMain: true, inflightUrl, active: 'https://old.example/' })
      reload()
      expect(loadURL).not.toHaveBeenCalled()
      expect(wcReload).toHaveBeenCalledTimes(1)
    }
  )
})
