import type { PlatformCrx } from './types.js'

/** `chrome.contextMenus`, whose `onclick` functions stay in the page, and `chrome.commands`. */
export function menusWorld (): void {
  const crx = (globalThis as unknown as { __crx: PlatformCrx }).__crx
  const { String } = globalThis
  const clicks = new Map<unknown, (info: unknown, tab: unknown) => void>()
  const create = crx.loose('contextMenus.create')
  const remove = crx.loose('contextMenus.remove')
  const removeAll = crx.loose('contextMenus.removeAll')
  let made = 0
  let listening = false

  const listen = (): void => {
    if (listening) return
    listening = true
    crx.event('contextMenus.onClicked').addListener((info: any, tab: unknown) => {
      const handler = clicks.get(info?.menuItemId)
      if (handler !== undefined && tab) handler(info, tab)
    })
  }

  crx.define('contextMenus', (base) => ({
    ...base,
    create: (properties: any, callback?: unknown): unknown => {
      // The caller's object is left as it was.
      const { onclick, ...sent } = properties ?? {}
      if (sent.id === undefined || sent.id === null) sent.id = String(++made)
      if (typeof onclick === 'function') {
        clicks.set(sent.id, onclick)
        listen()
      }
      void create(sent, ...(typeof callback === 'function' ? [callback] : []))
      return sent.id
    },
    update: crx.inert('contextMenus.update', undefined),
    remove: (...args: unknown[]) => {
      clicks.delete(args[0])
      return remove(...args)
    },
    removeAll: (...args: unknown[]) => {
      clicks.clear()
      return removeAll(...args)
    },
    onClicked: crx.event('contextMenus.onClicked')
  }))

  crx.define('commands', (base) => ({
    ...base,
    getAll: crx.loose('commands.getAll'),
    onCommand: crx.event('commands.onCommand')
  }))
}
