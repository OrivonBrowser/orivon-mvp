// What the arguments of a `chrome.windows` call may hold. They come from a page: a field of the wrong type is dropped,
// and the refusals of `windows.update` are checked before anything changes.
import type { CreateWindowDetails, UpdateWindowDetails } from '../types.js'

export type Fields = Readonly<Record<string, unknown>>

export function fields (value: unknown): Fields {
  return typeof value === 'object' && value !== null ? value as Fields : {}
}

const BOUNDS = ['left', 'top', 'width', 'height'] as const

function shared (request: Fields): UpdateWindowDetails {
  const details: UpdateWindowDetails = {}
  for (const side of BOUNDS) {
    const value = request[side]
    if (typeof value === 'number' && Number.isFinite(value)) details[side] = value
  }
  if (typeof request.focused === 'boolean') details.focused = request.focused
  return details
}

export function updateDetails (request: Fields): UpdateWindowDetails {
  const details = shared(request)
  if (typeof request.drawAttention === 'boolean') details.drawAttention = request.drawAttention
  return details
}

export function createDetails (request: Fields, url: string | string[] | undefined): CreateWindowDetails {
  const details: CreateWindowDetails = shared(request)
  if (typeof request.type === 'string') details.type = request.type
  if (typeof request.incognito === 'boolean') details.incognito = request.incognito
  if (url !== undefined) details.url = url
  return details
}

/** Throws, in Chrome's words, for a state that cannot be combined with the rest of the request. */
export function refuseStateMix (request: Fields): void {
  const { state, focused } = request
  if (state !== 'minimized' && state !== 'maximized' && state !== 'fullscreen') return
  if (BOUNDS.some((side) => request[side] !== undefined && request[side] !== null)) {
    throw new Error("Invalid value for state. 'minimized', 'maximized' and 'fullscreen' states cannot be combined with 'left', 'top', 'width' or 'height'.")
  }
  if (state === 'minimized' && focused === true) throw new Error("Invalid value for state. A 'minimized' window cannot be focused.")
  if (state !== 'minimized' && focused === false) throw new Error("Invalid value for state. A 'maximized' or 'fullscreen' window cannot be unfocused.")
}
