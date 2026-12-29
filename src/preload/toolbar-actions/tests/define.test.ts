import { afterEach, describe, expect, it, vi } from 'vitest'
import { page } from './fake-dom.js'
import { installToolbarElements } from '../elements.js'
import type { ToolbarBridge, ToolbarConfig } from '../elements.js'

const invoke = vi.fn(async (..._args: unknown[]) => undefined)
const on = vi.fn()
let sent: { func: (...args: unknown[]) => void, args: unknown[] } | undefined
const exposed = vi.fn()

vi.mock('electron', () => ({
  ipcRenderer: { invoke, on },
  contextBridge: { exposeInMainWorld: exposed, executeInMainWorld: (script: typeof sent) => { sent = script } }
}))

const { defineToolbarActions } = await import('../define.js')

afterEach(() => { vi.unstubAllGlobals() })

/** What the preload hands the main world, with context isolation on. */
function handed (): { func: typeof installToolbarElements, bridge: ToolbarBridge, config: ToolbarConfig } {
  const isolated = Object.getOwnPropertyDescriptor(process, 'contextIsolated')
  Object.defineProperty(process, 'contextIsolated', { value: true, configurable: true })
  defineToolbarActions()
  if (isolated === undefined) delete (process as { contextIsolated?: boolean }).contextIsolated
  else Object.defineProperty(process, 'contextIsolated', isolated)
  const [bridge, config] = sent!.args as [ToolbarBridge, ToolbarConfig]
  return { func: sent!.func as typeof installToolbarElements, bridge, config }
}

describe('the preload', () => {
  it('sends the page one function that needs nothing outside its own text', () => {
    const { func } = handed()
    expect(func).toBe(installToolbarElements)
    const rebuilt = new Function(`return (${func.toString()})`)() as typeof installToolbarElements
    const p = page(rebuilt)
    p.list({ partition: 'orivon-extensions-default' })
    expect(p.defined.has('browser-action-list')).toBe(true)
    expect(p.questions).toHaveLength(1)
    expect(exposed).not.toHaveBeenCalled()
  })

  it('lets the page make the four toolbar calls, and hear of a change without the event', async () => {
    const { bridge, config } = handed()
    await bridge.state('s')
    const press = { kind: 'click' as const, extensionId: 'a', tabId: 1, anchor: { x: 0, y: 0, width: 1, height: 1 } }
    await bridge.press('s', press)
    await bridge.watch('s')
    await bridge.unwatch('s')
    const channel = 'orivon-extensions:toolbar-call'
    expect(invoke.mock.calls).toEqual([[channel, 's', 'state'], [channel, 's', 'press', press], [channel, 's', 'watch'], [channel, 's', 'unwatch']])
    const heard = vi.fn()
    bridge.onChanged(heard)
    expect(on).toHaveBeenCalledWith('orivon-extensions:toolbar-changed', expect.any(Function))
    on.mock.calls[0]![1]({ sender: 'x' }, 'y')
    expect(heard).toHaveBeenCalledWith()
    expect(Object.keys(bridge).sort()).toEqual(['onChanged', 'press', 'state', 'unwatch', 'watch'])
    expect(config).toMatchObject({ ownSession: '_self', iconHost: 'extension-icon' })
  })
})
