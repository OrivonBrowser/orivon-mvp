// Installs the page doors into an ordinary tab's main world (./surface/page-doors.ts), from the list main answers as the document starts (`main/shell/page-doors-list.ts`), with the
// two closures they reach the main process through. Called from ./ordinary-tab.ts, after core's own names, so a door never takes one of them.
import { contextBridge, ipcRenderer } from 'electron'
import { PAGE_DOORS_CHANNEL } from '../main/channels.js'
import { call, TIMEOUT_MS } from './surface/control-call.js'
import { installPageDoors } from './surface/page-doors.js'
import type { DoorBridge, DoorPollReply, DoorReply, DrawnDoor } from './surface/page-doors.js'

/** The doors in force. Asked synchronously: the page's first script must find them, so an answer that came later would be too late. The list is main's, checked there. */
export function askDoors (): readonly DrawnDoor[] {
  const doors: unknown = ipcRenderer.sendSync(PAGE_DOORS_CHANNEL)
  return Array.isArray(doors) ? doors as DrawnDoor[] : []
}

function transportFailure (error: unknown): DoorReply {
  const code = (error as { code?: unknown } | null)?.code
  return { ok: false, transport: code === 'denied' || code === 'limit' || code === 'invalid' ? code : 'internal' }
}

/** One call of a door: resolves main's reply, and never rejects, because an error thrown over the bridge loses its code. */
export async function doorRequestBridge (door: string, method: string, args: readonly unknown[]): Promise<DoorReply> {
  try {
    return await call<DoorReply>('door.request', { door, method, args }, TIMEOUT_MS.compat)
  } catch (error) {
    return transportFailure(error)
  }
}

/** One wait for a door's events. It sends no abandon message: main ends the wait itself, on a navigation, or when the same frame asks again. */
export async function doorWaitBridge (door: string): Promise<DoorPollReply> {
  try {
    const events = await call<ReadonlyArray<{ readonly name: string, readonly value: unknown }> | null>('door.wait', { door }, TIMEOUT_MS.compatEvents)
    return events === null || events.length === 0 ? { kind: 'idle' } : { kind: 'events', events }
  } catch (error) {
    const code = (error as { code?: unknown } | null)?.code
    if (code === 'timeout') return { kind: 'idle' }
    if (code === 'limit') return { kind: 'wait' }
    return { kind: 'stop' }
  }
}

export const doorBridge: DoorBridge = { request: doorRequestBridge, wait: doorWaitBridge }

/** Fail-open like `exposeFetchRoute()`: a page without a door is degraded, not broken, so a failure is logged and the rest of the preload goes on. */
export function exposePageDoors (): void {
  if (typeof contextBridge.executeInMainWorld !== 'function') return
  try {
    const doors = askDoors()
    if (doors.length > 0) contextBridge.executeInMainWorld({ func: installPageDoors, args: [doorBridge, doors] })
  } catch (error) {
    console.error('[orivon] the page doors were not installed', error)
  }
}
