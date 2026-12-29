import type { ShellState } from '../../main/shell/tabs.js'
import { formatKeys } from '../overlay/menu/keys.js'
import { agentIcon } from '../pages/shared/icons.js'
import type { ChromeModule } from './context.js'

/** The cluster's AI agent button, beside the side panel's: there whether or not an agent is set up, since with none its panel says
 * how to set one up; pressed while the side panel shows it. A window too narrow to hold a panel has no room to spare for a button
 * that could open nothing, so there it goes, and the address field keeps the room. */
export function createAiAgentButton (): ChromeModule {
  let button: HTMLButtonElement | undefined
  let latest: ShellState | null = null

  function paint (state: ShellState): void {
    if (button === undefined) return
    // The body's width, not the view's: the view is wider than the window while a tab is pressed (native-tab-drag.ts).
    const narrow = document.body.clientWidth < (state.sidePanel?.minWindow ?? 0)
    button.hidden = narrow
    const shown = state.aiAgent?.open === true && !narrow
    button.setAttribute('aria-pressed', String(shown))
    button.classList.toggle('active', shown)
    // The binding can be changed in Settings, so the tooltip names the one that runs now.
    const keys = state.shortcutKeys['aiAgent.toggle']
    button.title = keys === null ? 'AI agent' : `AI agent (${formatKeys(keys, document.documentElement.dataset['platform'] ?? '')})`
  }

  return {
    name: 'ai-agent',
    init: (ctx) => {
      button = ctx.toolbarButton({
        id: 'ai-agent',
        slot: 'cluster',
        order: 19,
        label: 'AI agent',
        icon: agentIcon,
        onClick: () => { ctx.shell.runCommand('aiAgent.toggle') }
      })
      button.setAttribute('aria-pressed', 'false')
      window.addEventListener('resize', () => { if (latest !== null) paint(latest) })
    },
    render: (state) => {
      latest = state
      paint(state)
    }
  }
}
