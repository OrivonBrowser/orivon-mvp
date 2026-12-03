// Lets an end-to-end spec add and remove a model connection and read the connections, their call record and their state back, from Node code
// already in the process (Playwright's `evaluate()`): until the browser has a place where the person connects one, a spec has no other way to make one. Never wired to a page,
// an IPC channel or a preload, and compiled out of an ordinary build: the same flag and reasoning as ./dev-grant.ts.
// scripts/guards/dev-grant-absent.mjs looks for `__orivonDevModels`.
import type { LedgerEntry } from '../standards/model-providers/call-ledger.js'
import type { AddResult, ConnectResult, ConnectionRequest, ConnectionView, ModelService, ModelStatus } from '../standards/model-providers/model-service.js'

declare const __ORIVON_DEV_GRANT_ENABLED__: boolean | undefined
const SEAM_ENABLED = typeof __ORIVON_DEV_GRANT_ENABLED__ !== 'undefined' && __ORIVON_DEV_GRANT_ENABLED__ === true

export interface DevModelsHook {
  add: (input: ConnectionRequest, key: string | undefined) => Promise<AddResult>
  refresh: (id: string) => Promise<boolean>
  remove: (id: string) => Promise<boolean>
  /** Signs in with ChatGPT in a tab and keeps the plan as a connection. */
  connectChatGpt: () => Promise<ConnectResult>
  signInAgain: (id: string) => Promise<ConnectResult>
  resume: (id: string) => void
  connections: () => readonly ConnectionView[]
  statuses: () => readonly ModelStatus[]
  /** The call record as kept now, oldest first. */
  calls: () => readonly LedgerEntry[]
}

declare global {
  var __orivonDevModels: DevModelsHook | undefined
}

/** Puts the hook on `globalThis` in a build that carries the seam. */
export function exposeModelsForTests (service: ModelService, calls: () => readonly LedgerEntry[]): void {
  if (!SEAM_ENABLED) return
  globalThis.__orivonDevModels = {
    add: async (input, key) => await service.add(input, key),
    refresh: async (id) => await service.refresh(id),
    remove: async (id) => await service.remove(id),
    connectChatGpt: async () => await service.connectChatGpt(),
    signInAgain: async (id) => await service.signInAgain(id),
    resume: (id) => { service.resume(id) },
    connections: () => service.connections(),
    statuses: () => service.statuses(),
    calls
  }
}
