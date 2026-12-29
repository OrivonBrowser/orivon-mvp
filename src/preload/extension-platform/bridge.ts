// What the page-side scripts reach the browser through: one call, and listening to events. A script of the page may still
// hold it after setup, so it takes no extension id from the page and names no channel but the platform's own. The main
// process checks every message's sender and permission: nothing here is a security boundary.
import { ipcRenderer } from 'electron'
import {
  EXTENSION_CALL_CHANNEL, EXTENSION_LISTEN_CHANNEL, EXTENSION_UNLISTEN_CHANNEL, eventChannel
} from '../../main/extension-platform/messages.js'

export interface PageBridge {
  call: (name: string, args: unknown[]) => Promise<unknown>
  /** Returns the number that removes this listener; 0 when nothing was added. */
  on: (event: string, callback: (...args: unknown[]) => void) => number
  off: (id: number) => void
}

interface Subscription {
  readonly callbacks: Map<number, (...args: unknown[]) => void>
  readonly listener: (event: unknown, ...args: unknown[]) => void
}

export function createBridge (extensionId: string): PageBridge {
  const subscriptions = new Map<string, Subscription>()
  // A callback arrives over the context bridge as a new function each time, so the page removes it by number.
  const events = new Map<number, string>()
  let lastId = 0

  const subscribe = (event: string): Subscription => {
    const callbacks: Subscription['callbacks'] = new Map()
    const listener = (_event: unknown, ...args: unknown[]): void => {
      for (const callback of [...callbacks.values()]) {
        try {
          callback(...args)
        } catch (error) {
          console.error(error)
        }
      }
    }
    const subscription = { callbacks, listener }
    ipcRenderer.on(eventChannel(event), listener)
    ipcRenderer.send(EXTENSION_LISTEN_CHANNEL, extensionId, event)
    subscriptions.set(event, subscription)
    return subscription
  }

  return {
    call: async (name, args) => {
      if (typeof name !== 'string' || !Array.isArray(args)) throw new TypeError('A call takes a name and its arguments.')
      return await ipcRenderer.invoke(EXTENSION_CALL_CHANNEL, extensionId, name, ...args)
    },
    on: (event, callback) => {
      if (typeof event !== 'string' || typeof callback !== 'function') return 0
      const id = ++lastId
      const subscription = subscriptions.get(event) ?? subscribe(event)
      subscription.callbacks.set(id, callback)
      events.set(id, event)
      return id
    },
    off: (id) => {
      const event = events.get(id)
      if (event === undefined) return
      events.delete(id)
      const subscription = subscriptions.get(event)
      if (subscription === undefined) return
      subscription.callbacks.delete(id)
      if (subscription.callbacks.size > 0) return
      subscriptions.delete(event)
      ipcRenderer.removeListener(eventChannel(event), subscription.listener)
      ipcRenderer.send(EXTENSION_UNLISTEN_CHANNEL, extensionId, event)
    }
  }
}
