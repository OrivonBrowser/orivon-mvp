// What the panel's entry says when it has no page of the agent to show, in the browser's own words, and where its one link goes.
// The agent's name is the declaration's, which the site chose, so it only ever stands inside a sentence of ours. No Electron.
import type { AgentState } from './agent-page.js'

/** Why the entry has words and no page: nothing has been asked for yet, or what happened since. */
export type NoticeCause = 'starting' | 'stopped' | 'cleared' | 'gone' | { readonly refused: string }

export type NoticeGoes = 'integrations' | 'settings' | 'start'

export interface AgentNotice {
  readonly text: string
  readonly link?: { readonly label: string, readonly goes: NoticeGoes }
}

const INTEGRATIONS: NonNullable<AgentNotice['link']> = { label: 'Open Integrations, AI agent', goes: 'integrations' }
const START_AGAIN: NonNullable<AgentNotice['link']> = { label: 'Start it again', goes: 'start' }

/** The words for `state`; a state that has a page is described by `cause`, since the page is not there yet or is not any more. */
export function noticeOf (state: AgentState, cause?: NoticeCause): AgentNotice {
  switch (state.kind) {
    case 'none':
      // Allowing an agent in private windows is done in a normal window, so there is nothing here to link to.
      if (state.privateWindow === true) return { text: 'No AI agent is allowed in private windows. In a normal window, allow yours under Integrations, AI agent, and it appears here.' }
      return { text: 'No AI agent is in use. Turn on the one that comes with Orivon, or add one a site offers, under Integrations, AI agent, and it appears here.', link: INTEGRATIONS }
    case 'off':
      return { text: `${state.name} is your AI agent, but AI agents are off. Turn them on in Settings, Integrations, and it can answer you here.`, link: { label: 'Open Settings', goes: 'settings' } }
    case 'unavailable':
      return { text: `${state.name} cannot be opened: its panel page is not available. Look at it under Integrations, AI agent.`, link: INTEGRATIONS }
    case 'ready': {
      const { name } = state.page
      if (cause === 'stopped') return { text: `${name} was stopped, and what it was doing has ended. It starts again, fresh, when you open it.`, link: START_AGAIN }
      if (cause === 'cleared') return { text: `What ${name} kept was deleted, and what it was doing has ended. It starts again, fresh, when you open it.`, link: START_AGAIN }
      if (cause === 'gone') return { text: `The panel of ${name} stopped working.`, link: START_AGAIN }
      if (typeof cause === 'object') return { text: `${name} did not start. ${cause.refused}`, link: { label: 'Try again', goes: 'start' } }
      return { text: `Starting ${name}...` }
    }
  }
}
