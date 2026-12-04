/** What a strict parser answers: the value, or the reason it refused. A reason is for tests and logs, never for a person. */
export type ParseResult<T> = { readonly ok: true, readonly value: T } | { readonly ok: false, readonly reason: string }

export function refuse (reason: string): { readonly ok: false, readonly reason: string } {
  return { ok: false, reason }
}

export function accept<T> (value: T): { readonly ok: true, readonly value: T } {
  return { ok: true, value }
}

/** The longest link a reader of this folder reads: far past any real link a program or an app is handed. */
export const MAX_LINK_LENGTH = 4096
