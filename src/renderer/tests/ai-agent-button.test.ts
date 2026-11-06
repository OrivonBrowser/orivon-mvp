import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ShellState } from '../../main/shell/tabs.js'
import { createAiAgentButton } from '../chrome/ai-agent-button.js'
import type { ChromeContext, ToolbarButtonSpec } from '../chrome/context.js'
import { CHROME_MODULES } from '../chrome/modules.js'

vi.mock('../pages/shared/icons.js', () => ({ agentIcon: () => 'agent', panelLeftIcon: () => 'left', panelRightIcon: () => 'right' }))

function setup (width = 1200): { module: ReturnType<typeof createAiAgentButton>, ctx: ChromeContext, spec: () => ToolbarButtonSpec, button: Record<string, unknown>, runCommand: ReturnType<typeof vi.fn> } {
  const attributes = new Map<string, string>()
  const classes = new Set<string>()
  const button: Record<string, unknown> = {
    disabled: false,
    hidden: false,
    title: '',
    setAttribute: (name: string, value: string) => { attributes.set(name, value) },
    classList: { toggle: (name: string, on: boolean) => { if (on) classes.add(name); else classes.delete(name) } },
    attributes,
    classes
  }
  let given: ToolbarButtonSpec | undefined
  const runCommand = vi.fn()
  vi.stubGlobal('window', { addEventListener: () => {} })
  vi.stubGlobal('document', { body: { clientWidth: width }, documentElement: { dataset: { platform: 'linux' } } })
  const ctx = { shell: { runCommand }, toolbarButton: (made: ToolbarButtonSpec) => { given = made; return button } } as unknown as ChromeContext
  const module = createAiAgentButton()
  module.init(ctx)
  return { module, ctx, spec: () => { if (given === undefined) throw new Error('no button'); return given }, button, runCommand }
}

const state = (agent: { offered: boolean, open: boolean } | undefined, keys: string[] | null = ['Ctrl', 'Alt', 'A']): ShellState =>
  ({ aiAgent: agent, sidePanel: { open: false, side: 'right', minWindow: 760 }, shortcutKeys: { 'aiAgent.toggle': keys } }) as unknown as ShellState

afterEach(() => { vi.unstubAllGlobals() })

describe('the AI agent button', () => {
  it('is one of the chrome modules', () => {
    expect(CHROME_MODULES.map((module) => module.name)).toContain('ai-agent')
  })

  it('sits in the cluster beside the side panel\'s, named AI agent, and runs the command', () => {
    const { spec, runCommand } = setup()
    expect(spec()).toMatchObject({ id: 'ai-agent', slot: 'cluster', order: 19, label: 'AI agent' })
    spec().onClick({} as HTMLButtonElement, {} as MouseEvent)
    expect(runCommand).toHaveBeenCalledWith('aiAgent.toggle')
  })

  it('is hidden until an agent is chosen, and again when none is, so a browser with none shows no new button', () => {
    const { module, ctx, button } = setup()
    expect(button['hidden']).toBe(true)
    module.render?.(state({ offered: true, open: false }), ctx)
    expect(button['hidden']).toBe(false)
    module.render?.(state({ offered: false, open: false }), ctx)
    expect(button['hidden']).toBe(true)
    module.render?.(state(undefined), ctx)
    expect(button['hidden']).toBe(true)
  })

  it('is pressed while the side panel shows the agent', () => {
    const { module, ctx, button } = setup()
    module.render?.(state({ offered: true, open: true }), ctx)
    expect((button['attributes'] as Map<string, string>).get('aria-pressed')).toBe('true')
    expect((button['classes'] as Set<string>).has('active')).toBe(true)
    module.render?.(state({ offered: true, open: false }), ctx)
    expect((button['attributes'] as Map<string, string>).get('aria-pressed')).toBe('false')
  })

  it('names the binding that runs now in its tooltip, and none when it is cleared', () => {
    const { module, ctx, button } = setup()
    module.render?.(state({ offered: true, open: false }), ctx)
    expect(button['title']).toBe('AI agent (Ctrl+Alt+A)')
    module.render?.(state({ offered: true, open: false }, null), ctx)
    expect(button['title']).toBe('AI agent')
  })

  it('is disabled, with a reason, in a window narrower than a panel needs', () => {
    const { module, ctx, button } = setup(700)
    module.render?.(state({ offered: true, open: true }), ctx)
    expect(button['disabled']).toBe(true)
    expect(button['title']).toBe('Widen the window to use the AI agent')
    expect((button['attributes'] as Map<string, string>).get('aria-pressed')).toBe('false')
  })
})
