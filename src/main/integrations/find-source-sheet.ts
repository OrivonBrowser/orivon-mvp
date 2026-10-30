// The sheet a 'Find one' on a 'no source yet' row of Loading opens: the sources the person's catalogues list for a record
// type nothing gathers, as a pick-one list with 'Not now' last. Continue on a source installs it through the install
// question of its site (`./catalogue-sheet-source.ts` builds the rows); the new source then lands in the table by itself.
// Pure over what it is handed, so it is unit tested with fakes and no window.
import type { CallerWatch } from '../consent/ask-caller.js'
import { PRIVATE_WORDS } from '../consent/missing-provider-sheet.js'
import type { SheetEntry } from '../consent/missing-provider-sheet.js'
import type { DialogCaller } from '../consent/request-grant.js'
import { recordsOf } from '../../protocols/resolution/record-type-words.js'
import { MAX_OPTIONS } from '../shell/question/question-spec.js'
import type { QuestionOption, QuestionResult, QuestionSpec } from '../shell/question/question-spec.js'

const NOT_NOW_ID = 'not-now'
const CANCEL = 0
const CONTINUE = 1

export interface FindSourceDeps {
  /** The rows the catalogues offer for a record type; none in a private window. */
  readonly entries: (recordType: string) => Promise<readonly SheetEntry[]>
  /** Puts a spec to the person in the asking tab; a caller with no tab known asks in the tab in front. */
  readonly ask: (caller: DialogCaller | undefined, spec: QuestionSpec, signal: AbortSignal) => Promise<QuestionResult>
  /** Ends when the asking tab's page is replaced or the tab closes. Absent, a page never leaves. */
  readonly watch?: ((caller: DialogCaller) => CallerWatch) | undefined
  /** This process is a private session: nothing can be added to the profile from it. */
  readonly isPrivate: boolean
  /** Where a failure goes; the sheet is never worth failing a call over. */
  readonly report?: (message: string, error: unknown) => void
}

export interface FindSourceSheet {
  /** Shows the sheet for `recordType` and acts on the answer. Asked again while it is still open, it does nothing. */
  open (recordType: string, caller?: DialogCaller): Promise<void>
}

/**
 * The sheet as the panel is asked it. With nothing to choose between it is a notice that says why: a private window can add
 * nothing, and a person whose catalogues list no source for the type is told so rather than shown a list of one answer.
 */
export function findSourceQuestion (recordType: string, entries: readonly SheetEntry[], isPrivate: boolean): QuestionSpec {
  const title = `Find a source for ${recordsOf(recordType)}`
  if (isPrivate) return { kind: 'notice', title, message: PRIVATE_WORDS, buttons: ['OK'], cancelId: 0 }
  if (entries.length === 0) return { kind: 'notice', title, message: `None of your catalogues lists a source for ${recordsOf(recordType)} yet.`, buttons: ['OK'], cancelId: 0 }
  const picks: QuestionOption[] = [
    ...entries.slice(0, MAX_OPTIONS - 1).map((entry) => entry.option),
    { id: NOT_NOW_ID, message: 'Not now', selected: true }
  ]
  return {
    kind: 'consent',
    title,
    message: `Orivon has no source that loads ${recordsOf(recordType)}. Choose one to add to your browser.`,
    options: picks,
    buttons: ['Cancel', 'Continue'],
    cancelId: CANCEL,
    guarded: [CONTINUE],
    focus: 'dialog'
  }
}

export function createFindSourceSheet (deps: FindSourceDeps): FindSourceSheet {
  const { report = () => {} } = deps
  const showing = new Set<string>()

  /** The entries, or none when the catalogues cannot be read: the sheet then says there is nothing to choose. */
  async function entriesOf (recordType: string): Promise<readonly SheetEntry[]> {
    try {
      return await deps.entries(recordType)
    } catch (error) {
      report('the catalogues could not be read for a source', error)
      return []
    }
  }

  return {
    async open (recordType, caller) {
      if (showing.has(recordType)) return
      showing.add(recordType)
      const watch = caller === undefined ? undefined : deps.watch?.(caller)
      const signal = watch?.signal ?? new AbortController().signal
      try {
        const entries = await entriesOf(recordType)
        if (signal.aborted) return
        const result = await deps.ask(caller, findSourceQuestion(recordType, entries, deps.isPrivate), signal)
        if (result.clicked !== true || result.response !== CONTINUE) return
        await entries.find((entry) => entry.option.id === result.option)?.choose({ caller })
      } catch (error) {
        report('the sheet that finds a source failed', error)
      } finally {
        showing.delete(recordType)
        watch?.dispose()
      }
    }
  }
}
