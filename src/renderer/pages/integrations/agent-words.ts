// The words the AI agent list says around its rows: what an agent is.

export const AGENT_BLURB = 'An AI agent turns what you ask into calls to the standards you let it use. One is in use at a time; the others stay idle.'

export const AGENT_SWITCH_TITLE = 'AI agents'

/** What the switch above the AI agent list does, in the state it is in. */
export function agentSwitchDetail (on: boolean): string {
  return on
    ? 'The AI agent you chose runs and answers you in the side panel. An agent never has a network of its own: everything it does for you is a call to a standard, under the permissions you gave it. Turning this off stops what it is doing and ends it.'
    : 'No AI agent runs while this is off, and the side panel offers none. Adding an agent from a site turns it on.'
}
