import { describe, expect, it, vi } from 'vitest'
import { NOTIFICATION_STATE_CHANNEL } from '../../channels.js'
import { registerNotificationState } from '../notification-state-ipc.js'
import { createSiteAsks } from '../site-asks.js'

function setup (state: (origin: string) => 'granted' | 'denied' | 'default' = () => 'default') {
  const channels = new Map<string, (event: never) => void>()
  const asks = createSiteAsks()
  const main = { origin: 'https://real.example' }
  const tab = { isDestroyed: () => false, mainFrame: main }
  const answer = vi.fn(state)
  registerNotificationState({ ipc: { on: (channel, listener) => { channels.set(channel, listener as never) } }, asks, isTab: (contents) => contents === tab as never, state: answer })
  const read = (frame: unknown, sender: unknown = tab): unknown => {
    const event = { sender, senderFrame: frame, returnValue: undefined as unknown }
    channels.get(NOTIFICATION_STATE_CHANNEL)?.(event as never)
    return event.returnValue
  }
  return { read, asks, tab, main, answer }
}

describe('what a tab reads of its own notification permission', () => {
  it('answers for the sender\'s top frame, by the origin main reads from it', () => {
    const { read, main, answer } = setup()
    expect(read(main)).toBe('default')
    expect(answer).toHaveBeenCalledWith('https://real.example')
  })

  it('always answers, with null for a frame that is not the top one, a view that is no tab and a failure', () => {
    const { read, main, tab } = setup()
    expect(read({ origin: 'https://other.example' })).toBeNull()
    expect(read(main, { ...tab })).toBeNull()
    const failing = setup(() => { throw new Error('no') })
    expect(failing.read(failing.main)).toBeNull()
  })

  it('tells permissions.query prompt where a request would ask, and leaves other names alone', () => {
    const { asks, tab } = setup()
    expect(asks.query(tab as never, 'notifications', 'https://real.example')).toBe('prompt')
    expect(asks.query(tab as never, 'camera', 'https://real.example')).toBeUndefined()
    expect(asks.query({} as never, 'notifications', 'https://real.example')).toBeUndefined()
    const blocked = setup(() => 'denied')
    expect(blocked.asks.query(blocked.tab as never, 'notifications', 'https://real.example')).toBe('denied')
  })
})
