// The lines main's log gets when a tab's page fails to load or stops answering. An address in them is reduced to its
// scheme and host: a path, a query or a fragment can carry what the person browses, or a token. Pure.
import { isErrorName } from '../sad-tab/load-error-text.js'

/** `scheme://host[:port]` of an address; `scheme:` alone for one with no host (a file, a data page). Never a path, query, fragment or user name. */
export function originOnly (url: string): string {
  if (url === '') return '(no address)'
  try {
    const parsed = new URL(url)
    if (parsed.origin !== 'null') return parsed.origin
    return parsed.host === '' ? parsed.protocol : `${parsed.protocol}//${parsed.host}`
  } catch {
    return '(unreadable address)'
  }
}

/** A tab's main frame failed to load: Chromium's error name and number, and where. */
export function loadFailureLine (code: number, description: string, url: string): string {
  return `[orivon][load] ${isErrorName(description) ? description : 'load error'} (${String(code)}) for ${originOnly(url)}`
}

/** A tab's page has stopped answering. */
export function unresponsiveLine (url: string): string {
  return `[orivon][tab] the page on ${originOnly(url)} stopped responding`
}

/** The page answers again; `hungMs` is how long it did not, when known. */
export function responsiveLine (url: string, hungMs: number | undefined): string {
  const after = hungMs === undefined ? '' : ` after ${(hungMs / 1000).toFixed(1)} s`
  return `[orivon][tab] the page on ${originOnly(url)} responded again${after}`
}
