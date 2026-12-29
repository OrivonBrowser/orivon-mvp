// The two questions of the floors of an AI agent, asked in the window the person is using: the plan card as a question on the tab in front, and a
// call's confirmation as the confirmation sheet on that tab. Only the person's press on Go ahead or Allow is a yes; every other end of a question
// (Not now or Keep planning, Escape, a tab that left, no window to ask in) is a no, and only the end of the call itself, which is not the person's answer, is `closed`.
import type { Confirmation } from '../shell/confirm-sheet/ask-confirmation.js'
import type { ConfirmSpec } from '../shell/confirm-sheet/confirm-spec.js'
import type { AskQuestion } from '../shell/question/ask-question.js'
import type { ShellWindow } from '../shell/window-registry.js'
import type { AgentAsks } from './gate.js'
import { GO_AHEAD, GO_AHEAD_EDITS, planCardSpec } from './plan-card.js'

export interface ShellAsksDeps {
  /** The window the person is using. */
  readonly focused: () => ShellWindow | undefined
  readonly ask: AskQuestion
  readonly open: (window: ShellWindow, tabId: string, spec: ConfirmSpec, options: { readonly signal: AbortSignal }) => Confirmation
}

export function createShellAgentAsks ({ focused, ask, open }: ShellAsksDeps): AgentAsks {
  const place = (): { readonly window: ShellWindow, readonly tabId: string } | undefined => {
    const window = focused()
    const tabId = window?.tabs.getState().activeTabId
    return window === undefined || window.window.isDestroyed() || tabId === null || tabId === undefined ? undefined : { window, tabId }
  }
  return {
    async planCard (card, signal) {
      if (signal.aborted) return 'closed'
      // With no window the question would be a native box: the plan is not accepted instead.
      const where = place()
      if (where === undefined) return 'not-now'
      const result = await ask(where, planCardSpec(card), { signal })
      if (signal.aborted) return 'closed'
      if (result.response === GO_AHEAD) return 'go'
      // The third button exists only on the card that ends Plan mode, so a press numbered like it on any other card is no yes.
      return result.response === GO_AHEAD_EDITS && card.mode === 'plan' && !card.changed ? 'go-edits' : 'not-now'
    },
    async confirm (spec, signal) {
      if (signal.aborted) return 'closed'
      const where = place()
      if (where === undefined) return 'reject'
      const sheet = open(where.window, where.tabId, spec, { signal })
      const answer = await sheet.answer
      // The call goes on or ends here: nothing of the Account is waited for, so the sheet closes at once.
      sheet.finish()
      if (signal.aborted) return 'closed'
      return answer === 'confirm' ? 'confirm' : 'reject'
    }
  }
}
