import { describe, expect, it, vi } from 'vitest'
import { createNotificationFocus } from '../notification-focus.js'

function rig (url: string | null = 'https://chat.example/room') {
  let now = 1_000
  const bringForward = vi.fn()
  const ask = createNotificationFocus<{ tab: number }>({ topTabUrl: () => url, allowed: (origin) => origin === 'https://chat.example', bringForward, now: () => now })
  return { ask, bringForward, pass: (ms: number) => { now += ms } }
}

describe('a tab asking to come forward after a notification click', () => {
  it('is shown, once a second at most', () => {
    const { ask, bringForward, pass } = rig()
    const tab = { tab: 1 }
    ask(tab)
    ask(tab)
    expect(bringForward).toHaveBeenCalledTimes(1)
    pass(1000)
    ask(tab)
    expect(bringForward).toHaveBeenCalledTimes(2)
  })

  it.each([['a site the person does not let notify', 'https://other.example/'], ['a frame, or what is no tab', null], ['a page that is no website', 'file:///a.html']])('is ignored from %s', (_name, url) => {
    const { ask, bringForward } = rig(url)
    ask({ tab: 1 })
    expect(bringForward).not.toHaveBeenCalled()
  })
})
