import { afterEach, describe, expect, it, vi } from 'vitest'
import { noteHostRoad } from '../../route/host-road.js'
import { followAddressFeeds } from '../address-feeds.js'
import type { ToHost } from '../../../protocols/verifier-host/protocol.js'

afterEach(() => { noteHostRoad(false) })

describe('the road of the host\'s requests, as the host is told', () => {
  it('is read as not carried before the controller says so, and follows each change of it', () => {
    const sent: ToHost[] = []
    const feeds = followAddressFeeds((message) => { sent.push(message) })
    expect(feeds.requestsCarried()).toBe(false)
    noteHostRoad(true, 4000)
    expect(feeds.requestsCarried()).toBe(true)
    noteHostRoad(false)
    expect(feeds.requestsCarried()).toBe(false)
    expect(sent.filter((message) => message.type === 'requests-carried')).toEqual([
      { type: 'requests-carried', carried: true },
      { type: 'requests-carried', carried: false }
    ])
  })

  it('says nothing at a repeat, so a host is not told what it already holds', () => {
    const send = vi.fn()
    followAddressFeeds(send)
    noteHostRoad(true)
    send.mockClear()
    noteHostRoad(true, 4001)
    expect(send).not.toHaveBeenCalled()
  })
})
