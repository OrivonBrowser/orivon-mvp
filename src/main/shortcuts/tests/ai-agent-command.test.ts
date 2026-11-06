import { describe, expect, it, vi } from 'vitest'
import type { ShellWindow } from '../../shell/window-registry.js'
import type { ShellServices } from '../../shell/shell-services.js'
import { COMMANDS } from '../commands.js'
import { runCommand } from '../run-command.js'

const toggle = vi.hoisted(() => vi.fn())
vi.mock('../../side-panel/side-panel-host.js', () => ({ sidePanelFor: () => ({ toggle }) }))

const target = { window: {}, chrome: {}, tabs: { getState: () => ({ tabs: [], activeTabId: null }) } } as unknown as ShellWindow
const deps = { services: { kiosk: false } as unknown as ShellServices, openWindow: vi.fn(), displays: () => [], quit: vi.fn() }

describe('aiAgent.toggle', () => {
  it('is a working command beside the side panel\'s, on Mod+Alt+A', () => {
    expect(COMMANDS.find((command) => command.id === 'aiAgent.toggle')).toMatchObject({ default: 'Mod+Alt+A', category: 'window' })
    expect(COMMANDS.filter((command) => 'default' in command && command.default === 'Mod+Alt+A')).toHaveLength(1)
  })

  it('toggles the side panel on the agent\'s entry, in the window it was pressed in', () => {
    runCommand('aiAgent.toggle', target, deps)
    expect(toggle).toHaveBeenCalledWith('ai:agent')
  })
})
