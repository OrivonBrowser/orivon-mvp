import { AGENT_ENTRY } from '../../agent-panel/agent-entry.js'
import { onPanelChange, sidePanelFor } from '../../side-panel/side-panel-host.js'
import type { ShellStatePart } from '../shell-state-parts.js'

/** Whether this window's side panel shows the AI agent's entry now: the toolbar button's pressed state. */
export const aiAgentStatePart: ShellStatePart = {
  name: 'aiAgent',
  read: ({ window }) => {
    const panel = sidePanelFor(window)
    return { aiAgent: { open: panel.isOpen() && panel.view() === AGENT_ENTRY } }
  },
  watch: ({ window }, push) => onPanelChange(window, push)
}
