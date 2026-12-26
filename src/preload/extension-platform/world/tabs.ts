import type { AnyFunction, PlatformCrx } from './types.js'

/** `chrome.tabs`, `chrome.windows`, `chrome.webNavigation` and `chrome.tabCapture`. */
export function tabsWorld (): void {
  const crx = (globalThis as unknown as { __crx: PlatformCrx }).__crx
  const manifest = crx.manifest as { permissions?: unknown }
  const { Map, console } = globalThis
  const granted = (permission: string): boolean => Array.isArray(manifest.permissions) && manifest.permissions.includes(permission)
  const members = (ns: string, calls: string[], events: string[]): Record<string, unknown> => {
    const built: Record<string, unknown> = {}
    for (const name of calls) built[name] = crx.loose(`${ns}.${name}`)
    for (const name of events) built[name] = crx.event(`${ns}.${name}`)
    return built
  }

  crx.define('tabs', (base) => {
    const native = base?.executeScript as AnyFunction | undefined
    const tabs = members('tabs', [
      'create', 'get', 'getCurrent', 'getAllInWindow', 'insertCSS', 'query', 'reload', 'update', 'remove', 'goBack', 'goForward'
    ], ['onCreated', 'onRemoved', 'onUpdated', 'onActivated', 'onReplaced', 'onDetached', 'onAttached'])
    const query = crx.loose('tabs.query')
    const run = (...args: unknown[]): unknown => {
      const given = [...args]
      while (given.length > 0 && given[given.length - 1] === undefined) given.pop()
      if (native !== undefined) return native.apply(base, given)
      console.error('tabs.executeScript is not available here')
      const callback = given[given.length - 1]
      if (typeof callback === 'function') callback()
      return undefined
    }
    // Without a tab id (left out, or given as null), the script goes to the tab in front, as this browser names it.
    const executeScript = (a: unknown, b?: unknown, c?: unknown): unknown => {
      const empty = a === null || a === undefined
      if (!empty && typeof a !== 'object') return run(a, b, c)
      const [details, callback] = empty ? [b, c] : [a, b]
      return (query({ active: true, windowId: -2 }) as Promise<any>).then((found) => {
        const id = found?.[0]?.id
        if (id !== undefined) return run(id, details, callback)
        console.error('tabs.executeScript found no tab in front')
        if (typeof callback === 'function') callback()
        return undefined
      })
    }
    return { ...base, ...tabs, executeScript }
  })

  crx.define('windows', (base) => ({
    ...base,
    ...members('windows', ['get', 'getCurrent', 'getLastFocused', 'getAll', 'create', 'update', 'remove'],
      ['onCreated', 'onRemoved', 'onFocusChanged', 'onBoundsChanged']),
    WINDOW_ID_NONE: -1,
    WINDOW_ID_CURRENT: -2
  }))

  if (granted('webNavigation')) {
    const filtered = (name: string): object => {
      const inner = crx.event(name) as any
      const wrappers = new Map<unknown, AnyFunction>()
      return {
        addListener: (callback: AnyFunction, filters?: unknown): void => {
          if (typeof callback !== 'function' || wrappers.has(callback)) return
          const matches = filters === undefined || filters === null ? undefined : crx.urlFilter?.(filters)
          const wrapper = (details: any, ...rest: unknown[]): void => {
            if (matches === undefined || matches(details?.url)) callback(details, ...rest)
          }
          wrappers.set(callback, wrapper)
          inner.addListener(wrapper)
        },
        removeListener: (callback: unknown): void => {
          const wrapper = wrappers.get(callback)
          if (wrapper === undefined) return
          wrappers.delete(callback)
          inner.removeListener(wrapper)
        },
        hasListener: (callback: unknown): boolean => wrappers.has(callback),
        hasListeners: (): boolean => wrappers.size > 0,
        getRules: inner.getRules,
        addRules: inner.addRules,
        removeRules: inner.removeRules
      }
    }
    crx.define('webNavigation', (base) => {
      const built: Record<string, unknown> = { ...base, ...members('webNavigation', ['getFrame', 'getAllFrames'], ['onTabReplaced']) }
      for (const name of [
        'onBeforeNavigate', 'onCommitted', 'onCompleted', 'onCreatedNavigationTarget', 'onDOMContentLoaded',
        'onErrorOccurred', 'onHistoryStateUpdated', 'onReferenceFragmentUpdated'
      ]) built[name] = filtered('webNavigation.' + name)
      return built
    })
  }

  if (granted('tabCapture')) {
    crx.define('tabCapture', (base) => ({
      ...base, ...members('tabCapture', ['getMediaStreamId', 'getCapturedTabs'], ['onStatusChanged'])
    }))
  }
}
