import { ipcRenderer, contextBridge, webFrame } from 'electron'
import { addExtensionListener, removeExtensionListener } from './event'

// Orivon patch (UPSTREAM.md patch 45): `extras` run in the main world after
// the library's own namespaces and before the lock below, so an Orivon
// namespace can use `globalThis.__crx` (see the Crx interface) without a
// second preload or a second copy of the event plumbing.
export const injectExtensionAPIs = (extras: ReadonlyArray<() => void> = []) => {
  interface ExtensionMessageOptions {
    noop?: boolean
    defaultResponse?: any
    serialize?: (...args: any[]) => any[]
    // Orivon patch (UPSTREAM.md patch 45): a failing call rejects, or with a
    // trailing callback logs and calls back `undefined`, instead of
    // resolving `undefined` silently.
    strict?: boolean
  }

  const invokeExtension = async function (
    extensionId: string,
    fnName: string,
    options: ExtensionMessageOptions = {},
    ...args: any[]
  ) {
    const callback = typeof args[args.length - 1] === 'function' ? args.pop() : undefined

    if (process.env.NODE_ENV === 'development') {
      console.log(fnName, args)
    }

    if (options.noop) {
      console.warn(`${fnName} is not yet implemented.`)
      if (callback) callback(options.defaultResponse)
      return Promise.resolve(options.defaultResponse)
    }

    if (options.serialize) {
      args = options.serialize(...args)
    }

    let result

    try {
      result = await ipcRenderer.invoke('crx-msg', extensionId, fnName, ...args)
    } catch (e) {
      // TODO: Set chrome.runtime.lastError?
      if (options.strict && !callback) {
        const message = e instanceof Error ? e.message : String(e)
        throw new Error(message.replace(/^Error invoking remote method 'crx-msg': (Error: )?/, ''))
      }
      console.error(e)
      result = undefined
    }

    if (process.env.NODE_ENV === 'development') {
      console.log(fnName, '(result)', result)
    }

    if (callback) {
      callback(result)
    } else {
      return result
    }
  }

  type ConnectNativeCallback = (connectionId: string, send: (message: any) => void) => void
  const connectNative = (
    extensionId: string,
    application: string,
    receive: (message: any) => void,
    disconnect: () => void,
    callback: ConnectNativeCallback,
  ) => {
    const connectionId = (contextBridge as any).executeInMainWorld({
      func: () => crypto.randomUUID(),
    })
    invokeExtension(extensionId, 'runtime.connectNative', {}, connectionId, application)
    const onMessage = (_event: Electron.IpcRendererEvent, message: any) => {
      receive(message)
    }
    ipcRenderer.on(`crx-native-msg-${connectionId}`, onMessage)
    ipcRenderer.once(`crx-native-msg-${connectionId}-disconnect`, () => {
      ipcRenderer.off(`crx-native-msg-${connectionId}`, onMessage)
      disconnect()
    })
    const send = (message: any) => {
      ipcRenderer.send(`crx-native-msg-${connectionId}`, message)
    }
    callback(connectionId, send)
  }

  const disconnectNative = (extensionId: string, connectionId: string) => {
    invokeExtension(extensionId, 'runtime.disconnectNative', {}, connectionId)
  }

  const electronContext = {
    invokeExtension,
    addExtensionListener,
    removeExtensionListener,
    connectNative,
    disconnectNative,
  }

  // Function body to run in the main world.
  // IMPORTANT: This must be self-contained, no closure variable will be included!
  function mainWorldScript() {
    // Use context bridge API or closure variable when context isolation is disabled.
    const electron = ((globalThis as any).electron as typeof electronContext) || electronContext

    const chrome = globalThis.chrome || {}
    const extensionId = chrome.runtime?.id

    // NOTE: This uses a synchronous IPC to get the extension manifest.
    // To avoid this, JS bindings for RendererExtensionRegistry would be
    // required.
    // OFFSCREEN_DOCUMENT contexts do not have this function defined.
    const manifest: chrome.runtime.Manifest =
      (extensionId && chrome.runtime.getManifest?.()) || ({} as any)

    const invokeExtension =
      (fnName: string, opts: ExtensionMessageOptions = {}) =>
      (...args: any[]) =>
        electron.invokeExtension(extensionId, fnName, opts, ...args)

    function imageData2base64(imageData: ImageData) {
      const canvas = document.createElement('canvas')
      const ctx = canvas.getContext('2d')
      if (!ctx) return null

      canvas.width = imageData.width
      canvas.height = imageData.height
      ctx.putImageData(imageData, 0, 0)

      return canvas.toDataURL()
    }

    // Orivon patch (UPSTREAM.md patch 64): the page keeps each registration's key, because a
    // callback passed through the context bridge never matches the one passed to remove it.
    let listenerKeySeq = 0

    class ExtensionEvent<T extends Function> implements chrome.events.Event<T> {
      private keys = new Map<T, string>()

      constructor(private name: string) {}

      addListener(callback: T) {
        if (this.keys.has(callback)) return
        const key = `${this.name}#${++listenerKeySeq}`
        this.keys.set(callback, key)
        electron.addExtensionListener(extensionId, this.name, callback, key)
      }
      removeListener(callback: T) {
        const key = this.keys.get(callback)
        if (key === undefined) return
        this.keys.delete(callback)
        electron.removeExtensionListener(extensionId, this.name, callback, key)
      }

      getRules(callback: (rules: chrome.events.Rule[]) => void): void
      getRules(ruleIdentifiers: string[], callback: (rules: chrome.events.Rule[]) => void): void
      getRules(ruleIdentifiers: any, callback?: any) {
        throw new Error('Method not implemented.')
      }
      hasListener(callback: T): boolean {
        return this.keys.has(callback)
      }
      removeRules(ruleIdentifiers?: string[] | undefined, callback?: (() => void) | undefined): void
      removeRules(callback?: (() => void) | undefined): void
      removeRules(ruleIdentifiers?: any, callback?: any) {
        throw new Error('Method not implemented.')
      }
      addRules(
        rules: chrome.events.Rule[],
        callback?: ((rules: chrome.events.Rule[]) => void) | undefined,
      ): void {
        throw new Error('Method not implemented.')
      }
      hasListeners(): boolean {
        return this.keys.size > 0
      }
    }

    // Orivon patch (UPSTREAM.md patch 83): the `{ url: [UrlFilter] }` a webNavigation listener is added with, matched
    // as Chrome matches it. A filter that is not understood throws, so a listener never runs for every address instead.
    function urlFilterMatcher(filters: any): (address: string) => boolean {
      const list = filters?.url
      // As in Chrome, filters that name no address are filters for every address.
      if (list === undefined || (Array.isArray(list) && list.length === 0)) return () => true
      if (!Array.isArray(list)) throw new TypeError('filters.url should be an array.')
      const dotted = (value: string) => (value.startsWith('.') ? value : `.${value}`)
      const query = (value: string) => (value === '' || value.startsWith('?') ? value : `?${value}`)
      const ports: Record<string, number> = { 'http:': 80, 'https:': 443, 'ws:': 80, 'wss:': 443, 'ftp:': 21 }
      type Part = (value: any) => (url: URL) => boolean
      // The number an IP address in a URL's canonical form stands for; undefined for a name.
      const address = (hostname: string): { bits: number; value: bigint } | undefined => {
        const groups = (text: string) => (text === '' ? [] : text.split(':'))
        if (hostname.startsWith('[')) {
          const [head, tail] = hostname.slice(1, -1).split('::')
          const before = groups(head!)
          const after = groups(tail ?? '')
          const all = [...before, ...Array(8 - before.length - after.length).fill('0'), ...after]
          return { bits: 128, value: all.reduce((n, one) => (n << BigInt(16)) | BigInt(`0x${one}`), BigInt(0)) }
        }
        if (!/^\d+(\.\d+){3}$/.test(hostname)) return undefined
        return { bits: 32, value: hostname.split('.').reduce((n, one) => (n << BigInt(8)) | BigInt(one), BigInt(0)) }
      }
      const block = (text: unknown) => {
        const [literal, length, more] = String(text).split('/')
        const spelled = literal!.includes(':') ? `[${literal}]` : literal
        const start = address(new URL(`http://${spelled}/`).hostname)
        const prefix = Number(length)
        if (!start || more !== undefined || !/^\d+$/.test(length ?? '') || prefix > start.bits) {
          throw new TypeError(`Invalid CIDR block '${String(text)}'`)
        }
        const shift = BigInt(start.bits - prefix)
        return { bits: start.bits, shift, network: start.value >> shift }
      }
      const without = (url: URL, search: boolean) => (search ? url.href.split('#')[0]! : url.href.split(/[?#]/)[0]!)
      const host = (url: URL) => `.${url.hostname}`
      const parts: Record<string, Part> = {
        hostContains: (v) => (u) => host(u).includes(v),
        hostEquals: (v) => (u) => host(u) === dotted(v),
        hostPrefix: (v) => (u) => host(u).startsWith(dotted(v)),
        hostSuffix: (v) => (u) => host(u).endsWith(v),
        pathContains: (v) => (u) => u.pathname.includes(v),
        pathEquals: (v) => (u) => u.pathname === v,
        pathPrefix: (v) => (u) => u.pathname.startsWith(v),
        pathSuffix: (v) => (u) => u.pathname.endsWith(v),
        queryContains: (v) => (u) => u.search.includes(v),
        queryEquals: (v) => (u) => u.search === query(v),
        queryPrefix: (v) => (u) => u.search.startsWith(query(v)),
        querySuffix: (v) => (u) => u.search.endsWith(v),
        urlContains: (v) => (u) => without(u, true).includes(v),
        urlEquals: (v) => (u) => without(u, true) === v,
        urlPrefix: (v) => (u) => without(u, true).startsWith(v),
        urlSuffix: (v) => (u) => without(u, true).endsWith(v),
        urlMatches: (v) => { const re = new RegExp(v); return (u) => re.test(without(u, true)) },
        originAndPathMatches: (v) => { const re = new RegExp(v); return (u) => re.test(without(u, false)) },
        cidrBlocks: (v: unknown[]) => {
          const blocks = v.map(block)
          return (u) => {
            const ip = address(u.hostname)
            return !!ip && blocks.some((one) => one.bits === ip.bits && ip.value >> one.shift === one.network)
          }
        },
        schemes: (v: string[]) => (u) => v.includes(u.protocol.slice(0, -1)),
        ports: (v: Array<number | [number, number]>) => (u) => {
          const port = u.port === '' ? ports[u.protocol] : Number(u.port)
          return port !== undefined && v.some((one) => (Array.isArray(one) ? port >= one[0] && port <= one[1] : port === one))
        },
      }
      const compiled = list.map((filter: any) =>
        Object.keys(filter).map((key) => {
          if (!Object.prototype.hasOwnProperty.call(parts, key)) throw new TypeError(`Unsupported url filter '${key}'`)
          return parts[key]!(filter[key])
        }),
      )
      return (address: string) => {
        let url: URL
        try {
          url = new URL(address)
        } catch {
          return false
        }
        return compiled.some((tests) => tests.every((test) => test(url)))
      }
    }

    class NavigationEvent<T extends Function> extends ExtensionEvent<T> {
      private filtered = new Map<T, T>()

      override addListener(callback: T, filters?: unknown) {
        if (this.filtered.has(callback)) return
        if (filters === undefined || filters === null) return super.addListener(callback)
        const matches = urlFilterMatcher(filters)
        const deliver = ((details: any) => {
          if (matches(details?.url)) callback(details)
        }) as unknown as T
        this.filtered.set(callback, deliver)
        super.addListener(deliver)
      }

      override removeListener(callback: T) {
        super.removeListener(this.filtered.get(callback) ?? callback)
        this.filtered.delete(callback)
      }

      override hasListener(callback: T): boolean {
        return super.hasListener(this.filtered.get(callback) ?? callback)
      }
    }

    // chrome.types.ChromeSetting<any>
    class ChromeSetting {
      set() {}
      get() {}
      clear() {}
      onChange = {
        addListener: () => {},
      }
    }

    class Event<T extends Function> implements Partial<chrome.events.Event<T>> {
      private listeners: T[] = []

      _emit(...args: any[]) {
        this.listeners.forEach((listener) => {
          listener(...args)
        })
      }

      addListener(callback: T): void {
        this.listeners.push(callback)
      }
      removeListener(callback: T): void {
        const index = this.listeners.indexOf(callback)
        if (index > -1) {
          this.listeners.splice(index, 1)
        }
      }
    }

    class NativePort implements chrome.runtime.Port {
      private connectionId: string = ''
      private connected = false
      private pending: any[] = []

      name: string = ''

      _init = (connectionId: string, send: (message: any) => void) => {
        this.connected = true
        this.connectionId = connectionId
        this._send = send

        this.pending.forEach((msg) => this.postMessage(msg))
        this.pending = []

        Object.defineProperty(this, '_init', { value: undefined })
      }

      _send(message: any) {
        this.pending.push(message)
      }

      _receive(message: any) {
        ;(this.onMessage as any)._emit(message)
      }

      _disconnect() {
        this.disconnect()
      }

      postMessage(message: any) {
        this._send(message)
      }
      disconnect() {
        if (this.connected) {
          electron.disconnectNative(extensionId, this.connectionId)
          ;(this.onDisconnect as any)._emit()
          this.connected = false
        }
      }
      onMessage: chrome.runtime.PortMessageEvent = new Event() as any
      onDisconnect: chrome.runtime.PortDisconnectEvent = new Event() as any
    }

    type DeepPartial<T> = {
      [P in keyof T]?: DeepPartial<T[P]>
    }

    type APIFactoryMap = {
      [apiName in keyof typeof chrome]: {
        shouldInject?: () => boolean
        factory: (
          base: DeepPartial<(typeof chrome)[apiName]>,
        ) => DeepPartial<(typeof chrome)[apiName]>
      }
    }

    const browserActionFactory = (base: DeepPartial<typeof globalThis.chrome.browserAction>) => {
      const api = {
        ...base,

        setTitle: invokeExtension('browserAction.setTitle'),
        getTitle: invokeExtension('browserAction.getTitle'),

        setIcon: invokeExtension('browserAction.setIcon', {
          serialize: (details: chrome.action.TabIconDetails) => {
            if (details.imageData) {
              if (manifest.manifest_version === 3) {
                // TODO(mv3): might need to use offscreen document to serialize
                console.warn(
                  'action.setIcon with imageData is not yet supported by electron-chrome-extensions',
                )
                details.imageData = undefined
              } else if (details.imageData instanceof ImageData) {
                details.imageData = imageData2base64(details.imageData) as any
              } else {
                details.imageData = Object.entries(details.imageData).reduce(
                  (obj: any, pair: any[]) => {
                    obj[pair[0]] = imageData2base64(pair[1])
                    return obj
                  },
                  {},
                )
              }
            }

            return [details]
          },
        }),

        setPopup: invokeExtension('browserAction.setPopup'),
        getPopup: invokeExtension('browserAction.getPopup'),

        setBadgeText: invokeExtension('browserAction.setBadgeText'),
        getBadgeText: invokeExtension('browserAction.getBadgeText'),

        setBadgeBackgroundColor: invokeExtension('browserAction.setBadgeBackgroundColor'),
        getBadgeBackgroundColor: invokeExtension('browserAction.getBadgeBackgroundColor'),

        getUserSettings: invokeExtension('browserAction.getUserSettings'),

        enable: invokeExtension('browserAction.enable', { noop: true }),
        disable: invokeExtension('browserAction.disable', { noop: true }),

        openPopup: invokeExtension('browserAction.openPopup'),

        onClicked: new ExtensionEvent('browserAction.onClicked'),
      }

      return api
    }

    /**
     * Factories for each additional chrome.* API.
     */
    const apiDefinitions: Partial<APIFactoryMap> = {
      action: {
        shouldInject: () => manifest.manifest_version === 3 && !!manifest.action,
        factory: browserActionFactory,
      },

      browserAction: {
        shouldInject: () => manifest.manifest_version === 2 && !!manifest.browser_action,
        factory: browserActionFactory,
      },

      commands: {
        factory: (base) => {
          return {
            ...base,
            getAll: invokeExtension('commands.getAll'),
            onCommand: new ExtensionEvent('commands.onCommand'),
          }
        },
      },

      contextMenus: {
        factory: (base) => {
          let menuCounter = 0
          const menuCallbacks: {
            [key: string]: chrome.contextMenus.CreateProperties['onclick']
          } = {}
          const menuCreate = invokeExtension('contextMenus.create')

          let hasInternalListener = false
          const addInternalListener = () => {
            api.onClicked.addListener((info, tab) => {
              const callback = menuCallbacks[info.menuItemId]
              if (callback && tab) callback(info, tab)
            })
            hasInternalListener = true
          }

          const api = {
            ...base,
            create: function (
              createProperties: chrome.contextMenus.CreateProperties,
              callback?: Function,
            ) {
              if (typeof createProperties.id === 'undefined') {
                createProperties.id = `${++menuCounter}`
              }
              if (createProperties.onclick) {
                if (!hasInternalListener) addInternalListener()
                menuCallbacks[createProperties.id] = createProperties.onclick
                delete createProperties.onclick
              }
              menuCreate(createProperties, callback)
              return createProperties.id
            },
            update: invokeExtension('contextMenus.update', { noop: true }),
            remove: invokeExtension('contextMenus.remove'),
            removeAll: invokeExtension('contextMenus.removeAll'),
            onClicked: new ExtensionEvent<
              (info: chrome.contextMenus.OnClickData, tab: chrome.tabs.Tab) => void
            >('contextMenus.onClicked'),
          }

          return api
        },
      },

      cookies: {
        // Orivon patch: chrome.cookies is injected only for an extension
        // whose manifest declares the `cookies` permission -- the real
        // gate is main-side (router.ts's own `permission` check on every
        // handler here, api/cookies.ts's UPSTREAM.md entry), this is
        // belt-and-suspenders so a page without the permission never even
        // sees the API object.
        shouldInject: () => Array.isArray(manifest.permissions) && manifest.permissions.includes('cookies'),
        factory: (base) => {
          return {
            ...base,
            get: invokeExtension('cookies.get'),
            getAll: invokeExtension('cookies.getAll'),
            set: invokeExtension('cookies.set'),
            remove: invokeExtension('cookies.remove'),
            getAllCookieStores: invokeExtension('cookies.getAllCookieStores'),
            onChanged: new ExtensionEvent('cookies.onChanged'),
          }
        },
      },

      // TODO: implement
      downloads: {
        factory: (base) => {
          return {
            ...base,
            acceptDanger: invokeExtension('downloads.acceptDanger', { noop: true }),
            cancel: invokeExtension('downloads.cancel', { noop: true }),
            download: invokeExtension('downloads.download', { noop: true }),
            erase: invokeExtension('downloads.erase', { noop: true }),
            getFileIcon: invokeExtension('downloads.getFileIcon', { noop: true }),
            open: invokeExtension('downloads.open', { noop: true }),
            pause: invokeExtension('downloads.pause', { noop: true }),
            removeFile: invokeExtension('downloads.removeFile', { noop: true }),
            resume: invokeExtension('downloads.resume', { noop: true }),
            search: invokeExtension('downloads.search', { noop: true }),
            setUiOptions: invokeExtension('downloads.setUiOptions', { noop: true }),
            show: invokeExtension('downloads.show', { noop: true }),
            showDefaultFolder: invokeExtension('downloads.showDefaultFolder', { noop: true }),
            onChanged: new ExtensionEvent('downloads.onChanged'),
            onCreated: new ExtensionEvent('downloads.onCreated'),
            onDeterminingFilename: new ExtensionEvent('downloads.onDeterminingFilename'),
            onErased: new ExtensionEvent('downloads.onErased'),
          }
        },
      },

      extension: {
        factory: (base) => {
          return {
            ...base,
            isAllowedFileSchemeAccess: invokeExtension('extension.isAllowedFileSchemeAccess', {
              noop: true,
              defaultResponse: false,
            }),
            isAllowedIncognitoAccess: invokeExtension('extension.isAllowedIncognitoAccess', {
              noop: true,
              defaultResponse: false,
            }),
            // TODO: Add native implementation
            getViews: () => [],
          }
        },
      },

      i18n: {
        shouldInject: () => manifest.manifest_version === 3,
        factory: (base) => {
          // Electron configuration prevented this API from being available.
          // https://github.com/electron/electron/pull/45031
          if (base.getMessage) {
            return base
          }

          return {
            ...base,
            getUILanguage: () => 'en-US',
            getAcceptLanguages: (callback: any) => {
              const results = ['en-US']
              if (callback) {
                queueMicrotask(() => callback(results))
              }
              return Promise.resolve(results)
            },
            getMessage: (messageName: string) => messageName,
          }
        },
      },

      notifications: {
        // Orivon patch: matches api/notifications.ts's own new `permission:
        // 'notifications'` handler option, the same belt-and-suspenders
        // shape `cookies` (above) already uses.
        shouldInject: () => Array.isArray(manifest.permissions) && manifest.permissions.includes('notifications'),
        factory: (base) => {
          return {
            ...base,
            clear: invokeExtension('notifications.clear'),
            create: invokeExtension('notifications.create'),
            getAll: invokeExtension('notifications.getAll'),
            getPermissionLevel: invokeExtension('notifications.getPermissionLevel'),
            update: invokeExtension('notifications.update'),
            onClicked: new ExtensionEvent('notifications.onClicked'),
            onButtonClicked: new ExtensionEvent('notifications.onButtonClicked'),
            onClosed: new ExtensionEvent('notifications.onClosed'),
          }
        },
      },

      permissions: {
        factory: (base) => {
          return {
            ...base,
            contains: invokeExtension('permissions.contains'),
            getAll: invokeExtension('permissions.getAll'),
            remove: invokeExtension('permissions.remove'),
            request: invokeExtension('permissions.request'),
            onAdded: new ExtensionEvent('permissions.onAdded'),
            onRemoved: new ExtensionEvent('permissions.onRemoved'),
          }
        },
      },

      privacy: {
        factory: (base) => {
          return {
            ...base,
            network: {
              networkPredictionEnabled: new ChromeSetting(),
              webRTCIPHandlingPolicy: new ChromeSetting(),
            },
            services: {
              autofillAddressEnabled: new ChromeSetting(),
              autofillCreditCardEnabled: new ChromeSetting(),
              passwordSavingEnabled: new ChromeSetting(),
            },
            websites: {
              hyperlinkAuditingEnabled: new ChromeSetting(),
            },
          }
        },
      },

      runtime: {
        factory: (base) => {
          return {
            ...base,
            connectNative: (application: string) => {
              const port = new NativePort()
              const receive = port._receive.bind(port)
              const disconnect = port._disconnect.bind(port)
              const callback: ConnectNativeCallback = (connectionId, send) => {
                port._init(connectionId, send)
              }
              electron.connectNative(extensionId, application, receive, disconnect, callback)
              return port
            },
            openOptionsPage: invokeExtension('runtime.openOptionsPage'),
            sendNativeMessage: invokeExtension('runtime.sendNativeMessage'),
            // Orivon patch (UPSTREAM.md, patch 32): absent from Electron's
            // own native chrome.runtime -- see api/runtime.ts's own doc.
            getContexts: invokeExtension('runtime.getContexts'),
          }
        },
      },

      storage: {
        factory: (base) => {
          const local = base && base.local
          // Orivon patch (UPSTREAM.md, patch 63): `managed` is Chrome's
          // read-only policy store, empty while no policy is set -- never
          // `local`. An extension that caches `managed.get()` into `local`
          // (uBlock Origin's `cachedManagedStorage`) would otherwise copy its
          // whole local store, the previous copy included, into itself on
          // every start. Self-contained: this factory runs as source text in
          // the extension's own realm.
          const lastArgCallback = (args: unknown[]): ((...values: unknown[]) => void) | undefined => {
            const last = args[args.length - 1]
            return typeof last === 'function' ? last as (...values: unknown[]) => void : undefined
          }
          // As Chrome does: a call given a callback returns nothing, one without returns a promise.
          const answer = (args: unknown[], value: unknown): Promise<unknown> | undefined => {
            const callback = lastArgCallback(args)
            if (callback === undefined) return Promise.resolve(value)
            callback(value)
            return undefined
          }
          const readOnly = 'This is a read-only store.'
          // A callback learns of the refusal through chrome.runtime.lastError, set
          // only while it runs and then put back as it was, as Chrome does.
          const refuse = (args: unknown[]): Promise<never> | undefined => {
            const callback = lastArgCallback(args)
            if (callback === undefined) return Promise.reject(new Error(readOnly))
            const runtime = (globalThis as { chrome?: { runtime?: object } }).chrome?.runtime
            const before = runtime === undefined ? undefined : Object.getOwnPropertyDescriptor(runtime, 'lastError')
            let shown = false
            try {
              if (runtime !== undefined) {
                Object.defineProperty(runtime, 'lastError', { configurable: true, get: () => ({ message: readOnly }) })
                shown = true
              }
            } catch {
              console.error(`chrome.storage.managed: ${readOnly}`)
            }
            try {
              callback()
            } finally {
              if (shown && runtime !== undefined) {
                if (before === undefined) delete (runtime as { lastError?: unknown }).lastError
                else Object.defineProperty(runtime, 'lastError', before)
              }
            }
            return undefined
          }
          const managed = {
            get: (...args: unknown[]) => answer(args, {}),
            getKeys: (...args: unknown[]) => answer(args, []),
            getBytesInUse: (...args: unknown[]) => answer(args, 0),
            set: (...args: unknown[]) => refuse(args),
            remove: (...args: unknown[]) => refuse(args),
            clear: (...args: unknown[]) => refuse(args),
            setAccessLevel: (...args: unknown[]) => refuse(args),
            onChanged: { addListener: () => {}, removeListener: () => {}, hasListener: () => false, hasListeners: () => false },
          } as unknown as chrome.storage.StorageArea
          return {
            ...base,
            // TODO: provide a sync backend for browsers to opt-in to. Spread
            // conditionally, not `sync: local` -- under
            // `exactOptionalPropertyTypes`, an optional property may be
            // omitted but never explicitly set to `undefined`, and `local`
            // is `undefined` whenever `base.local` itself is.
            managed,
            ...(local === undefined ? {} : { sync: local }),
          }
        },
      },

      tabs: {
        factory: (base) => {
          const api = {
            ...base,
            create: invokeExtension('tabs.create'),
            executeScript: async function (
              arg1: unknown,
              arg2: unknown,
              arg3: unknown,
            ): Promise<any> {
              // Electron's implementation of chrome.tabs.executeScript is in
              // C++, but it doesn't support implicit execution in the active
              // tab. To handle this, we need to get the active tab ID and
              // pass it into the C++ implementation ourselves.
              if (typeof arg1 === 'object') {
                const [activeTab] = await api.query({
                  active: true,
                  windowId: chrome.windows.WINDOW_ID_CURRENT,
                })
                return api.executeScript(activeTab.id, arg1, arg2)
              } else {
                return (base.executeScript as typeof chrome.tabs.executeScript)(
                  arg1 as number,
                  arg2 as chrome.tabs.InjectDetails,
                  arg3 as () => {},
                )
              }
            },
            get: invokeExtension('tabs.get'),
            getCurrent: invokeExtension('tabs.getCurrent'),
            getAllInWindow: invokeExtension('tabs.getAllInWindow'),
            insertCSS: invokeExtension('tabs.insertCSS'),
            query: invokeExtension('tabs.query'),
            reload: invokeExtension('tabs.reload'),
            update: invokeExtension('tabs.update'),
            remove: invokeExtension('tabs.remove'),
            goBack: invokeExtension('tabs.goBack'),
            goForward: invokeExtension('tabs.goForward'),
            onCreated: new ExtensionEvent('tabs.onCreated'),
            onRemoved: new ExtensionEvent('tabs.onRemoved'),
            onUpdated: new ExtensionEvent('tabs.onUpdated'),
            onActivated: new ExtensionEvent('tabs.onActivated'),
            onReplaced: new ExtensionEvent('tabs.onReplaced'),
            onDetached: new ExtensionEvent('tabs.onDetached'),
            onAttached: new ExtensionEvent('tabs.onAttached'),
          }
          return api
        },
      },

      topSites: {
        factory: () => {
          return {
            get: invokeExtension('topSites.get', { noop: true, defaultResponse: [] }),
          }
        },
      },

      webNavigation: {
        // Orivon patch: same shape as chrome.cookies above -- the real
        // gate is main-side (router.ts's `permission` check, this file's
        // UPSTREAM.md entry).
        shouldInject: () => Array.isArray(manifest.permissions) && manifest.permissions.includes('webNavigation'),
        factory: (base) => {
          return {
            ...base,
            getFrame: invokeExtension('webNavigation.getFrame'),
            getAllFrames: invokeExtension('webNavigation.getAllFrames'),
            onBeforeNavigate: new NavigationEvent('webNavigation.onBeforeNavigate'),
            onCommitted: new NavigationEvent('webNavigation.onCommitted'),
            onCompleted: new NavigationEvent('webNavigation.onCompleted'),
            onCreatedNavigationTarget: new NavigationEvent(
              'webNavigation.onCreatedNavigationTarget',
            ),
            onDOMContentLoaded: new NavigationEvent('webNavigation.onDOMContentLoaded'),
            onErrorOccurred: new NavigationEvent('webNavigation.onErrorOccurred'),
            onHistoryStateUpdated: new NavigationEvent('webNavigation.onHistoryStateUpdated'),
            onReferenceFragmentUpdated: new NavigationEvent(
              'webNavigation.onReferenceFragmentUpdated',
            ),
            onTabReplaced: new ExtensionEvent('webNavigation.onTabReplaced'),
          }
        },
      },

      // Orivon patch (UPSTREAM.md patch 10): chrome.declarativeNetRequest,
      // chrome.sidePanel, chrome.userScripts and the rest of
      // chrome.webRequest were entirely absent (only
      // webRequest.onHeadersReceived existed). userScripts resolves as no-ops:
      // no real user script world. chrome.sidePanel is Orivon's own
      // (src/preload/extension-apis/side-panel.ts, patch 70).
      // declarativeNetRequest's own methods (UPSTREAM.md patch 15) call
      // through this session's crx-msg IPC like every other real API here;
      // src/main/extensions/dnr-api.ts is the main-side handler.
      declarativeNetRequest: {
        factory: (base) => {
          return {
            ...base,
            updateDynamicRules: invokeExtension('declarativeNetRequest.updateDynamicRules'),
            updateSessionRules: invokeExtension('declarativeNetRequest.updateSessionRules'),
            updateEnabledRulesets: invokeExtension('declarativeNetRequest.updateEnabledRulesets'),
            setExtensionActionOptions: invokeExtension('declarativeNetRequest.setExtensionActionOptions'),
            getDynamicRules: invokeExtension('declarativeNetRequest.getDynamicRules'),
            getSessionRules: invokeExtension('declarativeNetRequest.getSessionRules'),
            getEnabledRulesets: invokeExtension('declarativeNetRequest.getEnabledRulesets'),
            getAvailableStaticRuleCount: invokeExtension('declarativeNetRequest.getAvailableStaticRuleCount'),
            getMatchedRules: invokeExtension('declarativeNetRequest.getMatchedRules'),
            testMatchOutcome: invokeExtension('declarativeNetRequest.testMatchOutcome'),
            isRegexSupported: invokeExtension('declarativeNetRequest.isRegexSupported'),
            onRuleMatchedDebug: new ExtensionEvent('declarativeNetRequest.onRuleMatchedDebug'),
          }
        },
      },

      // Orivon patch (UPSTREAM.md, patch 32): real implementations, gated
      // the same way cookies/webNavigation/notifications already are --
      // shouldInject on the manifest permission, actual enforcement in
      // router.ts's own `permission` handler option server-side.
      offscreen: {
        shouldInject: () => Array.isArray(manifest.permissions) && manifest.permissions.includes('offscreen'),
        factory: (base) => {
          return {
            ...base,
            createDocument: invokeExtension('offscreen.createDocument'),
            closeDocument: invokeExtension('offscreen.closeDocument'),
            hasDocument: invokeExtension('offscreen.hasDocument'),
          }
        },
      },

      // Orivon patch (UPSTREAM.md, patch 33)
      tabCapture: {
        shouldInject: () => Array.isArray(manifest.permissions) && manifest.permissions.includes('tabCapture'),
        factory: (base) => {
          return {
            ...base,
            getMediaStreamId: invokeExtension('tabCapture.getMediaStreamId'),
            getCapturedTabs: invokeExtension('tabCapture.getCapturedTabs'),
            onStatusChanged: new ExtensionEvent('tabCapture.onStatusChanged'),
          }
        },
      },

      userScripts: {
        factory: (base) => {
          return {
            ...base,
            register: async () => {},
            getScripts: async () => [],
            unregister: async () => {},
            update: async () => {},
            configureWorld: async () => {},
          }
        },
      },

      webRequest: {
        factory: (base) => {
          return {
            ...base,
            onBeforeRequest: new ExtensionEvent('webRequest.onBeforeRequest'),
            onBeforeSendHeaders: new ExtensionEvent('webRequest.onBeforeSendHeaders'),
            onSendHeaders: new ExtensionEvent('webRequest.onSendHeaders'),
            onHeadersReceived: new ExtensionEvent('webRequest.onHeadersReceived'),
            onAuthRequired: new ExtensionEvent('webRequest.onAuthRequired'),
            onResponseStarted: new ExtensionEvent('webRequest.onResponseStarted'),
            onBeforeRedirect: new ExtensionEvent('webRequest.onBeforeRedirect'),
            onCompleted: new ExtensionEvent('webRequest.onCompleted'),
            onErrorOccurred: new ExtensionEvent('webRequest.onErrorOccurred'),
          }
        },
      },

      windows: {
        factory: (base) => {
          return {
            ...base,
            WINDOW_ID_NONE: -1,
            WINDOW_ID_CURRENT: -2,
            get: invokeExtension('windows.get'),
            getCurrent: invokeExtension('windows.getCurrent'),
            getLastFocused: invokeExtension('windows.getLastFocused'),
            getAll: invokeExtension('windows.getAll'),
            create: invokeExtension('windows.create'),
            update: invokeExtension('windows.update'),
            remove: invokeExtension('windows.remove'),
            onCreated: new ExtensionEvent('windows.onCreated'),
            onRemoved: new ExtensionEvent('windows.onRemoved'),
            onFocusChanged: new ExtensionEvent('windows.onFocusChanged'),
            onBoundsChanged: new ExtensionEvent('windows.onBoundsChanged'),
          }
        },
      },
    }

    // Initialize APIs
    Object.keys(apiDefinitions).forEach((key: any) => {
      const apiName: keyof typeof chrome = key
      const baseApi = chrome[apiName] as any
      const api = apiDefinitions[apiName]!

      // Allow APIs to opt-out of being available in this context.
      if (api.shouldInject && !api.shouldInject()) return

      // Orivon patch (UPSTREAM.md patch 11): enumerable false, was true.
      // Kept as a harmless extra guard (one less enumerable surface for any
      // code that walks chrome.*'s own keys); the property below is what
      // actually stops MetaMask's LavaMoat "scuttling mode" from throwing
      // reading chrome.*.
      Object.defineProperty(chrome, apiName, {
        value: api.factory(baseApi),
        enumerable: false,
        configurable: true,
      })
    })

    // Orivon patch (UPSTREAM.md patch 45): what an extra main-world function
    // may use, removed again by finalizeScript.
    const declares = (permission: string) =>
      [manifest.permissions, manifest.optional_permissions].some(
        (list) => Array.isArray(list) && (list as unknown[]).includes(permission),
      )
    Object.defineProperty(globalThis, '__crx', {
      configurable: true,
      enumerable: false,
      writable: true,
      value: {
        extensionId,
        manifest,
        context: typeof document === 'undefined' ? 'worker' : 'page',
        declares,
        call: (name: string) => invokeExtension(name, { strict: true }),
        event: (name: string) => new ExtensionEvent<any>(name),
        define: (ns: string, build: (base: any) => object) => {
          Object.defineProperty(chrome, ns, {
            value: build((chrome as any)[ns]),
            enumerable: false,
            configurable: true,
          })
        },
      },
    })

    void 0 // no return
  }

  // Orivon patch (UPSTREAM.md patch 45): the lock that used to end
  // mainWorldScript, run after the extras. IMPORTANT: self-contained.
  function finalizeScript() {
    const crx = (globalThis as any).__crx
    const manifest: any = crx?.manifest || {}
    const chrome = globalThis.chrome

    // Remove access to internals
    delete (globalThis as any).__crx
    delete (globalThis as any).electron

    // Orivon patch (UPSTREAM.md patch 61): Chromium gives an extension context
    // a `browser` global beside `chrome`, a separate object that carries only
    // Electron's native namespaces. Extensions written for both browsers take
    // `self.browser || self.chrome`, so they got a `browser` without this
    // library's namespaces and failed at load on the first one they touched.
    // Every namespace of `chrome` is copied onto it, as the same object.
    const browserGlobal = (globalThis as any).browser
    if (browserGlobal && browserGlobal !== chrome) {
      for (const name of Object.getOwnPropertyNames(chrome)) {
        try {
          if ((browserGlobal as any)[name] === (chrome as any)[name]) continue
          Object.defineProperty(browserGlobal, name, {
            value: (chrome as any)[name],
            enumerable: false,
            configurable: true,
            writable: true,
          })
        } catch {
          // A property the page's own realm made non-configurable stays as it is, and a getter that
          // throws is skipped: the chrome lock below must always run.
        }
      }
    }

    // Orivon patch (UPSTREAM.md patch 12): lock the top-level `chrome`
    // global itself to non-configurable/non-writable. MetaMask's own
    // LavaMoat "scuttling mode" walks every CONFIGURABLE own property name
    // of globalThis (and its prototype chain) and replaces it with a
    // throwing accessor; a non-configurable, non-writable property is the
    // one case its own code skips outright. MEASURED: with this change,
    // a real MetaMask 13.50.0 popup and service worker no longer throw
    // "property 'chrome' of globalThis is inaccessible under scuttling
    // mode" (0 occurrences across a full real-extensions run that
    // previously threw it in both contexts every time); the popup renders
    // its real content. Provisional: real Chrome's own native `chrome`
    // binding is believed to be non-configurable for the same reason
    // (LavaMoat's own scuttle() skips exactly that case), which is why a
    // real Chrome extension's own LavaMoat setup never needed to protect
    // it -- unconfirmed against real Chrome's own internals, only inferred
    // from what makes Electron's (ordinary, configurable-by-default) global
    // behave the same way.
    const chromeDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'chrome')
    if (chromeDescriptor?.configurable === true) {
      Object.defineProperty(globalThis, 'chrome', { value: chrome, writable: false, configurable: false })
    }

    // Orivon patch (UPSTREAM.md patch 45): a manifest.devtools_page document
    // stays unfrozen; Electron attaches chrome.devtools after this preload
    // ran, and a frozen chrome makes that attach fail.
    const isDevtoolsPage =
      typeof manifest.devtools_page === 'string' && location.pathname.endsWith(manifest.devtools_page)
    if (!isDevtoolsPage) Object.freeze(chrome)

    void 0 // no return
  }

  if (!process.contextIsolated) {
    console.warn(`injectExtensionAPIs: context isolation disabled in ${location.href}`)
    mainWorldScript()
    extras.forEach((extra) => extra())
    finalizeScript()
    return
  }

  try {
    // Expose extension IPC to main world
    contextBridge.exposeInMainWorld('electron', electronContext)

    // Mutate global 'chrome' object with additional APIs in the main world.
    if ('executeInMainWorld' in contextBridge) {
      ;(contextBridge as any).executeInMainWorld({
        func: mainWorldScript,
      })
      // One failing extra must not leave the page unlocked or without the
      // others, so each runs on its own and finalizeScript always follows.
      for (const extra of extras) {
        try {
          ;(contextBridge as any).executeInMainWorld({ func: extra })
        } catch (error) {
          console.error(`injectExtensionAPIs extra failed (${location.href})`)
          console.error(error)
        }
      }
      ;(contextBridge as any).executeInMainWorld({
        func: finalizeScript,
      })
    } else {
      // TODO(mv3): remove webFrame usage
      webFrame.executeJavaScript(`(${mainWorldScript}());`)
      for (const extra of extras) webFrame.executeJavaScript(`(${extra}());`)
      webFrame.executeJavaScript(`(${finalizeScript}());`)
    }
  } catch (error) {
    console.error(`injectExtensionAPIs error (${location.href})`)
    console.error(error)
  }
}
