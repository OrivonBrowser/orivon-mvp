// The question before the folder picker when a save holds files whose names start with a dot: the files, by name, since a folder often does not show them and some of them a program runs or reads. Pure.
import type { QuestionSpec } from '../shell/question/question-spec.js'

/** The button numbers: the way out is first, and Escape answers it. */
export const CANCEL = 0
export const SAVE_THEM = 1

const NAMED = 10

export function hiddenQuestionSpec (paths: readonly string[]): QuestionSpec {
  const more = paths.length - NAMED
  return {
    kind: 'consent',
    warning: true,
    title: 'Save hidden files?',
    message: 'The names of these files start with a dot. Folders often do not show such files, and programs may read or run them.',
    detail: [...paths.slice(0, NAMED), ...(more > 0 ? [`and ${String(more)} more`] : [])].join('\n'),
    buttons: ['Cancel', 'Choose a folder'],
    cancelId: CANCEL,
    guarded: [SAVE_THEM],
    focus: CANCEL
  }
}
