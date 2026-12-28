// What crosses between the two halves of `LanguageModel` (the Prompt API over `LLM_0_1`): the page-facing object built in the main world
// (./language-model.ts) and the half that holds the sessions, in the isolated world (./language-model-core.ts). Plain data both ways, never a
// thrown error (a thrown error crosses `contextBridge` without its words): a refusal is a `Reply` with `ok: false`.

/** One part of a message: text, or an image as the bytes of a PNG, JPEG, WebP or GIF. */
export type WirePart =
  | { readonly type: 'text', readonly text: string }
  | { readonly type: 'image', readonly mediaType: string, readonly data: Uint8Array }

/** One message of a conversation, already read out of whatever the page passed. `system` appears only first in a session's initial prompts. */
export interface WireMessage {
  readonly role: 'system' | 'user' | 'assistant'
  readonly parts: readonly WirePart[]
}

/** What `create()` and `availability()` were asked for, reduced to what the browser can act on: the kinds of input and output the page expects, and how many tools it declared. */
export interface WireOptions {
  readonly inputs: readonly string[]
  readonly outputs: readonly string[]
  readonly tools: number
}

/** A failure as the page is told it: the name of the `DOMException` to raise, the words, and for a quota the numbers the specification exposes. */
export interface WireError {
  readonly name: string
  readonly message: string
  readonly requested?: number
  readonly quota?: number
}

export type Reply<T> = { readonly ok: true, readonly value: T } | { readonly ok: false, readonly error: WireError }

export type WireAvailability = 'available' | 'downloadable' | 'unavailable'

/** A session as its page-facing object reads it: the id the core knows it by, the tokens its conversation takes, and the tokens it may take. */
export interface SessionView {
  readonly id: number
  readonly usage: number
  readonly quota: number
}

/** One read of a prompt's answer: the next piece of text, or the end with the conversation's usage. `overflowed` is true when older turns were dropped to make room. */
export interface TurnStep {
  readonly done: boolean
  readonly text: string
  readonly usage: number
  readonly overflowed: boolean
}

/** A prompt in progress: reads are taken one at a time, and `cancel` ends it, a read still waiting included. */
export interface TurnHandle {
  readonly next: () => Promise<Reply<TurnStep>>
  readonly cancel: () => void
}

/** The sessions of one page. Every member answers and none throws. */
export interface LanguageModelCore {
  readonly availability: (options: WireOptions) => Promise<Reply<WireAvailability>>
  readonly create: (options: WireOptions, initial: readonly WireMessage[]) => Promise<Reply<SessionView>>
  readonly turn: (id: number, messages: readonly WireMessage[]) => TurnHandle
  readonly append: (id: number, messages: readonly WireMessage[]) => Promise<Reply<{ readonly usage: number, readonly overflowed: boolean }>>
  readonly measure: (id: number, messages: readonly WireMessage[]) => Reply<number>
  readonly clone: (id: number) => Reply<SessionView>
  readonly destroy: (id: number) => void
}
