import { afterEach, describe, expect, it, vi } from 'vitest'
import { AGENT_ENTRY, setAgentOffered } from '../../agent-panel/agent-entry.js'
import { SHELL_STATE_PARTS } from '../shell-state-parts.js'
import { aiAgentStatePart } from '../state/ai-agent.js'
import type { WindowContext } from '../window-context.js'

const panel = vi.hoisted(() => ({ open: false, view: 'bookmarks', listeners: new Set<() => void>() }))
vi.mock('../../side-panel/side-panel-host.js', () => ({
  sidePanelFor: () => ({ isOpen: () => panel.open, view: () => panel.view }),
  onPanelChange: (_window: unknown, listener: () => void) => { panel.listeners.add(listener); return () => { panel.listeners.delete(listener) } }
}))

const ctx = { window: {} } as unknown as WindowContext
const tabs = { tabs: [], activeTabId: null }

afterEach(() => {
  setAgentOffered(false)
  panel.open = false
  panel.view = 'bookmarks'
  panel.listeners.clear()
})

describe('the AI agent state part', () => {
  it('is registered', () => {
    expect(SHELL_STATE_PARTS).toContain(aiAgentStatePart)
  })

  it('offers the button only while an agent is chosen, and calls it open only while this window\'s side panel shows the agent', () => {
    expect(aiAgentStatePart.read(ctx, tabs)).toEqual({ aiAgent: { offered: false, open: false } })
    setAgentOffered(true)
    panel.open = true
    expect(aiAgentStatePart.read(ctx, tabs)).toEqual({ aiAgent: { offered: true, open: false } })
    panel.view = AGENT_ENTRY
    expect(aiAgentStatePart.read(ctx, tabs)).toEqual({ aiAgent: { offered: true, open: true } })
    panel.open = false
    expect(aiAgentStatePart.read(ctx, tabs)).toEqual({ aiAgent: { offered: true, open: false } })
  })

  it('pushes when an agent is chosen or removed and when the side panel changes, and stops with the window', () => {
    const push = vi.fn()
    const stop = aiAgentStatePart.watch?.(ctx, push)
    setAgentOffered(true)
    expect(push).toHaveBeenCalledTimes(1)
    for (const listener of panel.listeners) listener()
    expect(push).toHaveBeenCalledTimes(2)
    stop?.()
    setAgentOffered(false)
    for (const listener of panel.listeners) listener()
    expect(push).toHaveBeenCalledTimes(2)
  })
})
