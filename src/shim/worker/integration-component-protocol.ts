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
  readonly remainingMs: number
}

/** `role`: `provider` serves calls; `background` runs the component's `background.run`, sharing nothing with it but the files. */
export interface ComponentStart {
  readonly type: 'integration-component'
  readonly role: 'provider' | 'background'
  /** The jco glue of the component, an address on the Worker's own origin. */
  readonly glue: string
  /** The folder of the glue's core modules. */
  readonly base: string
  /** Whether the component's type holds its egress grant, which is the only thing that lets its glue name sockets. */
  readonly egress: boolean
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

export type ToComponent = ComponentStart | ComponentCall | ComponentUsesReply

export type FromComponent =
  | { readonly type: 'component-ready', readonly background: boolean }
  | { readonly type: 'component-failed', readonly reason: string }
  | { readonly type: 'component-result', readonly id: number, readonly outcome: ComponentOutcome }
  /** The component asks the browser for a code (`orivon:integration/uses`'s `call`). `serving` is the `context.id` it was given, or undefined for its own behalf. */
  | { readonly type: 'component-uses', readonly id: number, readonly code: string, readonly function: string, readonly args: readonly WitValue[], readonly serving: number | undefined }
  | { readonly type: 'component-background-ended', readonly failure: ComponentFailure | undefined }
