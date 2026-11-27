// The messages between a component's Worker (integration-component.ts) and the host document that owns it
// (integration-component-host.ts). Values cross as tables of nodes (integration-value.ts), never as JavaScript values.

import type { WitValue } from './integration-value.js'

/** The failures a call can end in: `resources/wit/orivon-integration.wit`'s `failure`, spelt as OrivonErrorCode spells them. */
export const COMPONENT_FAILURES = ['invalid', 'denied', 'unavailable', 'timeout', 'limit'] as const
export type ComponentFailure = typeof COMPONENT_FAILURES[number]

export const isComponentFailure = (value: unknown): value is ComponentFailure => (COMPONENT_FAILURES as readonly unknown[]).includes(value)

export type ComponentOutcome =
  | { readonly ok: true, readonly value: WitValue }
  | { readonly ok: false, readonly failure: ComponentFailure }

/** All a component is told of the call it serves. */
export interface ComponentCallContext {
  /** Names the call, so a call the component makes through `uses` can say whom it serves. */
  readonly id: number
  readonly depth: number
  /** What is left of the call's time; a call that has no deadline is told the largest whole number a table of this language holds exactly. */
  readonly remainingMs: number
}

/** Where the files of one library a component links are: the same two addresses a component's own output has. */
export interface ComponentLibrary {
  readonly glue: string
  readonly base: string
}

/** `role`: `provider` serves calls; `background` runs the component's `background.run`, sharing nothing with it but the files. */
export interface ComponentStart {
  readonly type: 'integration-component'
  readonly role: 'provider' | 'background'
  /** The jco glue of the component, an address on the Worker's own origin. */
  readonly glue: string
  /** The folder of the glue's core modules. */
  readonly base: string
  /** Whether the component's type holds its egress grant now, which is the only thing that lets its glue name sockets and gives it any. */
  readonly egress: boolean
  /** The libraries the site declares, by the id it declares them under (`lib.<name>@<semver>`); the component links those its glue imports. */
  readonly libraries?: Readonly<Record<string, ComponentLibrary>>
  /**
   * Set for a Worker that serves a run before any grant exists: its glue may name sockets and each one it opens is refused, so the
   * component can be started and tested without reaching anything. A Worker with `egress` has the browser's sockets instead.
   */
  readonly offline?: boolean
}

export interface ComponentCall {
  readonly type: 'component-call'
  readonly id: number
  readonly code: string
  readonly function: string
  readonly args: readonly WitValue[]
  readonly context: ComponentCallContext
}

/** The answer to a `component-uses`. */
export interface ComponentUsesReply {
  readonly type: 'component-uses-reply'
  readonly id: number
  readonly outcome: ComponentOutcome
}

/** The most UTF-16 units (a string's length) of a line the Worker sends the host document; the document cleans it and cuts it to what the screen keeps. */
export const PROGRESS_TEXT_LENGTH = 1024

/** The most a read asks for, and a write sends, in one round trip. */
export const READ_BYTES = 64 * 1024
export const WRITE_BYTES = 64 * 1024

/**
 * What a component's sockets ask of the host document, which holds the browser's sockets for it. A socket is named by a number the
 * document chose for this Worker alone, never by the broker's id.
 */
export type NetRequest =
  | { readonly op: 'connect', readonly host: string, readonly port: number }
  | { readonly op: 'lookup', readonly hostname: string }
  | { readonly op: 'read', readonly socket: number, readonly max: number }
  | { readonly op: 'write', readonly socket: number, readonly data: Uint8Array }
  | { readonly op: 'end' | 'abort' | 'close', readonly socket: number }
  | { readonly op: 'no-delay', readonly socket: number, readonly on: boolean }
  | { readonly op: 'keep-alive', readonly socket: number, readonly on: boolean, readonly delayMs?: number }

export interface NetSocketFacts {
  readonly socket: number
  readonly remoteAddress: string
  readonly remotePort: number
  readonly localAddress: string
  readonly localPort: number
}

export type NetValue =
  | { readonly kind: 'socket', readonly facts: NetSocketFacts }
  | { readonly kind: 'addresses', readonly addresses: ReadonlyArray<{ readonly address: string, readonly family: 'IPv4' | 'IPv6' }> }
  /** A read's answer; no bytes means the peer ended its side. */
  | { readonly kind: 'data', readonly data: Uint8Array }
  | { readonly kind: 'done' }

/** The answer to a request: its value, or the code of the OrivonError it ended in (`platformCode` as the broker reported it). */
export type NetOutcome =
  | { readonly ok: true, readonly value: NetValue }
  | { readonly ok: false, readonly code: string, readonly platformCode?: string }

/** The answer to a `component-net`. */
export interface ComponentNetReply {
  readonly type: 'component-net-reply'
  readonly id: number
  readonly outcome: NetOutcome
}

export type ToComponent = ComponentStart | ComponentCall | ComponentUsesReply | ComponentNetReply

export type FromComponent =
  | { readonly type: 'component-ready', readonly background: boolean }
  | { readonly type: 'component-failed', readonly reason: string }
  | { readonly type: 'component-result', readonly id: number, readonly outcome: ComponentOutcome }
  /** The component asks the browser for a code (`orivon:integration/uses`'s `call`). `serving` is the `context.id` it was given, or undefined for its own behalf. */
  | { readonly type: 'component-uses', readonly id: number, readonly code: string, readonly function: string, readonly args: readonly WitValue[], readonly serving: number | undefined }
  | { readonly type: 'component-background-ended', readonly failure: ComponentFailure | undefined }
  /** The component says what the call `serving` (the `context.id` it was given) is doing (`orivon:integration/progress`'s `report`). The text is at most `PROGRESS_TEXT_LENGTH` UTF-16 units long; the host document cleans and paces it. */
  | { readonly type: 'component-progress', readonly serving: number, readonly detail: string, readonly fraction?: number }
  /** The component's sockets ask the host document for one of the browser's. Sent only by a Worker started with `egress`. */
  | { readonly type: 'component-net', readonly id: number, readonly request: NetRequest }
