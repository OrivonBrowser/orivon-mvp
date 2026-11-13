// When the load-error sheet offers "Report this problem", and what it notes. An ordinary unreachable web site is the
// site's problem and gets no button; the failures that may be Orivon's own do.
import { originFromUrl } from '../../broker/policy/origin.js'
import { BUILTIN_ADDRESSES } from '../../protocols/builtin.js'
import { sheetWords } from '../diagnostics/problem-hook.js'
import type { NewProblem } from '../diagnostics/problem-notes.js'
import { INTERNAL_SCHEME } from '../pages/internal-pages.js'
import type { LoadRefusal } from '../route/load-refusals.js'
import { isTunnelRefusal, isWorded } from './load-error-text.js'
import type { LoadErrorText } from './load-error-text.js'

/** Whether Orivon itself, and not a web server, answers or resolves this address: a scheme it handles, or a host it routes to its verifier (a Web3 name such as `.eth`, an `ipfs.orivon` address). */
export function isOrivonAddress (url: string): boolean {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return false
  }
  if (parsed.protocol === 'http:' || parsed.protocol === 'https:') return BUILTIN_ADDRESSES.onIntegrationPath(parsed.hostname)
  const scheme = parsed.protocol.slice(0, -1)
  return scheme === INTERNAL_SCHEME || BUILTIN_ADDRESSES.servesScheme(scheme)
}

/** Whether a failed load may be Orivon's: a code the sheet has no words for, a tunnel that did not carry the page, or an address Orivon resolves itself. A load Orivon refused on purpose (an onion address outside the person's tunnel, a name the system's proxy would see) is a setting the sheet explains; one held for a namespace that opens after a restart is a wait the sheet explains, and a connection the name relay did not carry, or one the bridge noted a reason for, is a setting it explains. */
export function mayBeOrivonsFailure (failure: { readonly code: number, readonly url: string, readonly refusal?: LoadRefusal | undefined, readonly held?: string | undefined, readonly relay?: unknown, readonly bridge?: string | undefined }): boolean {
  if (failure.refusal !== undefined || failure.held !== undefined || failure.relay !== undefined) return false
  if (failure.bridge !== undefined && failure.bridge !== 'carry') return false
  return !isWorded(failure.code) || isTunnelRefusal(failure.code) || isOrivonAddress(failure.url)
}

/** The address without its path, query or fragment. */
function originOf (url: string): string {
  return originFromUrl(url) ?? url.split(/[/?#]/, 3).join('/')
}

/** The failure the sheet shows, as a note: its words without the address, and the origin and the error's name for the log. `name` is empty or one of Chromium's. */
export function loadErrorProblem (text: LoadErrorText, failure: { readonly code: number, readonly name: string, readonly url: string }): NewProblem {
  return {
    area: 'load',
    summary: sheetWords(text.title, text.body),
    code: failure.name === '' ? `net:${String(failure.code)}` : failure.name,
    detail: `${originOf(failure.url)} ${failure.name === '' ? 'error' : failure.name} (${String(failure.code)})`
  }
}
