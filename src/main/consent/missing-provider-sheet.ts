// The sheet a person is shown after allowing a site a standard that nothing in this browser provides: look for an
// integration with the Web3 search engine that finds one by its code, or leave it. It opens after the page has its answer and never holds it back; what the page
// learns from its call is `./code-grant-request.ts`'s and the broker's, not this file's. Pure over what it is handed,
// so it is unit tested with fakes and no window.
import type { CodeGrantCaller } from '../../broker/use-contracts.js'
import { ADDRESSES } from '../../protocols/address.js'
import { fillTemplate, web3Engines } from '../browsing/search-engines.js'
import { MAX_OPTIONS } from '../shell/question/question-spec.js'
import type { QuestionOption, QuestionResult, QuestionSpec } from '../shell/question/question-spec.js'
import type { CallerWatch } from './ask-caller.js'
import { formatOriginForDisplay } from './grant-prompt-origin.js'

const LOOK_ID = 'look'
const NOT_NOW_ID = 'not-now'
const CANCEL = 0
const CONTINUE = 1
export const PRIVATE_WORDS = 'Integrations cannot be added in a private window.'
const CHOOSE_WORDS = 'Choose what to do about it.'
const NO_ENGINE_WORDS = 'No Web3 search engine is on to look for one with.'
/** How long the sheet waits for a source before it is asked without that source's entries. */
const SOURCE_WAIT_MS = 3000

/** What a source of entries is told about the code the sheet is for. */
export interface SheetRequest {
  readonly code: string
  /** The module's title ("Bitcoin network"). */
  readonly title: string
  /** The site that needs the code; absent when the sheet is opened for a code alone. */
  readonly origin: string | undefined
  readonly isPrivate: boolean
}

/** What an entry is told when it is chosen: the tab the sheet was asked in, where what it opens is asked too. */
export interface SheetChoice {
  readonly caller: CodeGrantCaller | undefined
}

/** One more way out of the sheet, offered by a source: the catalogue's candidates, the site's own copy. */
export interface SheetEntry {
  readonly option: Omit<QuestionOption, 'selected'>
  /** The entry the sheet opens on instead of Not now: the first source's first such entry. */
  readonly preselected?: boolean
  /** Runs when the person picks the entry and presses Continue. */
  readonly choose: (choice: SheetChoice) => void | Promise<void>
}

/** Offers entries for a code; the sheet lists them above the search, in the order the sources were given. */
export type SheetEntrySource = (request: SheetRequest) => Promise<readonly SheetEntry[]> | readonly SheetEntry[]

export interface MissingProviderDeps {
  /** `broker.use.granted`: the code grants a site holds now, each with the principal it was given to. */
  readonly granted: (origin: string) => ReadonlyArray<{ readonly principal: string, readonly code: string }>
  /** `router.hasProvider`, asked as the dispatcher asks it when it builds a page's handle. */
  readonly hasProvider: (code: string, principal: string) => boolean
  /** The title of the module that defines a code, or undefined for a code no module describes. */
  readonly titleOf: (code: string) => string | undefined
  /** Puts a spec to the person in the asking tab; a caller with no tab known asks in the tab in front. */
  readonly ask: (caller: CodeGrantCaller | undefined, spec: QuestionSpec, signal: AbortSignal) => Promise<QuestionResult>
  /** Ends when the asking tab's page is replaced or the tab closes. Absent, a page never leaves. */
  readonly watch?: ((caller: CodeGrantCaller) => CallerWatch) | undefined
  /** Opens an address in a new tab beside the one that asked. */
  readonly openTab: (url: string, caller: CodeGrantCaller | undefined) => void
  /** This process is a private session: nothing can be added to the profile from it. */
  readonly isPrivate: boolean
  /** The rows of the engines that find a provider by its code (`providerFindersOf`), read each time the sheet needs one. Absent, none is known to. */
  readonly finders?: (() => readonly string[]) | undefined
  readonly sources?: readonly SheetEntrySource[]
  /** Where a failure goes; the sheet is never worth failing a call over. */
  readonly report?: (message: string, error: unknown) => void
}

export interface MissingProviderSheet {
  /** For each of `codes` that `origin` holds a grant for and nothing provides, one sheet in turn, while the asking page is still there. Cancel ends the rest. */
  afterAllow (origin: string, codes: readonly string[], caller: CodeGrantCaller): Promise<void>
  /** The sheet for one code, as a Health card opens it: the site is named when it is known, and the tab in front is asked when no caller is. */
  open (request: { readonly code: string, readonly origin?: string | undefined, readonly caller?: CodeGrantCaller | undefined }): Promise<void>
}

/** The Web3 engine the sheet looks in: the first one open that is known to find a provider by its code (`finders`, rows of the registry), or else the first one open, in the person's order. */
function lookupEngine (finders: readonly string[]): { readonly label: string, readonly template: string } | undefined {
  const open = web3Engines()
  return open.find((engine) => finders.includes(engine.id)) ?? open[0]
}

/** The address that searches for a code with that engine, in the form a tab loads; undefined while no Web3 engine is open. */
export function lookupUrl (code: string, finders: readonly string[] = []): string | undefined {
  const engine = lookupEngine(finders)
  if (engine === undefined) return undefined
  const address = fillTemplate(engine.template, code)
  return ADDRESSES.servedUrl(address) ?? address
}

const titleLine = (site: string | undefined, title: string, code: string): string =>
  site === undefined ? `Your browser has no provider for ${title} (${code}) yet.` : `${site} needs ${title} (${code}). Your browser has none yet.`

/**
 * The sheet as the panel is asked it. `entries` are the sources' ways out; the Web3 search follows them (not in a private window,
 * where nothing found there could be added) and Not now ends the list, selected unless an entry asks to be. With nothing to
 * choose between, the sheet is a notice that says why.
 */
export function missingProviderQuestion (request: SheetRequest, entries: readonly SheetEntry[], finders: readonly string[] = []): QuestionSpec {
  const site = request.origin === undefined ? undefined : formatOriginForDisplay(request.origin)
  const title = titleLine(site, request.title, request.code)
  const origin = site === undefined ? {} : { origin: site }
  const first = entries.find((entry) => entry.preselected === true)
  const engine = request.isPrivate ? undefined : lookupEngine(finders)
  const picks: QuestionOption[] = [
    ...entries.map((entry) => entry === first ? { ...entry.option, selected: true } : entry.option),
    ...(engine === undefined ? [] : [{ id: LOOK_ID, message: `Look for one in ${engine.label}`, detail: `Opens ${engine.label} in a new tab, searching for ${request.code}.` }]),
    { id: NOT_NOW_ID, message: 'Not now', ...(first === undefined ? { selected: true } : {}) }
  ]
  if (picks.length === 1) return { kind: 'notice', ...origin, title, message: request.isPrivate ? PRIVATE_WORDS : NO_ENGINE_WORDS, buttons: ['OK'], cancelId: 0 }
  return {
    kind: 'consent',
    ...origin,
    title,
    message: request.isPrivate ? PRIVATE_WORDS : CHOOSE_WORDS,
    options: picks,
    buttons: ['Cancel', 'Continue'],
    cancelId: CANCEL,
    guarded: [CONTINUE],
    focus: 'dialog'
  }
}

export function createMissingProviderSheet (deps: MissingProviderDeps): MissingProviderSheet {
  const { sources = [], report = () => {}, finders = () => [] } = deps

  /** One source's entries, or none when it fails, outlasts the deadline or the sheet is closed first: a source that never settles cannot hold the sheet. */
  async function entriesOf (source: SheetEntrySource, request: SheetRequest, signal: AbortSignal): Promise<readonly SheetEntry[]> {
    let timer: ReturnType<typeof setTimeout> | undefined
    let onAbort: (() => void) | undefined
    const lost = new Promise<readonly SheetEntry[]>((resolve) => {
      onAbort = () => { resolve([]) }
      if (signal.aborted) resolve([])
      else signal.addEventListener('abort', onAbort, { once: true })
      timer = setTimeout(() => { resolve([]) }, SOURCE_WAIT_MS)
    })
    try {
      return await Promise.race([Promise.resolve().then(() => source(request)), lost])
    } catch (error) {
      report('a source of the missing-provider sheet failed', error)
      return []
    } finally {
      clearTimeout(timer)
      if (onAbort !== undefined) signal.removeEventListener('abort', onAbort)
    }
  }

  /** The entries of every source. Entries that would take the place of the search or Not now are left out, and the list leaves room for both. */
  async function entriesFor (request: SheetRequest, signal: AbortSignal): Promise<readonly SheetEntry[]> {
    const offered = await Promise.all(sources.map((source) => entriesOf(source, request, signal)))
    return offered.flat().filter((entry) => entry.option.id !== LOOK_ID && entry.option.id !== NOT_NOW_ID).slice(0, MAX_OPTIONS - 2)
  }

  /** Puts the sheet for one code and acts on the answer; true when the person went on, false when they cancelled or the sheet was closed. */
  async function sheetFor (request: SheetRequest, caller: CodeGrantCaller | undefined, signal: AbortSignal): Promise<boolean> {
    const entries = await entriesFor(request, signal)
    if (signal.aborted) return false
    const result = await deps.ask(caller, missingProviderQuestion(request, entries, finders()), signal)
    if (result.clicked !== true || result.response !== CONTINUE) return false
    if (result.option === LOOK_ID) {
      const url = lookupUrl(request.code, finders())
      if (url !== undefined) deps.openTab(url, caller)
    } else await entries.find((entry) => entry.option.id === result.option)?.choose({ caller })
    return true
  }

  /** The sheet for one code, or nothing when no module describes it. */
  async function show (code: string, origin: string | undefined, caller: CodeGrantCaller | undefined, signal: AbortSignal): Promise<boolean> {
    const title = deps.titleOf(code)
    return title === undefined ? true : await sheetFor({ code, title, origin, isPrivate: deps.isPrivate }, caller, signal)
  }

  return {
    async afterAllow (origin, codes, caller) {
      const watch = deps.watch?.(caller)
      const signal = watch?.signal ?? new AbortController().signal
      try {
        for (const code of codes) {
          // Read at each turn: the page may have left, a grant may have been taken back and a provider may have been added meanwhile.
          if (signal.aborted || !caller.stillOn(origin)) return
          const grant = deps.granted(origin).find((candidate) => candidate.code === code)
          if (grant === undefined || deps.hasProvider(code, grant.principal)) continue
          if (!(await show(code, origin, caller, signal))) return
        }
      } catch (error) {
        report('the missing-provider sheet failed', error)
      } finally {
        watch?.dispose()
      }
    },

    async open ({ code, origin, caller }) {
      const watch = caller === undefined ? undefined : deps.watch?.(caller)
      try {
        await show(code, origin, caller, watch?.signal ?? new AbortController().signal)
      } catch (error) {
        report('the missing-provider sheet failed', error)
      } finally {
        watch?.dispose()
      }
    }
  }
}
