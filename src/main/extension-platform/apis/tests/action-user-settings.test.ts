import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Session } from 'electron'
import type { ShellServices } from '../../../shell/shell-services.js'
import type { ExtensionApiContext, ApiEvent } from '../../../extensions/api/api-types.js'
import { createExtensionPrefsStore } from '../../../extensions/extension-prefs-runner.js'
import { extensionsMenuDeps, setExtensionsMenuDeps } from '../../../extensions/extensions-menu-deps.js'
import { openWebContent } from '../../../startup/web-ready.js'

// Web pages may load: the web-ready tests are the ones that hold the gate shut.
openWebContent()

vi.mock('electron', () => ({ app: { on: vi.fn() }, ipcMain: { handle: vi.fn(), on: vi.fn() }, Menu: {}, nativeImage: {}, session: {} }))
vi.mock('../../popup/popup.js', () => ({ createPopup: vi.fn() }))

// The browser's two answers, however the pins hand them over, end up in the platform's policy.
const visibility = (id: string): boolean => extensionPolicy().showsAction(id)
const menuBuilder = (id: string): Array<Record<string, unknown>> =>
  (extensionPolicy().buildActionMenu?.(id, [], {} as Session) ?? []) as unknown as Array<Record<string, unknown>>
vi.mock('orivon:crx-extensions-browser-action', async () => {
  const policy = await import('../../policy.js')
  return {
    setActionVisibilityCheck: (check: (id: string) => boolean) => { policy.setExtensionPolicy({ showsAction: check }) },
    setActionMenuBuilder: (builder: never) => { policy.setExtensionPolicy({ buildActionMenu: builder }) }
  }
})
let sidePanelAction: (() => void) | undefined
vi.mock('../../../extensions/side-panel-runner.js', () => ({ sidePanelMenuAction: () => sidePanelAction }))
vi.mock('../../../extensions/extensions-view-runner.js', () => ({
  readExtensionFacts: async (entry: { name: string }) => ({ resolvedName: entry.name, resolvedDescription: undefined, iconDataUrl: undefined, manifestFacts: undefined })
}))

const { extensionPolicy, resetExtensionPolicy } = await import('../../policy.js')
const { rig: platform } = await import('./action-fixtures.js')
const { actionUserSettingsApi, profileActionSettingsApi, watchPinSetting } = await import('../../../extensions/action-pins-runner.js')

const A = 'a'.repeat(32)
const B = 'b'.repeat(32)

interface Rig {
  ctx: ExtensionApiContext
  prefs: ReturnType<typeof createExtensionPrefsStore>
  handlers: Map<string, (event: ApiEvent) => unknown>
  sendEvent: ReturnType<typeof vi.fn>
  notify: ReturnType<typeof vi.fn>
  pinNew: { value: boolean }
  settingListeners: Array<(change: { key: string }) => void>
  tabs: Record<'openTrusted' | 'openInternal', ReturnType<typeof vi.fn>>
  activate: ReturnType<typeof vi.fn>
  /** The window every tab of the rig is in. */
  baseWindow: { isDestroyed: () => boolean }
}

function rig (also?: (name: string, run: (event: ApiEvent) => unknown) => void): Rig {
  const prefs = createExtensionPrefsStore(null)
  const handlers = new Map<string, (event: ApiEvent) => unknown>()
  const sendEvent = vi.fn()
  const notify = vi.fn()
  const pinNew = { value: true }
  const settingListeners: Array<(change: { key: string }) => void> = []
  const tabs = { openTrusted: vi.fn(), openInternal: vi.fn() }
  const activate = vi.fn()
  const baseWindow = { isDestroyed: () => false }
  const extensions = new Map<string, { name: string, manifest: Record<string, unknown> }>([
    [A, { name: 'Alpha', manifest: { options_page: 'o.html' } }],
    [B, { name: 'Beta', manifest: {} }]
  ])
  const services = {
    settings: { get: () => pinNew.value, onChange: (listener: (change: { key: string }) => void) => { settingListeners.push(listener); return () => {} } },
    windows: { focused: () => ({ tabs }), all: () => [], findTab: () => ({ window: { window: baseWindow, tabs } }) }
  } as unknown as ShellServices
  const ctx = {
    handle: (name: string, run: (event: ApiEvent) => unknown) => { handlers.set(name, run); also?.(name, run) },
    sendEvent,
    host: {
      notifyActionsChanged: notify,
      listAllActions: () => [{ id: A, title: 'Alpha', hasPopup: true, badge: '4' }],
      activateAction: activate
    },
    session: { extensions: { on: vi.fn(), getExtension: (id: string) => extensions.get(id) ?? null } } as unknown as Session,
    hostFor: (target: Session) => target === ctx.session ? ctx.host : undefined,
    tab: () => undefined,
    shell: () => services,
    extensions: () => ({
      list: () => [{ id: A, name: 'Alpha', enabled: true }, { id: B, name: 'Beta', enabled: false }],
      uninstall: vi.fn()
    }),
    prefs
  } as unknown as ExtensionApiContext
  actionUserSettingsApi.install(ctx)
  watchPinSetting(services)
  return { ctx, prefs, handlers, sendEvent, notify, pinNew, settingListeners, tabs, activate, baseWindow }
}

const event = (id: string): ApiEvent => ({ type: 'frame', sender: undefined, extension: { id, manifest: {} } })

afterEach(() => { setExtensionsMenuDeps(undefined); resetExtensionPolicy(); sidePanelAction = undefined })

describe('chrome.action.getUserSettings', () => {
  it('answers the real pin state, following the setting until the person chooses', () => {
    const r = rig()
    const answer = r.handlers.get('browserAction.getUserSettings')
    expect(answer?.(event(A))).toEqual({ isOnToolbar: true })
    r.pinNew.value = false
    expect(answer?.(event(A))).toEqual({ isOnToolbar: false })
    r.prefs.update(A, { pinned: true })
    expect(answer?.(event(A))).toEqual({ isOnToolbar: true })
    r.prefs.update(B, { pinned: false })
    r.pinNew.value = true
    expect(answer?.(event(B))).toEqual({ isOnToolbar: false })
  })

  it("takes the place of the platform's own answer", () => {
    const action = platform()
    const r = rig((name, run) => { action.router.handle(name, run) })
    expect(action.call('getUserSettings')).toEqual({ isOnToolbar: true })
    r.prefs.update(A, { pinned: false })
    expect(action.call('getUserSettings')).toEqual({ isOnToolbar: false })
  })
})

describe('the toolbar list', () => {
  it('shows only the pinned extensions', () => {
    const r = rig()
    r.prefs.update(B, { pinned: false })
    expect(visibility(A)).toBe(true)
    expect(visibility(B)).toBe(false)
  })
})

describe('onUserSettingsChanged', () => {
  it('tells an extension its pin changed, and refreshes the toolbar, once per real change', () => {
    const r = rig()
    visibility(A)
    r.notify.mockClear()
    r.prefs.update(A, { pinned: false })
    expect(r.sendEvent).toHaveBeenCalledWith(A, 'action.onUserSettingsChanged', { isOnToolbar: false })
    expect(r.notify).toHaveBeenCalledTimes(1)
    r.sendEvent.mockClear()
    r.prefs.update(A, { granted: { permissions: ['tabs'], origins: [] } })
    expect(r.sendEvent).not.toHaveBeenCalled()
    r.prefs.update(A, { pinned: true })
    expect(r.sendEvent).toHaveBeenCalledWith(A, 'action.onUserSettingsChanged', { isOnToolbar: true })
  })

  it('moves every extension that follows the setting when the setting changes, and no other', () => {
    const r = rig()
    visibility(A)
    visibility(B)
    r.prefs.update(B, { pinned: true })
    r.sendEvent.mockClear()
    r.pinNew.value = false
    for (const listener of r.settingListeners) listener({ key: 'appearance.theme' })
    expect(r.sendEvent).not.toHaveBeenCalled()
    for (const listener of r.settingListeners) listener({ key: 'extensions.pinNew' })
    expect(r.sendEvent.mock.calls).toEqual([[A, 'action.onUserSettingsChanged', { isOnToolbar: false }]])
  })
})

describe('the right-click menu of an action', () => {
  it('is Orivon\'s, naming the extension, with Options only when it has a page', () => {
    rig()
    const template = menuBuilder(A)
    expect(template.map((item) => item['label'] ?? item['type'])).toEqual(['Alpha', 'separator', 'Options', 'Unpin from Toolbar', 'Manage Extension', 'Remove from Orivon…'])
    expect(template[2]).toMatchObject({ enabled: true })
    expect(menuBuilder(B)[2]).toMatchObject({ label: 'Options', enabled: false })
  })

  it('adds Open Side Panel when the side panel runner has an opener for the extension', () => {
    rig()
    const open = vi.fn()
    sidePanelAction = open
    const template = menuBuilder(A)
    expect(template.map((item) => item['label'] ?? item['type'])).toContain('Open Side Panel')
    ;(template[2]?.['click'] as () => void)()
    expect(open).toHaveBeenCalledTimes(1)
  })

  it('pins, opens and manages through the focused window', () => {
    const r = rig()
    const template = menuBuilder(A)
    ;(template[2]?.['click'] as () => void)()
    expect(r.tabs.openTrusted).toHaveBeenCalledWith(`chrome-extension://${A}/o.html`)
    ;(template[3]?.['click'] as () => void)()
    expect(r.prefs.get(A).pinned).toBe(false)
    expect(menuBuilder(A)[3]).toMatchObject({ label: 'Pin to Toolbar' })
    ;(template[4]?.['click'] as () => void)()
    expect(r.tabs.openInternal).toHaveBeenLastCalledWith('settings', `/integrations/type/extension/details?id=${A}`)
    ;(template[5]?.['click'] as () => void)()
    expect(r.tabs.openInternal).toHaveBeenLastCalledWith('settings', `/integrations/type/extension/details?id=${A}`)
  })
})

describe('the dependencies of the Extensions menu', () => {
  it('lists the enabled extensions, their actions with badges, and runs one', async () => {
    const r = rig()
    const deps = extensionsMenuDeps()
    expect(await deps?.entries()).toEqual([{ id: A, name: 'Alpha', icon: null, optionsUrl: `chrome-extension://${A}/o.html` }])
    expect(deps?.isEnabled(A)).toBe(true)
    expect(deps?.isEnabled(B)).toBe(false)
    expect(deps?.actions(9).get(A)).toEqual({ hasPopup: true, badge: '4' })
    expect(deps?.optionsUrl(B)).toBeUndefined()
    const tab = { session: r.ctx.session, isDestroyed: () => false } as never
    expect(deps?.canActivate(tab)).toBe(true)
    expect(deps?.canActivate({ session: {} } as never)).toBe(false)
    deps?.activate(A, tab, { x: 1, y: 2, width: 3, height: 4 })
    expect(r.activate).toHaveBeenCalledWith(A, r.baseWindow, { x: 1, y: 2, width: 3, height: 4 })
  })
})

describe('the platform of a profile session', () => {
  it('answers getUserSettings and hears the pin setting like the default one, and takes over none of the process-wide parts', () => {
    const r = rig()
    const before = extensionsMenuDeps()
    const profileHandlers = new Map<string, (event: ApiEvent) => unknown>()
    const profileNotify = vi.fn()
    const profileSend = vi.fn()
    const profile = {
      ...r.ctx,
      handle: (name: string, run: (event: ApiEvent) => unknown) => { profileHandlers.set(name, run) },
      sendEvent: profileSend,
      host: { notifyActionsChanged: profileNotify }
    } as unknown as ExtensionApiContext
    profileActionSettingsApi.install(profile)

    expect(profileHandlers.get('browserAction.getUserSettings')?.(event(A))).toEqual({ isOnToolbar: true })
    expect(extensionsMenuDeps(), 'the Extensions menu keeps the default instance\'s dependencies').toBe(before)

    r.pinNew.value = false
    for (const listener of r.settingListeners) listener({ key: 'extensions.pinNew' })
    expect(r.notify, 'the default instance\'s toolbar is told').toHaveBeenCalled()
    expect(profileNotify, 'and so is the profile\'s').toHaveBeenCalled()
  })

  it('has the Extensions menu act on the instance of the tab\'s own session', () => {
    const r = rig()
    const profileSession = {} as Session
    const profileHost = { listAllActions: () => [{ id: A, title: 'Alpha', hasPopup: false, badge: '' }], activateAction: vi.fn() }
    const tab = { session: profileSession, isDestroyed: () => false } as never
    ;(r.ctx as unknown as { hostFor: (target: Session) => unknown }).hostFor = (target) => target === profileSession ? profileHost : target === r.ctx.session ? r.ctx.host : undefined
    ;(r.ctx as unknown as { tab: (id: unknown) => unknown }).tab = (id) => id === 5 ? { contents: tab } : undefined
    const deps = extensionsMenuDeps()
    expect(deps?.canActivate(tab)).toBe(true)
    expect(deps?.actions(5).get(A)).toEqual({ hasPopup: false, badge: '' })
    deps?.activate(A, tab, { x: 1, y: 2, width: 3, height: 4 })
    expect(profileHost.activateAction).toHaveBeenCalledWith(A, r.baseWindow, { x: 1, y: 2, width: 3, height: 4 })
    expect(r.activate).not.toHaveBeenCalled()
  })
})
