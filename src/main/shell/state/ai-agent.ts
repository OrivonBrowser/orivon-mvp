import { AGENT_ENTRY, agentOffered, onAgentOffered } from '../../agent-panel/agent-entry.js'
import { onPanelChange, sidePanelFor } from '../../side-panel/side-panel-host.js'
import type { ShellStatePart } from '../shell-state-parts.js'

/** Whether the toolbar offers the AI agent's panel (an agent is chosen) and whether this window's side panel shows it now: the button's pressed state. */
export const aiAgentStatePart: ShellStatePart = {
  name: 'aiAgent',
  read: ({ window }) => {
    const panel = sidePanelFor(window)
    return { aiAgent: { offered: agentOffered(), open: panel.isOpen() && panel.view() === AGENT_ENTRY } }
  },
  watch: ({ window }, push) => {
    const stopOffered = onAgentOffered(push)
    const stopPanel = onPanelChange(window, push)
    return () => { stopOffered(); stopPanel() }
  }
}
