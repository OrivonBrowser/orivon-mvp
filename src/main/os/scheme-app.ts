// Whether Orivon is the computer's app for the links of a scheme an integration serves, and the one call that makes it so. The call is made
// only when the person presses the control of that scheme's row: nothing registers at start, on an install or on an update. The host is the
// default-browser one (`default-browser.ts`), so a run that may not register there may not here either, and a test run never changes the machine.

import { SETTLE_MS, unavailableReason } from './default-browser.js'
import type { DefaultBrowserHost } from './default-browser.js'
import { namesFileClass } from './windows-scheme-class.js'

export type SchemeAppState = 'default' | 'can-set' | 'unavailable'

/** Why nothing can be done for a scheme: the places a registration is never made from (`source`, `appimage`, `platform`), `private`, a scheme no active row serves or one the browser keeps, a name the system keeps for its own classes (`kept`), or a system that could not be read. */
export type SchemeAppWhy = 'source' | 'appimage' | 'platform' | 'private' | 'not-served' | 'not-offered' | 'kept' | 'unread'

export interface SchemeAppAnswer {
  readonly state: SchemeAppState
  /** Present when `state` is `unavailable`. */
  readonly reason?: SchemeAppWhy
}

export interface MakeSchemeAppResult extends SchemeAppAnswer {
  /** True when Orivon is the computer's app for the scheme afterwards. */
  readonly ok: boolean
}

/** Whether `scheme` is one an active row serves now. */
export type ServedScheme = (scheme: string) => boolean

/** The shape of a scheme (RFC 3986, lower case); the one grammar a name handed to the system's tools may have. */
const SCHEME_SHAPE = /^[a-z][a-z0-9+.-]{0,30}$/
/** The schemes the browser keeps for itself: the default-browser flow owns the first two, and the third is the browser's own. */
const BROWSER_SCHEMES: ReadonlySet<string> = new Set(['http', 'https', 'orivon'])

/** The most schemes read from the system at once when they are counted. */
const COUNT_BATCH = 8

/** Whether the control may be offered for `scheme`: a scheme, and none the browser keeps. */
export const isOfferableScheme = (scheme: unknown): scheme is string => typeof scheme === 'string' && SCHEME_SHAPE.test(scheme) && !BROWSER_SCHEMES.has(scheme)

/** What the system says of `scheme`; the system is asked only where an answer could be acted on. */
export async function readSchemeApp (host: DefaultBrowserHost, scheme: string, served: ServedScheme): Promise<SchemeAppAnswer> {
  if (!isOfferableScheme(scheme)) return { state: 'unavailable', reason: 'not-offered' }
  if (!served(scheme)) return { state: 'unavailable', reason: 'not-served' }
  if (namesFileClass(scheme)) return { state: 'unavailable', reason: 'kept' }
  const reason = unavailableReason(host)
  if (reason !== undefined) return { state: 'unavailable', reason }
  try {
    if (await host.isDefault(scheme)) return { state: 'default' }
    // Where the system keeps one table for schemes and for file types, a registration that would write over a file type's entry is never offered.
    if (host.mayRegister !== undefined && !await host.mayRegister(scheme)) return { state: 'unavailable', reason: 'kept' }
    return { state: 'can-set' }
  } catch (error) {
    console.error('[os] could not read the computer\'s app for a scheme', error)
    return { state: 'unavailable', reason: 'unread' }
  }
}

/** Registers Orivon for `scheme`, waits, and reports what the system now says: it may decline without an error. A scheme already Orivon's is not registered again. */
export async function makeSchemeApp (host: DefaultBrowserHost, scheme: string, served: ServedScheme, wait: (ms: number) => Promise<void>): Promise<MakeSchemeAppResult> {
  const before = await readSchemeApp(host, scheme, served)
  if (before.state !== 'can-set') return { ...before, ok: before.state === 'default' }
  try {
    await host.setDefault(scheme)
  } catch (error) {
    console.error('[os] could not register for a scheme', error)
  }
  await wait(SETTLE_MS)
  const after = await readSchemeApp(host, scheme, served)
  return { ...after, ok: after.state === 'default' }
}

/** How many of `schemes` Orivon is the computer's app for, for the report: a count, never which. A system that cannot say counts none. */
export async function countSchemeApps (host: DefaultBrowserHost, schemes: readonly string[]): Promise<number> {
  if (unavailableReason(host) !== undefined) return 0
  const asked = [...new Set(schemes)].filter((scheme) => isOfferableScheme(scheme) && !namesFileClass(scheme))
  let count = 0
  for (let from = 0; from < asked.length; from += COUNT_BATCH) {
    const answers = await Promise.all(asked.slice(from, from + COUNT_BATCH).map(async (scheme) => await host.isDefault(scheme).catch(() => false)))
    count += answers.filter(Boolean).length
  }
  return count
}
