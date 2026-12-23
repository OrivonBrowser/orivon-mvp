// The question before the folder picker when a save holds files whose names the computer hides: the files, by name, since they are not seen in the folder afterwards and some of them a program runs or reads. Pure.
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
    message: 'Some of these files are hidden: your computer does not show them in a folder, and programs may read or run them.',
    detail: [...paths.slice(0, NAMED), ...(more > 0 ? [`and ${String(more)} more`] : [])].join('\n'),
    buttons: ['Cancel', 'Choose a folder'],
    cancelId: CANCEL,
    guarded: [SAVE_THEM],
    focus: CANCEL
  }
}
