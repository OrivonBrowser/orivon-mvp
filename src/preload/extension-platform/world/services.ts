import type { PlatformCrx } from './types.js'

/** The namespaces main answers or that do nothing yet: cookies, notifications, offscreen, request rules, downloads, top sites and user scripts. */
export function servicesWorld (): void {
  const crx = (globalThis as unknown as { __crx: PlatformCrx }).__crx
  const manifest = crx.manifest as { permissions?: unknown }
  const granted = (permission: string): boolean => Array.isArray(manifest.permissions) && manifest.permissions.includes(permission)
  const define = (ns: string, calls: string[], events: string[], inert: string[] = [], answer?: unknown): void => {
    crx.define(ns, (base) => {
      const built: Record<string, unknown> = { ...base }
      for (const name of calls) built[name] = crx.loose(`${ns}.${name}`)
      for (const name of inert) built[name] = crx.inert(`${ns}.${name}`, answer)
      for (const name of events) built[name] = crx.event(`${ns}.${name}`)
      return built
    })
  }

  if (granted('cookies')) define('cookies', ['get', 'getAll', 'set', 'remove', 'getAllCookieStores'], ['onChanged'])
  if (granted('notifications')) {
    define('notifications', ['clear', 'create', 'getAll', 'getPermissionLevel', 'update'], ['onClicked', 'onButtonClicked', 'onClosed'])
  }
  if (granted('offscreen')) define('offscreen', ['createDocument', 'closeDocument', 'hasDocument'], [])
  define('declarativeNetRequest', [
    'updateDynamicRules', 'updateSessionRules', 'updateEnabledRulesets', 'setExtensionActionOptions', 'getDynamicRules',
    'getSessionRules', 'getEnabledRulesets', 'getAvailableStaticRuleCount', 'getMatchedRules', 'testMatchOutcome', 'isRegexSupported'
  ], ['onRuleMatchedDebug'])
  define('downloads', [], ['onChanged', 'onCreated', 'onDeterminingFilename', 'onErased'], [
    'acceptDanger', 'cancel', 'download', 'erase', 'getFileIcon', 'open', 'pause', 'removeFile', 'resume', 'search',
    'setUiOptions', 'show', 'showDefaultFolder'
  ])
  define('topSites', [], [], ['get'], [])

  crx.define('userScripts', (base) => ({
    ...base,
    register: async () => undefined,
    unregister: async () => undefined,
    update: async () => undefined,
    configureWorld: async () => undefined,
    getScripts: async () => []
  }))
}
