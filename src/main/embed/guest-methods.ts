// What an app may ask of the page it shows through the `<webview>` element's own
// methods. Electron runs those by calling the guest's method of the same name in
// the main process, so replacing it on the guest is the one place every call
// passes through. Only types of `electron`: a guest is used structurally.

import type { KeyboardInputEvent, LoadURLOptions, MouseInputEvent, MouseWheelInputEvent, WebContentsPrintOptions } from 'electron'

/** A guest's methods that carry more than the app's own page may give. */
export interface ElementCalls {
  loadURL: (url: string, options?: LoadURLOptions) => Promise<void>
  print: (options?: WebContentsPrintOptions, callback?: (success: boolean, failureReason: string) => void) => void
  paste: () => void
  pasteAndMatchStyle: () => void
  sendInputEvent: (event: MouseInputEvent | MouseWheelInputEvent | KeyboardInputEvent) => Promise<void> | void
}

export interface ElementRules {
  /** Whether the grant lets a document be shown at the origin of `baseUrl`, the base a `data:` load takes. */
  readonly baseAllowed: (baseUrl: string) => Promise<boolean>
  /** Whether the person's own input just asked for a paste. A yes is spent: it answers one paste. */
  readonly mayPaste: () => boolean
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

const PASTE_MODIFIERS: ReadonlySet<string> = new Set(['control', 'ctrl', 'meta', 'command', 'cmd'])

/** Whether input sent to the page would paste into it: a paste key, or the middle button, which pastes a selection on Linux. */
function pastes (event: unknown): boolean {
  if (typeof event !== 'object' || event === null) return false
  const { type, keyCode, modifiers, button } = event as { type?: unknown, keyCode?: unknown, modifiers?: unknown, button?: unknown }
  if (type === 'mouseDown' || type === 'mouseUp') return button === 'middle'
  if (type !== 'keyDown' && type !== 'rawKeyDown' && type !== 'char') return false
  const key = String(keyCode).toLowerCase()
  const held = Array.isArray(modifiers) ? modifiers.map((name) => String(name).toLowerCase()) : []
  return key === 'paste' || (key === 'v' && held.some((name) => PASTE_MODIFIERS.has(name))) || (key === 'insert' && held.includes('shift'))
}

/** Puts the rules on `guest`'s own methods, before the app can call one. */
export function restrictGuest (guest: ElementCalls, rules: ElementRules): void {
  const loadURL = guest.loadURL.bind(guest)
  // The element sends whatever the app wrote: the options are read as unknown.
  guest.loadURL = (url, options) => {
    const loaded = keptLoadOptions(options, rules.baseAllowed).then(async (kept) => await (kept === undefined ? loadURL(url) : loadURL(url, kept as LoadURLOptions)))
    // As Electron's own loadURL does: a caller that does not wait, its own loading of `src` among them, leaves no unhandled rejection.
    loaded.catch(() => {})
    return loaded
  }
  // `silent` would send the page to a printer with nothing on screen. Electron refuses an `undefined` callback, so none is passed.
  const print = guest.print.bind(guest)
  guest.print = (options, ...callback) => { print({ ...options, silent: false }, ...callback) }
  // Electron runs these as browser commands, which no clipboard permission is asked about.
  for (const name of ['paste', 'pasteAndMatchStyle'] as const) {
    const paste = guest[name].bind(guest)
    guest[name] = () => { if (rules.mayPaste()) paste() }
  }
  const send = guest.sendInputEvent.bind(guest)
  guest.sendInputEvent = (event) => pastes(event) && !rules.mayPaste() ? undefined : send(event)
}
