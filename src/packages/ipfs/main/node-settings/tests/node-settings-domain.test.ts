import { describe, expect, it, vi } from 'vitest'
import { createNodeSettings, NODE_DEFAULTS } from '../node-settings.js'
import { nodeSettingsDomain } from '../node-settings-domain.js'

const domain = (settings = createNodeSettings(undefined)): { handle: (command: unknown) => Promise<unknown>, changed: ReturnType<typeof vi.fn> } => {
  const changed = vi.fn()
  const door = nodeSettingsDomain({ settings: () => settings, changed })
  return { handle: async (command) => await door.handle(command, { page: 'package-gui' } as never), changed }
}

describe('the node settings domain', () => {
  it('answers the view, and the defaults before the standards have started', async () => {
    expect(await domain().handle({ type: 'view' })).toEqual({ ok: true, view: NODE_DEFAULTS })
    const waiting = nodeSettingsDomain({ settings: () => undefined, changed: vi.fn() })
    expect(await waiting.handle({ type: 'view' }, {} as never)).toEqual({ ok: true, view: NODE_DEFAULTS })
  })

  it('changes a setting, answers the new view and tells the open pages', async () => {
    const d = domain()
    expect(await d.handle({ type: 'set', setting: 'lookupService', value: false })).toEqual({ ok: true, view: { ...NODE_DEFAULTS, lookupService: false } })
    expect(d.changed).toHaveBeenCalledWith({ ...NODE_DEFAULTS, lookupService: false })
  })

  it('refuses a value the setting does not take, and does not tell anyone', async () => {
    const d = domain()
    expect(await d.handle({ type: 'set', setting: 'relay', value: 'nope' })).toEqual({ ok: false, reason: 'that is not a value this setting takes' })
    expect(d.changed).not.toHaveBeenCalled()
  })

  it('does not answer a shape it does not know, or a setting the node does not have: the browser\'s router port is not one', async () => {
    const d = domain()
    for (const command of [undefined, 'view', { type: 'forget' }, { type: 'set', setting: 'openPort', value: true }, { type: 'set', setting: 'web3.ipfsOpenPort', value: true }, { type: 'set', value: true }]) expect(await d.handle(command)).toBeUndefined()
  })
})
