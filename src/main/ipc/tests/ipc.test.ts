import { describe, expect, it, vi } from 'vitest'
import type { TabManager } from '../../shell/tabs.js'
import type { BookmarkStore } from '../../browsing/bookmarks.js'
import type { SiteInfoController } from '../../permissions/site-info-controller.js'
import { NO_MIX } from '../../../trust/score-mix.js'

// ipc.ts had no dedicated suite before queue item 4.4 (the tab/bookmark
// commands are exercised end-to-end by scripts/smoke.mjs instead) -- this
// file covers only the commands this lane and the site-info lane added on
// COMMAND_CHANNEL: the toolbar key's per-tab summary, and opening the
// Available networks and site-info popups. The cards and their switches live on
// the Available networks popup's OWN channel instead (networks-ipc.test.ts); the
// site-info popup's own get/apply/trust/data commands live on ITS own
// channel too (site-info-ipc.test.ts) -- see ShellCommand's own doc on why.

const handlers = new Map<string, (event: unknown, command: unknown) => unknown>()

const { registerShellIpc } = await import('../ipc.js')
type ShellActions = import('../ipc.js').ShellActions
const { COMMAND_CHANNEL } = await import('../../channels.js')

// The handler is registered on the chrome view's own webContents, so the fake
// is that webContents' `ipc`.
const CHROME_URL = 'https://chrome.orivon.example/index.html'
const CHROME_FRAME = { url: CHROME_URL }
const chromeWebContents = {
  mainFrame: CHROME_FRAME,
  ipc: { handle: (channel: string, fn: (event: unknown, command: unknown) => unknown) => { handlers.set(channel, fn) } }
} as unknown as import('electron').WebContents
const OTHER_FRAME = {}

function fakeSiteInfo (overrides: Partial<SiteInfoController> = {}): SiteInfoController {
  return {
    siteSummaryFor: vi.fn(async () => ({ asked: false, warning: false, missing: false })),
    addIntegration: vi.fn(async () => ({ outcome: 'installed' as const })),
    integrationPathFor: vi.fn((origin: string, id: string) => `/integrations/entry/${encodeURIComponent(`${origin}#${id}`)}`),
    reviewPermissions: vi.fn(async () => true),
    siteInfoFor: vi.fn(async () => { throw new Error('not stubbed') }),
    inSession: vi.fn((info) => info),
    withBrowserTunnel: vi.fn((info) => info),
    siteTrustFor: vi.fn(async () => null),
    servedUnprotectedFor: vi.fn(async () => false),
    storageDeclarationFor: vi.fn(async () => null),
    tabInfoFor: vi.fn(async () => undefined),
    setTabTunnel: vi.fn(async () => false),
    setSiteAlways: vi.fn(async () => false),
    tabShownOrigin: vi.fn(() => ''),
    setBrowserTunnel: vi.fn(() => false),
    setNodesTunnel: vi.fn(() => false),
    setTunnel: vi.fn(async () => true),
    setProxyAddress: vi.fn(() => 'ok' as const),
    testTunnel: vi.fn(async () => null),
    turnOn: vi.fn(async () => 'not-registered' as const),
    turnOff: vi.fn(async () => {}),
    revokePickedPath: vi.fn(async () => {}),
    forgetModelCalls: vi.fn(),
    forgetWebReads: vi.fn(),
    deleteLocalFileData: vi.fn(async () => false),
    applyUpdate: vi.fn(async () => ({ ok: false as const, reason: 'no such offer' })),
    setLoadFrom: vi.fn(() => false),
    setCrossCheck: vi.fn(() => false),
    afterLoadChoice: vi.fn(async () => {}),
    usesFor: vi.fn(() => []),
    useSwitch: vi.fn(() => 'refused' as const),
    useBudget: vi.fn(() => 'refused' as const),
    revokeAccountSpecific: vi.fn(() => false),
    chooseAddress: vi.fn(async () => 'refused' as const),
    ...overrides
  }
}


function actions (overrides: Partial<ShellActions> = {}): ShellActions {
  return {
    openNetworks: vi.fn(),
    openWallet: vi.fn(),
    openSiteInfo: vi.fn(),
    runCommand: vi.fn(),
    openMenu: vi.fn(),
    press: vi.fn(),
    prewarmMenu: vi.fn(),
    act: vi.fn(),
    beginTabDrag: vi.fn(),
    dragTab: vi.fn(),
    dropTab: vi.fn(),
    endTabDrag: vi.fn(),
    prepareTabDrag: vi.fn(async () => null),
    warmDropCatchers: vi.fn(),
    reachChrome: vi.fn(),
    startNativeTabDrag: vi.fn(),
    dropNativeTab: vi.fn(),
    endNativeTabDrag: vi.fn(),
    cancelNativeTabDrag: vi.fn(),
    showTabMenu: vi.fn(),
    ...overrides
  }
}

function dispatch (command: unknown, senderFrame: unknown = CHROME_FRAME): unknown {
  const fn = handlers.get(COMMAND_CHANNEL)
  if (fn === undefined) throw new Error('registerShellIpc did not register a handler')
  return fn({ senderFrame }, command)
}

describe('registerShellIpc -- siteSummaryFor', () => {
  it('forwards the tab URL to siteInfo.siteSummaryFor()', async () => {
    const siteInfo = fakeSiteInfo({ siteSummaryFor: vi.fn(async () => ({ asked: true, warning: false, missing: false })) })
    registerShellIpc(chromeWebContents, CHROME_URL, {} as TabManager, {} as BookmarkStore, siteInfo, actions())

    const result = await dispatch({ type: 'siteSummaryFor', url: 'https://app.example/page' })

    expect(siteInfo.siteSummaryFor).toHaveBeenCalledWith('https://app.example/page')
    expect(result).toEqual({ asked: true, warning: false, missing: false })
  })

  it('refuses siteSummaryFor from a frame that is not the chrome view\'s own', async () => {
    const siteInfo = fakeSiteInfo()
    registerShellIpc(chromeWebContents, CHROME_URL, {} as TabManager, {} as BookmarkStore, siteInfo, actions())

    await dispatch({ type: 'siteSummaryFor', url: 'https://app.example/page' }, OTHER_FRAME)

    expect(siteInfo.siteSummaryFor).not.toHaveBeenCalled()
  })

  // The SAME frame object `chromeWebContents.mainFrame` already is -- object
  // identity alone would pass this -- but with `.url` mutated to something
  // else, the state the chrome view would be in if `lockNavigation`
  // (main/shell/lock-navigation.ts) ever let a navigation through. Checks
  // that the URL comparison is a second, independent layer, not a
  // restatement of the identity check.
  it('refuses siteSummaryFor when the chrome frame itself has navigated to a different URL', async () => {
    const siteInfo = fakeSiteInfo()
    registerShellIpc(chromeWebContents, CHROME_URL, {} as TabManager, {} as BookmarkStore, siteInfo, actions())

    CHROME_FRAME.url = 'https://evil.example/'
    try {
      await dispatch({ type: 'siteSummaryFor', url: 'https://app.example/page' })
      expect(siteInfo.siteSummaryFor).not.toHaveBeenCalled()
    } finally {
      CHROME_FRAME.url = CHROME_URL
    }
  })
})

describe('registerShellIpc -- newTab', () => {
  it('opens a new tab with no tunnel choice, for the chrome view only', () => {
    const createTab = vi.fn()
    const tabs = { createTab } as unknown as TabManager
    registerShellIpc(chromeWebContents, CHROME_URL, tabs, {} as BookmarkStore, fakeSiteInfo(), actions())

    dispatch({ type: 'newTab' })
    expect(createTab).toHaveBeenCalledWith(undefined)

    createTab.mockClear()
    dispatch({ type: 'newTab' }, OTHER_FRAME)
    expect(createTab).not.toHaveBeenCalled()
  })
})

describe('registerShellIpc -- openMenu', () => {
  it('toggles the main menu at the anchor the chrome measured, and only for the chrome view', async () => {
    const openMenu = vi.fn()
    registerShellIpc(chromeWebContents, CHROME_URL, {} as TabManager, {} as BookmarkStore, fakeSiteInfo(), actions({ openMenu }))
    const anchor = { x: 1, y: 2, width: 3, height: 4 }

    await dispatch({ type: 'openMenu', anchor }, OTHER_FRAME)
    expect(openMenu).not.toHaveBeenCalled()
    await dispatch({ type: 'openMenu', anchor })

    expect(openMenu).toHaveBeenCalledExactlyOnceWith(anchor)
  })
})

describe('registerShellIpc -- press', () => {
  it('tells the window which toolbar button went down, for the chrome view only', async () => {
    const press = vi.fn()
    registerShellIpc(chromeWebContents, CHROME_URL, {} as TabManager, {} as BookmarkStore, fakeSiteInfo(), actions({ press }))

    await dispatch({ type: 'press', button: 'menu' }, OTHER_FRAME)
    expect(press).not.toHaveBeenCalled()
    await dispatch({ type: 'press', button: 'menu' })
    await dispatch({ type: 'press', button: 'web3' })

    expect(press).toHaveBeenNthCalledWith(1, 'menu')
    expect(press).toHaveBeenNthCalledWith(2, 'web3')
  })

  it('ignores a button that is not one of the toolbar\'s', async () => {
    const press = vi.fn()
    registerShellIpc(chromeWebContents, CHROME_URL, {} as TabManager, {} as BookmarkStore, fakeSiteInfo(), actions({ press }))

    for (const button of [undefined, null, 7, '', 'extensions', '__proto__', { id: 'menu' }]) await dispatch({ type: 'press', button } as never)

    expect(press).not.toHaveBeenCalled()
  })
})

describe('registerShellIpc -- openNetworks', () => {
  it('toggles the Available networks popup, passing the button\'s anchor', async () => {
    const openNetworks = vi.fn()
    registerShellIpc(chromeWebContents, CHROME_URL, {} as TabManager, {} as BookmarkStore, fakeSiteInfo(), actions({ openNetworks }))

    // The anchor is the chrome view's measurement of its own button --
    // main has no way to derive it, so it always rides the command.
    const anchor = { x: 900, y: 44, width: 32, height: 32 }
    await dispatch({ type: 'openNetworks', anchor })

    expect(openNetworks).toHaveBeenCalledExactlyOnceWith(anchor)
  })

  it('refuses openNetworks from a frame that is not the chrome view\'s own', async () => {
    const openNetworks = vi.fn()
    registerShellIpc(chromeWebContents, CHROME_URL, {} as TabManager, {} as BookmarkStore, fakeSiteInfo(), actions({ openNetworks }))

    await dispatch({ type: 'openNetworks', anchor: { x: 900, y: 44, width: 32, height: 32 } }, OTHER_FRAME)

    expect(openNetworks).not.toHaveBeenCalled()
  })
})

describe('registerShellIpc -- openWallet', () => {
  it('toggles the wallet popover, passing the button\'s anchor, and only for the chrome view', async () => {
    const openWallet = vi.fn()
    registerShellIpc(chromeWebContents, CHROME_URL, {} as TabManager, {} as BookmarkStore, fakeSiteInfo(), actions({ openWallet }))
    const anchor = { x: 860, y: 44, width: 32, height: 32 }
    await dispatch({ type: 'openWallet', anchor })
    expect(openWallet).toHaveBeenCalledExactlyOnceWith(anchor)
    await dispatch({ type: 'openWallet', anchor }, OTHER_FRAME)
    expect(openWallet).toHaveBeenCalledTimes(1)
  })
})

describe('registerShellIpc -- openSiteInfo', () => {
  it('toggles the site-info popup, passing the icon\'s anchor, the requested page and the tab url when given', async () => {
    const openSiteInfo = vi.fn()
    registerShellIpc(chromeWebContents, CHROME_URL, {} as TabManager, {} as BookmarkStore, fakeSiteInfo(), actions({ openSiteInfo }))

    const anchor = { x: 40, y: 44, width: 28, height: 28 }
    await dispatch({ type: 'openSiteInfo', anchor, page: 'web3' })
    await dispatch({ type: 'openSiteInfo', url: 'https://app.example/some/page', anchor, page: 'main' })

    expect(openSiteInfo).toHaveBeenNthCalledWith(1, anchor, 'web3', undefined)
    expect(openSiteInfo).toHaveBeenNthCalledWith(2, anchor, 'main', 'https://app.example/some/page')
  })

  it('refuses openSiteInfo from a frame that is not the chrome view\'s own', async () => {
    const openSiteInfo = vi.fn()
    registerShellIpc(chromeWebContents, CHROME_URL, {} as TabManager, {} as BookmarkStore, fakeSiteInfo(), actions({ openSiteInfo }))

    await dispatch({ type: 'openSiteInfo', anchor: { x: 40, y: 44, width: 28, height: 28 }, page: 'main' }, OTHER_FRAME)

    expect(openSiteInfo).not.toHaveBeenCalled()
  })
})

describe('registerShellIpc -- starring a page keeps its icon', () => {
  const ICON = 'data:image/png;base64,iVBORw0KGgo='

  it('stores the icon MAIN already captured for that tab, not one sent by the renderer', () => {
    const add = vi.fn()
    const tabs = { faviconFor: vi.fn(() => ICON) } as unknown as TabManager
    registerShellIpc(chromeWebContents, CHROME_URL, tabs, { add } as unknown as BookmarkStore, fakeSiteInfo(), actions())

    void dispatch({ type: 'addBookmark', url: 'https://a.example/', title: 'A', tabId: 'tab-7' })

    expect(tabs.faviconFor).toHaveBeenCalledWith('tab-7')
    expect(add).toHaveBeenCalledWith({ url: 'https://a.example/', title: 'A', favicon: ICON })
  })

  it('saves the bookmark with no icon when that tab has not got one yet', () => {
    const add = vi.fn()
    const tabs = { faviconFor: vi.fn(() => null) } as unknown as TabManager
    registerShellIpc(chromeWebContents, CHROME_URL, tabs, { add } as unknown as BookmarkStore, fakeSiteInfo(), actions())

    void dispatch({ type: 'addBookmark', url: 'https://a.example/', title: 'A', tabId: 'tab-7' })

    expect(add).toHaveBeenCalledWith({ url: 'https://a.example/', title: 'A', favicon: null })
  })
})

describe('registerShellIpc -- web3ScoreFor', () => {
  it('forwards the tab URL to siteInfo.siteTrustFor and maps the result through web3Score', async () => {
    const siteInfo = fakeSiteInfo({
      siteTrustFor: vi.fn(async () => ({
        connection: 'secure', ddoc: { status: 'not-checked' }, pin: undefined, name: undefined,
        level: { level: 1, because: 'x', assessable: undefined },
        delivery: { level: 1, evidence: {} as never },
        levelOverride: 4, judged: { status: 'off' }, mix: NO_MIX, judgedShown: false, nameBinding: undefined, binding: 'not-applicable', homeDomain: undefined, judgedElsewhere: false, homePending: false, displayedLevel: 4, deliveryOverride: undefined, displayedDelivery: 1
      } as never))
    })
    const tabs = { activeWebContents: () => ({ id: 12 }) } as unknown as TabManager
    registerShellIpc(chromeWebContents, CHROME_URL, tabs, {} as BookmarkStore, siteInfo, actions())

    const result = await dispatch({ type: 'web3ScoreFor', url: 'https://app.example/page' })

    expect(siteInfo.siteTrustFor).toHaveBeenCalledWith('https://app.example/page', 12)
    expect(result).toEqual({ level: 4, overridden: true, judgedBy: undefined, disagreeing: [], warnings: [], pending: false, asking: false, delivery: 1, deliveryOverridden: false, localDev: false, unscored: false, noProvider: true, unreachable: false, unprotected: false, server: undefined })
  })

  it('is null when siteTrustFor has nothing to report, and asks for no tab when none is in front', async () => {
    const siteInfo = fakeSiteInfo()
    registerShellIpc(chromeWebContents, CHROME_URL, { activeWebContents: () => undefined } as unknown as TabManager, {} as BookmarkStore, siteInfo, actions())

    const result = await dispatch({ type: 'web3ScoreFor', url: 'https://app.example/page' })

    expect(result).toBeNull()
    expect(siteInfo.siteTrustFor).toHaveBeenCalledWith('https://app.example/page', undefined)
  })

  it('refuses web3ScoreFor from a frame that is not the chrome view\'s own', async () => {
    const siteInfo = fakeSiteInfo()
    registerShellIpc(chromeWebContents, CHROME_URL, {} as TabManager, {} as BookmarkStore, siteInfo, actions())

    await dispatch({ type: 'web3ScoreFor', url: 'https://app.example/page' }, OTHER_FRAME)

    expect(siteInfo.siteTrustFor).not.toHaveBeenCalled()
  })
})

describe('registerShellIpc -- runCommand', () => {
  it('runs a command the shell has, and only for the chrome view', async () => {
    const runCommand = vi.fn()
    registerShellIpc(chromeWebContents, CHROME_URL, {} as TabManager, {} as BookmarkStore, fakeSiteInfo(), actions({ runCommand }))

    await dispatch({ type: 'runCommand', id: 'window.new' }, OTHER_FRAME)
    expect(runCommand).not.toHaveBeenCalled()
    await dispatch({ type: 'runCommand', id: 'window.new' })

    expect(runCommand).toHaveBeenCalledExactlyOnceWith('window.new')
  })

  it('ignores a command that does not exist', async () => {
    const runCommand = vi.fn()
    registerShellIpc(chromeWebContents, CHROME_URL, {} as TabManager, {} as BookmarkStore, fakeSiteInfo(), actions({ runCommand }))

    await dispatch({ type: 'runCommand', id: 'nope' })
    await dispatch({ type: 'runCommand', id: 7 })

    expect(runCommand).not.toHaveBeenCalled()
  })
})

describe('registerShellIpc -- moving tabs', () => {
  it('moves a tab in the strip, and refuses what is not an id and a number', async () => {
    const moveTab = vi.fn()
    registerShellIpc(chromeWebContents, CHROME_URL, { moveTab } as unknown as TabManager, {} as BookmarkStore, fakeSiteInfo(), actions())

    await dispatch({ type: 'moveTab', id: 'tab-1', index: 2 })
    await dispatch({ type: 'moveTab', id: 7, index: 2 })
    await dispatch({ type: 'moveTab', id: 'tab-1', index: Number.NaN })
    await dispatch({ type: 'moveTab', id: 'tab-1', index: 1 }, OTHER_FRAME)

    expect(moveTab.mock.calls).toEqual([['tab-1', 2]])
  })

  it('passes on a tab let go outside the strip, and the tab menu request', async () => {
    const dropTab = vi.fn()
    const showTabMenu = vi.fn()
    registerShellIpc(chromeWebContents, CHROME_URL, {} as TabManager, {} as BookmarkStore, fakeSiteInfo(), actions({ dropTab, showTabMenu }))

    await dispatch({ type: 'dropTab', id: 'tab-1', x: 100, y: 200, clientX: 10, clientY: 20 })
    await dispatch({ type: 'dropTab', id: 'tab-1', x: 'left', y: 200, clientX: 10, clientY: 20 })
    await dispatch({ type: 'dropTab', id: 'tab-1', x: 100, y: 200 })
    await dispatch({ type: 'dropTab', id: 'tab-1', x: 100, y: 200, clientX: 10, clientY: 20 }, OTHER_FRAME)
    await dispatch({ type: 'tabMenu', id: 'tab-3' })
    await dispatch({ type: 'tabMenu', id: 3 })
    await dispatch({ type: 'tabMenu', id: 'tab-3' }, OTHER_FRAME)

    expect(dropTab.mock.calls).toEqual([['tab-1', { x: 100, y: 200 }, { x: 10, y: 20 }]])
    expect(showTabMenu.mock.calls).toEqual([['tab-3']])
  })
})

describe('registerShellIpc -- dragging a tab over the page', () => {
  it('reports where it is, and that it is back in the strip when there is no place', async () => {
    const dragTab = vi.fn()
    registerShellIpc(chromeWebContents, CHROME_URL, {} as TabManager, {} as BookmarkStore, fakeSiteInfo(), actions({ dragTab }))

    await dispatch({ type: 'dragTab', id: 'tab-1', x: 300, y: 400 })
    await dispatch({ type: 'dragTab', id: 'tab-1' })
    await dispatch({ type: 'dragTab', id: 'tab-1', x: 'far', y: 400 })
    await dispatch({ type: 'dragTab', id: 4, x: 1, y: 2 })
    await dispatch({ type: 'dragTab', id: 'tab-1', x: 1, y: 2 }, OTHER_FRAME)

    expect(dragTab.mock.calls).toEqual([['tab-1', { x: 300, y: 400 }], ['tab-1', null], ['tab-1', null]])
  })

  it('releases the drag once it ends, from any frame that names itself the chrome view', async () => {
    const endTabDrag = vi.fn()
    registerShellIpc(chromeWebContents, CHROME_URL, {} as TabManager, {} as BookmarkStore, fakeSiteInfo(), actions({ endTabDrag }))

    await dispatch({ type: 'endTabDrag' })
    await dispatch({ type: 'endTabDrag' }, OTHER_FRAME)

    expect(endTabDrag).toHaveBeenCalledOnce()
  })

  it('hands a native drag to the actions only as a bounded nonce and, for a drop, a whole place or none', async () => {
    const startNativeTabDrag = vi.fn()
    const dropNativeTab = vi.fn()
    const endNativeTabDrag = vi.fn()
    const cancelNativeTabDrag = vi.fn()
    registerShellIpc(chromeWebContents, CHROME_URL, {} as TabManager, {} as BookmarkStore, fakeSiteInfo(), actions({ startNativeTabDrag, dropNativeTab, endNativeTabDrag, cancelNativeTabDrag }))

    await dispatch({ type: 'startNativeTabDrag', id: 't1', nonce: 'n1' })
    await dispatch({ type: 'startNativeTabDrag', id: 't1', nonce: '' })
    await dispatch({ type: 'startNativeTabDrag', id: 7, nonce: 'n1' })
    await dispatch({ type: 'startNativeTabDrag', id: 't1', nonce: 'x'.repeat(65) })
    await dispatch({ type: 'startNativeTabDrag', id: 't1', nonce: 'n1' }, OTHER_FRAME)
    expect(startNativeTabDrag.mock.calls).toEqual([['t1', 'n1']])

    await dispatch({ type: 'dropNativeTab', nonce: 'n1', index: 2, below: false })
    await dispatch({ type: 'dropNativeTab', nonce: 'n1', index: null, below: false })
    await dispatch({ type: 'dropNativeTab', nonce: 'n1', index: null, below: true })
    await dispatch({ type: 'dropNativeTab', nonce: 'n1', index: -1, below: false })
    await dispatch({ type: 'dropNativeTab', nonce: 'n1', index: 1.5, below: false })
    await dispatch({ type: 'dropNativeTab', nonce: 'n1', index: 'two', below: false })
    await dispatch({ type: 'dropNativeTab', nonce: 5, index: 1, below: false })
    expect(dropNativeTab.mock.calls).toEqual([['n1', 2, false], ['n1', null, false], ['n1', null, true]])

    await dispatch({ type: 'endNativeTabDrag', nonce: 'n1' })
    await dispatch({ type: 'endNativeTabDrag' })
    await dispatch({ type: 'cancelNativeTabDrag', nonce: 'n1' })
    await dispatch({ type: 'cancelNativeTabDrag', nonce: {} })
    expect(endNativeTabDrag.mock.calls).toEqual([['n1']])
    expect(cancelNativeTabDrag.mock.calls).toEqual([['n1']])
  })

  it('lets only the chrome grow its own view, and only with a boolean', async () => {
    const reachChrome = vi.fn()
    registerShellIpc(chromeWebContents, CHROME_URL, {} as TabManager, {} as BookmarkStore, fakeSiteInfo(), actions({ reachChrome }))

    await dispatch({ type: 'reachChrome', on: true })
    await dispatch({ type: 'reachChrome', on: false })
    await dispatch({ type: 'reachChrome', on: 1 })
    await dispatch({ type: 'reachChrome' })
    await dispatch({ type: 'reachChrome', on: true }, OTHER_FRAME)
    expect(reachChrome.mock.calls).toEqual([[true], [false]])
  })

  it('answers a press on a tab with the drag image the actions found, and nothing for a tab id that is not a string', async () => {
    const prepareTabDrag = vi.fn(async () => 'data:image/png;base64,AA==')
    registerShellIpc(chromeWebContents, CHROME_URL, {} as TabManager, {} as BookmarkStore, fakeSiteInfo(), actions({ prepareTabDrag }))

    expect(await dispatch({ type: 'prepareTabDrag', id: 't1' })).toBe('data:image/png;base64,AA==')
    expect(await dispatch({ type: 'prepareTabDrag', id: 4 })).toBeNull()
    expect(await dispatch({ type: 'prepareTabDrag', id: 't1' }, OTHER_FRAME)).toBeUndefined()
    expect(prepareTabDrag.mock.calls).toEqual([['t1']])
  })
})

describe('registerShellIpc -- act', () => {
  it('hands the name and payload to the actions and returns what they answer', async () => {
    const act = vi.fn(() => 'answer')
    registerShellIpc(chromeWebContents, CHROME_URL, {} as TabManager, {} as BookmarkStore, fakeSiteInfo(), actions({ act }))

    expect(await dispatch({ type: 'act', name: 'overlay.close', payload: { name: 'menu' } })).toBe('answer')

    expect(act).toHaveBeenCalledWith('overlay.close', { name: 'menu' })
  })

  it('refuses a sender that is not the chrome view', async () => {
    const act = vi.fn()
    registerShellIpc(chromeWebContents, CHROME_URL, {} as TabManager, {} as BookmarkStore, fakeSiteInfo(), actions({ act }))

    await dispatch({ type: 'act', name: 'overlay.close', payload: { name: 'menu' } }, OTHER_FRAME)

    expect(act).not.toHaveBeenCalled()
  })
})
