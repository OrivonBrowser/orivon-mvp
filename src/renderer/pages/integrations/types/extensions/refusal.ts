// What the Extensions views say of an install, an update or a reload that main answered without doing it.
import type { InstallReply } from './state.js'

/** The reasons that are the person's own no, which needs no words. */
const DECLINED: ReadonlySet<string> = new Set(['cancelled', 'declined by the person', 'the question was closed before it was answered'])

export const NOT_INSTALLED_WORDS = 'That could not be installed.'

export function refusalOf (outcome: InstallReply): string | null {
  if (outcome.installed || DECLINED.has(outcome.reason ?? '')) return null
  return outcome.reason ?? NOT_INSTALLED_WORDS
}
