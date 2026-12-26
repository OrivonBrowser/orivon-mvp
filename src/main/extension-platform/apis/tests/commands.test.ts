import { describe, expect, it, vi } from 'vitest'
import { EXT, fakeCore } from './small-fakes.js'

const { installCommands } = await import('../commands.js')

function setup (seen: unknown = { id: 5, url: 'https://example.com/' }) {
  const extension = { id: EXT }
  const tab = { id: 5, isDestroyed: () => false }
  const asInvoked = vi.fn(() => seen ?? undefined)
  const fake = fakeCore({ extensions: { [EXT]: extension }, record: { tabById: (id: number) => (id === 5 ? tab : undefined) } })
  const commands = installCommands(fake.core, { asInvoked } as never)
  return { ...fake, commands, asInvoked, extension, tab: tab as never }
}

describe('chrome.commands.onCommand', () => {
  it('registers no handler, so getAll stays the browser\'s', () => {
    expect(setup().handlers.size).toBe(0)
  })

  it('reaches the one extension with the tab as it may see it', () => {
    const s = setup()
    s.commands.send(EXT, 'go', s.tab)
    expect(s.asInvoked).toHaveBeenCalledWith(s.extension, s.tab)
    expect(s.send).toHaveBeenCalledWith(EXT, 'commands.onCommand', 'go', { id: 5, url: 'https://example.com/' })
  })

  it('sends the name alone with no tab, a tab nothing is known of, or one of no record', () => {
    const none = setup()
    none.commands.send(EXT, 'go', undefined)
    none.commands.send(EXT, 'go', { id: 9, isDestroyed: () => false } as never)
    none.commands.send(EXT, 'go', { isDestroyed: () => true } as never)
    const unknown = setup(null)
    unknown.commands.send(EXT, 'go', unknown.tab)
    for (const call of [...none.send.mock.calls, ...unknown.send.mock.calls]) expect(call).toEqual([EXT, 'commands.onCommand', 'go'])
    expect(none.asInvoked).not.toHaveBeenCalled()
  })

  it('does nothing for an extension this session has not loaded', () => {
    const s = setup()
    s.commands.send('z'.repeat(32), 'go', s.tab)
    expect(s.send).not.toHaveBeenCalled()
  })
})
