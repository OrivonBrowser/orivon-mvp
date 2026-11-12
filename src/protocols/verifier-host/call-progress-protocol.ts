// What main tells the verifier host about a call it made to an installed integration: the line the integration says of what it is doing.
// `protocol.ts` re-exports it, so the host's whole vocabulary stays one import.

/**
 * A line the integration answering call `id` says of what it is doing now: plain text of at most 100 characters and, when it knows, how far along
 * it is (0 to 1). `kind` names the host's asker the id belongs to: `code` for a `code-call` (an installed name resolver), `gather` for a `gather-call`
 * (a source that runs as a page), `protocol` for a `protocol-call` (the row of an address scheme); each asker counts its own ids. Sent only for a call whose message said `progress: true`, and never after the
 * reply to that call. The host shows it on the step it opened for that call, under the integration's own name.
 */
export interface CallProgressMessage {
  readonly type: 'call-progress'
  readonly kind: 'code' | 'gather' | 'protocol'
  readonly id: number
  readonly detail: string
  readonly fraction?: number
}
