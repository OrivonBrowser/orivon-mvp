// What main answers a page door's call with, and the events it pushes to a page. A failure is a reply and never an `OrivonError` of the control channel: its code and words are the
// door's own standard's.

/**
 * What a page door is answered: the value, or the code and words of the error the page is thrown. Never an `OrivonError` of the control
 * channel: a door's error codes are its own standard's (a number for EIP-1193, a word for NIP-07).
 */
export type CompatReply =
  | { readonly ok: true, readonly result: unknown }
  /** `data` is what a library decodes the failure from (an execution revert's return data); most errors carry none. */
  | { readonly ok: false, readonly code: number | string, readonly message: string, readonly data?: string }

/** One event of a page door, as the page's listeners hear it: the name they registered for, and what they are called with. */
export interface CompatEvent {
  readonly name: string
  readonly value: unknown
}
