// What the Integrations page may ask about the computer's app for the links of a scheme a protocol row serves, and to make Orivon that app. The
// scheme is read from the row a request names, never taken from the request: only an active protocol row's declared scheme, and only one an
// integration serves now, is ever handed to the system. A private session changes nothing outside its own directory, so it answers "unavailable".
import { activeFor, findEntry } from '../../integrations/registry-model.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import type { InternalDomain } from '../pages/internal-ipc.js'
import { makeSchemeApp, readSchemeApp } from './scheme-app.js'
import type { SchemeAppAnswer, ServedScheme } from './scheme-app.js'
import type { DefaultBrowserHost } from './default-browser.js'

/** The longest a name of the program that holds a scheme is kept for the page. */
const MAX_HOLDER = 100
const MAX_ID = 1024
const MAX_KEY = 128

export interface SchemeAppDeps {
  readonly host: DefaultBrowserHost
  readonly isPrivate: boolean
  readonly entries: () => readonly IntegrationEntry[]
  /** Whether an integration serves the scheme now, to links another program hands over. */
  readonly served: ServedScheme
  /** The words for the program the system hands the scheme's links to now, or undefined when none or the browser itself does. */
  readonly holder: (scheme: string) => Promise<string | undefined>
  readonly wait: (ms: number) => Promise<void>
}

export interface SchemeAppReply extends SchemeAppAnswer {
  /** Present with `make`: whether Orivon is the computer's app for the scheme afterwards. */
  readonly ok?: boolean
  /** Who opens the scheme's links now, when Orivon does not. */
  readonly holder?: string
}

const text = (value: unknown, max: number): value is string => typeof value === 'string' && value.length > 0 && value.length <= max

/** The scheme an active protocol row serves, by that row's own declaration; undefined for any other row, or a row that is not the one that answers the scheme (two rows that are on for one scheme are answered by the first). */
export function schemeOfRow (entries: readonly IntegrationEntry[], id: unknown, key: unknown): string | undefined {
  if (!text(id, MAX_ID) || !text(key, MAX_KEY)) return undefined
  const row = findEntry(entries, { id, key })
  if (row === undefined || row.type !== 'protocol' || row.state !== 'on') return undefined
  if (row.declaration?.type !== 'protocol' || !row.declaration.schemes.includes(row.key)) return undefined
  return activeFor(entries, 'protocol', row.key)?.id === row.id ? row.key : undefined
}

const clipped = (words: string): string => words.length > MAX_HOLDER ? `${words.slice(0, MAX_HOLDER - 1)}…` : words

export function schemeAppDomain (deps: SchemeAppDeps): InternalDomain {
  async function holderOf (scheme: string): Promise<{ readonly holder?: string }> {
    try {
      const words = await deps.holder(scheme)
      return words === undefined ? {} : { holder: clipped(words) }
    } catch {
      return {}
    }
  }

  return {
    pages: ['settings'],
    handle: async (command): Promise<SchemeAppReply | undefined> => {
      const request = typeof command === 'object' && command !== null ? command as { readonly type?: unknown, readonly id?: unknown, readonly key?: unknown } : undefined
      if (request?.type !== 'read' && request?.type !== 'make') return undefined
      if (deps.isPrivate) return { state: 'unavailable', reason: 'private', ...(request.type === 'make' ? { ok: false } : {}) }
      const scheme = schemeOfRow(deps.entries(), request.id, request.key)
      if (scheme === undefined) return { state: 'unavailable', reason: 'not-served', ...(request.type === 'make' ? { ok: false } : {}) }
      if (request.type === 'read') {
        const answer = await readSchemeApp(deps.host, scheme, deps.served)
        return answer.state === 'can-set' ? { ...answer, ...await holderOf(scheme) } : answer
      }
      const result = await makeSchemeApp(deps.host, scheme, deps.served, deps.wait)
      console.log(`[os] a press to make Orivon the computer's app for a link scheme: ${result.ok ? 'taken' : `not taken (${result.reason ?? result.state})`}`)
      return result.state === 'can-set' ? { ...result, ...await holderOf(scheme) } : result
    }
  }
}
