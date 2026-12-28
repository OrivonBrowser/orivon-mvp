// The notices of the tab record. A listener that throws is logged and does not keep the others from the notice: a
// throw out of one of Electron's event listeners would end the browser.
import type { RecordNotices } from './types.js'

type Listener = (...args: any[]) => void

export interface Notices {
  readonly on: <K extends keyof RecordNotices>(notice: K, listener: (...args: RecordNotices[K]) => void) => void
  readonly tell: <K extends keyof RecordNotices>(notice: K, ...args: RecordNotices[K]) => void
}

export function createNotices (): Notices {
  const listeners = new Map<keyof RecordNotices, Listener[]>()
  return {
    on: (notice, listener) => { listeners.set(notice, [...(listeners.get(notice) ?? []), listener as Listener]) },
    tell: (notice, ...args) => {
      for (const listener of listeners.get(notice) ?? []) {
        try {
          listener(...args)
        } catch (error) {
          console.error(`[extensions] a listener of ${notice} failed:`, error)
        }
      }
    }
  }
}
