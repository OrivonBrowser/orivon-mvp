// The notice that says why a feed could not be written, drawn over the tab that asked. Pure over what it is given.

import type { QuestionSpec } from '../../../../main/shell/question/question-spec.js'

export const NOTICE_TITLE = 'Publishing to Swarm is not ready'

/** What the person is told when a feed could not be written: `words` already say what to do. */
export function noticeSheet (words: string, origin: string | undefined): QuestionSpec {
  return {
    kind: 'notice',
    title: NOTICE_TITLE,
    ...(origin === undefined ? {} : { origin }),
    message: words,
    buttons: ['OK'],
    cancelId: 0,
    focus: 0
  }
}
