// What an app may ask of the page it shows through the `<webview>` element's own
// methods. Electron runs those by calling the guest's method of the same name in
// the main process, so replacing it on the guest is the one place every call
// passes through. Only types of `electron`: a guest is used structurally.

import type { LoadURLOptions } from 'electron'

/** A guest's methods that carry more than the app's own page may give. */
export interface ElementCalls {
  loadURL: (url: string, options?: LoadURLOptions) => Promise<void>
}

export interface ElementRules {
  /** Whether the grant lets a document be shown at the origin of `baseUrl`, the base a `data:` load takes. */
  readonly baseAllowed: (baseUrl: string) => Promise<boolean>
}

/** `loadURL` options that only shape the request, or carry bytes the app already holds. */
const PLAIN_OPTIONS = ['httpReferrer', 'userAgent', 'extraHeaders'] as const

/** Bytes are the app's own; any other body entry names something on this computer. */
function isOwnBytes (body: unknown): boolean {
  return Array.isArray(body) && body.every((entry) => typeof entry === 'object' && entry !== null && (entry as { type?: unknown }).type === 'rawData')
}

/**
 * The options an app's `loadURL` keeps: the request's own shape, a body made
 * only of bytes, and a base URL the grant would show a document at. A body
 * that names a file, or a base outside the grant, rejects the call.
 */
export async function keptLoadOptions (options: unknown, baseAllowed: ElementRules['baseAllowed']): Promise<Record<string, unknown> | undefined> {
  if (typeof options !== 'object' || options === null) return undefined
  const asked = options as Record<string, unknown>
  const kept: Record<string, unknown> = {}
  for (const name of PLAIN_OPTIONS) if (asked[name] !== undefined) kept[name] = asked[name]
  if (asked.postData !== undefined) {
    if (!isOwnBytes(asked.postData)) throw new Error('loadURL: a shown page is sent only bytes, never a file of this computer')
    kept.postData = asked.postData
  }
  const base = asked.baseURLForDataURL
  if (base !== undefined && base !== '') {
    if (typeof base !== 'string' || !(await baseAllowed(base))) throw new Error('loadURL: the grant does not show a page at this baseURLForDataURL')
    kept.baseURLForDataURL = base
  }
  return kept
}

/** Puts the rules on `guest`'s own methods, before the app can call one. */
export function restrictGuest (guest: ElementCalls, rules: ElementRules): void {
  const loadURL = guest.loadURL.bind(guest)
  // The element sends whatever the app wrote: the options are read as unknown.
  guest.loadURL = async (url, options) => {
    const kept = await keptLoadOptions(options, rules.baseAllowed)
    await (kept === undefined ? loadURL(url) : loadURL(url, kept as LoadURLOptions))
  }
}
