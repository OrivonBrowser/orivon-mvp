// What crosses from the isolated world to a door's installer (./page-doors.ts), which is serialised, so these are types only.

/** What the isolated world answers to one call: the value, the error main worded, or how the control channel itself refused it. */
export type DoorReply =
  | { readonly ok: true, readonly result: unknown }
  | { readonly ok: false, readonly code: number | string, readonly message: string, readonly data?: string }
  | { readonly ok: false, readonly transport: 'denied' | 'limit' | 'invalid' | 'internal' }

/** What one wait for events came to: events to deliver, a wait that ended with none, a wait to repeat after a pause, or an answer that means no more waiting. */
export type DoorPollReply =
  | { readonly kind: 'events', readonly events: ReadonlyArray<{ readonly name: string, readonly value: unknown }> }
  | { readonly kind: 'idle' }
  | { readonly kind: 'wait' }
  | { readonly kind: 'stop' }

/** The closures the isolated world hands over. Neither rejects: an error crosses `contextBridge` as data, because a thrown object arrives with its `code` dropped. */
export interface DoorBridge {
  readonly request: (door: string, method: string, args: readonly unknown[]) => Promise<DoorReply>
  readonly wait: (door: string) => Promise<DoorPollReply>
}
