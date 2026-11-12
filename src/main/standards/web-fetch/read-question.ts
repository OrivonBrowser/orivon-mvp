// The question the person is asked before a site or an integration reads a website for the first time: who asks, and the address in full. The address is
// the browser's own reading of it (a name already in its ASCII form, percent-encoded, with no fragment), so what is shown is what is sent.
import { parsePrincipal, type Principal } from '../../../broker/policy/principal.js'
import { askerWords, type Asker } from '../../agent-floor/asker-words.js'
import type { QuestionSpec } from '../../shell/question/question-spec.js'
import { siteOfCaller } from './fetch-record.js'

/**
 * Allow is kept in the profile; Not now, which is also what Escape and a closed question mean, is kept for the run. Refuse all is asked of a site alone and is
 * kept for the run as well: it turns down every website that site asks about.
 */
export const ALLOW = 0
export const NOT_NOW = 1
export const REFUSE_ALL = 2

/** What the third answer does, said under the question a site draws, with the answer's own words as the label. */
export const REFUSE_ALL_FACT = 'Refuse all: turns down every other website this site asks about, until Orivon closes'

/**
 * Who asks: a site by its origin alone, or an integration by the name its declaration gives, which the site that offered it chose, and that site, which the
 * browser knows; the agent that comes with the browser by its own name.
 */
export type ReadCaller = Asker | { readonly site: string, readonly name?: undefined }

/**
 * The caller of a read from the principal the call serves. `nameOf` gives the name an integration's declaration chose; `isBuiltIn` says whether the
 * registry's own row for it is the agent that comes with the browser.
 */
export function readCallerOf (
  caller: Principal,
  nameOf: (caller: Principal) => string | undefined,
  isBuiltIn: (caller: Principal) => boolean = () => false
): ReadCaller {
  const parsed = parsePrincipal(caller)
  if (parsed?.kind === 'site') return { site: parsed.origin }
  const site = siteOfCaller(caller)
  return { name: nameOf(caller) ?? '', ...(site === undefined ? {} : { site }), ...(isBuiltIn(caller) ? { builtIn: true as const } : {}) }
}

export function readQuestion (caller: ReadCaller, url: URL): QuestionSpec {
  const forSite = caller.name === undefined
  const who = forSite ? caller.site : askerWords(caller, 'An integration')
  return {
    kind: 'consent',
    title: 'Read a web page?',
    message: `${who} wants to read ${url.origin}. It will see the page as text, and the website will see the address below.`,
    detail: url.href,
    ...(forSite ? { facts: [REFUSE_ALL_FACT] } : {}),
    buttons: forSite ? ['Allow', 'Not now', 'Refuse all'] : ['Allow', 'Not now'],
    cancelId: NOT_NOW,
    guarded: [ALLOW],
    risk: 'medium'
  }
}
