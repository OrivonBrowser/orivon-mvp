import { describe, expect, it, vi } from 'vitest'
import type { IpcMainInvokeEvent, WebContents } from 'electron'
import type { BookmarkStore } from '../../browsing/bookmarks.js'
import type { NewTabWidgetCommand, NewTabWidgets } from '../../dashboard/newtab-widgets.js'
import type { BackgroundStore } from '../../newtab/background-store.js'
import { FeaturedStore } from '../../newtab/featured-store.js'
import type { WindowRegistry } from '../../shell/window-registry.js'

// The Widgets row's commands answer the dashboard's own top frame alone, and the tab that owns what is placed is the sender of the
// call, never a value the page sends.
const handlers = new Map<string, (event: unknown, command: unknown) => unknown>()
vi.mock('electron', () => ({
  ipcMain: { handle: (channel: string, fn: (event: unknown, command: unknown) => unknown) => { handlers.set(channel, fn) } }
}))

const { registerNewTabIpc } = await import('../newtab-ipc.js')
const { NEWTAB_COMMAND_CHANNEL, NEWTAB_WIDGETS_CHANGED_CHANNEL } = await import('../../channels.js')

const DASHBOARD_URL = 'http://localhost:5999/newtab/'
const LIST = { widgets: [{ id: 'a#widget:x', name: 'X', origin: 'a', minWidth: null, minHeight: null }], editable: true }

const asked: Array<{ command: NewTabWidgetCommand, owner: unknown }> = []
const changeListeners = new Set<() => void>()
const widgets: NewTabWidgets = {
  answer: async (command, owner) => { asked.push({ command, owner }); return command.type === 'getWidgets' ? LIST : true },
  onChange: (listener) => { changeListeners.add(listener); return () => { changeListeners.delete(listener) } }
}
const background = { current: () => ({ kind: 'none' }), onChange: () => () => {}, brightness: () => 100, onBrightnessChange: () => () => {} } as unknown as BackgroundStore
let published: NewTabWidgets | undefined = widgets
registerNewTabIpc(DASHBOARD_URL, {} as WindowRegistry, { load: async () => {}, getAll: () => [] } as unknown as BookmarkStore, new FeaturedStore(null), background, { shown: () => null, onChange: () => () => {}, ask: () => {} }, () => undefined, () => published)

function dispatch (frameUrl: string, isTopFrame: boolean, command: unknown, contents: Partial<WebContents> = {}): unknown {
  const handler = handlers.get(NEWTAB_COMMAND_CHANNEL)
  if (handler === undefined) throw new Error('registerNewTabIpc did not register a handler')
  const senderFrame = contents.mainFrame ?? { url: frameUrl }
  const sender = { mainFrame: isTopFrame ? senderFrame : {}, once: () => {}, send: () => {}, isDestroyed: () => false, ...contents } as unknown as WebContents
  return handler({ senderFrame, sender } as unknown as IpcMainInvokeEvent, command)
}

const PLACE = { type: 'placeWidget', id: 'a#widget:x', x: 1, y: 2, width: 3, height: 4 }

describe('the new tab\'s widget commands', () => {
  it('are answered for the dashboard\'s own top frame, with the sender as the owner of what is placed', async () => {
    asked.length = 0
    const sender = { name: 'the new tab', mainFrame: { url: DASHBOARD_URL } } as unknown as Partial<WebContents>
    expect(await dispatch(DASHBOARD_URL, true, { type: 'getWidgets' }, sender)).toEqual(LIST)
    expect(await dispatch(DASHBOARD_URL, true, PLACE, sender)).toBe(true)
    expect(asked.map((each) => each.command.type)).toEqual(['getWidgets', 'placeWidget'])
    expect(asked.every((each) => (each.owner as { name: string }).name === 'the new tab')).toBe(true)
  })

  it('reach the widgets for every command the page may send, and ignore an owner the page names', async () => {
    asked.length = 0
    const sender = { name: 'the new tab', mainFrame: { url: DASHBOARD_URL } } as unknown as Partial<WebContents>
    const commands = [
      { type: 'moveWidget', placement: 'p1', x: 0, y: 0, width: 1, height: 1 }, { type: 'unplaceWidget', placement: 'p1' },
      { type: 'shiftWidget', id: 'a#widget:x', by: 1 }, { type: 'removeWidget', id: 'a#widget:x' }
    ]
    for (const command of commands) await dispatch(DASHBOARD_URL, true, { ...command, owner: 'someone else', sender: 'someone else' }, sender)
    expect(asked.map((each) => each.command.type)).toEqual(commands.map((command) => command.type))
    expect(asked.every((each) => (each.owner as { name: string }).name === 'the new tab')).toBe(true)
  })

  it('are refused to a subframe and to a page that left the dashboard', async () => {
    asked.length = 0
    for (const command of [{ type: 'getWidgets' }, PLACE, { type: 'removeWidget', id: 'a#widget:x' }, { type: 'shiftWidget', id: 'a#widget:x', by: 1 }]) {
      expect(await dispatch(DASHBOARD_URL, false, command)).toBeUndefined()
      expect(await dispatch('https://elsewhere.example/', true, command)).toBeUndefined()
    }
    expect(asked).toEqual([])
  })

  it('list none, and change nothing, until the widgets are published', async () => {
    published = undefined
    expect(await dispatch(DASHBOARD_URL, true, { type: 'getWidgets' })).toEqual({ widgets: [], editable: false })
    expect(await dispatch(DASHBOARD_URL, true, PLACE)).toBeUndefined()
    published = widgets
  })

  it('tell a page that asked for the list when the widgets change', async () => {
    const send = vi.fn()
    const page = { send, isDestroyed: () => false, mainFrame: { url: DASHBOARD_URL } } as unknown as Partial<WebContents>
    await dispatch(DASHBOARD_URL, true, { type: 'getWidgets' }, page)
    for (const listener of changeListeners) listener()
    expect(send).toHaveBeenCalledWith(NEWTAB_WIDGETS_CHANGED_CHANNEL)
  })
})
