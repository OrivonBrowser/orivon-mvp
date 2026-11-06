// Puts a sheet about publishing to the person in the tab the call came from. The one file here that imports `electron`: it turns the tab's id into its
// contents for the question panel, and a tab that is gone asks in the tab in front.

import { webContents } from 'electron'
import { askQuestion } from '../shell/question/ask-question.js'
import type { QuestionResult, QuestionSpec } from '../shell/question/question-spec.js'

export async function askInTab (sender: number | undefined, spec: QuestionSpec, signal: AbortSignal, onLink?: () => void): Promise<QuestionResult> {
  const contents = sender === undefined ? undefined : webContents.fromId(sender) ?? undefined
  return await askQuestion({ contents }, spec, { signal, onLink })
}
