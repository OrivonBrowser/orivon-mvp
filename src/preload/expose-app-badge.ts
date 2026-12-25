// Gives a registered app's own top page working `navigator.setAppBadge` and `clearAppBadge`: the engine's own count
// the dock for any page and draw nothing on a tab. Any other website keeps the engine's.
import { contextBridge } from 'electron'
import { appSetBadge } from './surface/tab-marks.js'

/** Spelled out here for expose-shim-globals.ts's reason: a preload may not import main's copy. */
const APP_TAB_FLAG = '--orivon-app-tab'

/** Runs in the page's world, so it closes over nothing outside its argument. */
export function installAppBadge (send: (value: number | 'dot' | null) => Promise<void>): void {
  'strict in the page'
  const set = async (value: number | 'dot' | null): Promise<void> => { await send(value) }
  const badge = {
    // The standard's `[EnforceRange] unsigned long long`: unary plus refuses a BigInt and a Symbol, as WebIDL does.
    async setAppBadge (contents?: unknown): Promise<void> {
      if (contents === undefined) return await set('dot')
      const count = Math.trunc(+(contents as number))
      if (!Number.isFinite(count) || count < 0 || count > Number.MAX_SAFE_INTEGER) throw new TypeError('setAppBadge takes a whole number that is not negative')
      return await set(count === 0 ? null : count)
    },
    async clearAppBadge (): Promise<void> {
      return await set(null)
    }
  }
  const proto = Navigator.prototype
  Object.defineProperty(proto, 'setAppBadge', { value: badge.setAppBadge, writable: true, enumerable: true, configurable: true })
  Object.defineProperty(proto, 'clearAppBadge', { value: badge.clearAppBadge, writable: true, enumerable: true, configurable: true })
}

export function exposeAppBadge (): void {
  if (!process.argv.includes(APP_TAB_FLAG)) return
  try {
    contextBridge.executeInMainWorld({ func: installAppBadge, args: [appSetBadge] })
  } catch (error) {
    console.error('[orivon] the app badge is not installed', error)
  }
}
