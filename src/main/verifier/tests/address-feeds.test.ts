import { afterEach, describe, expect, it, vi } from 'vitest'
import { noteHostRoad } from '../../route/host-road.js'
import { followAddressFeeds } from '../address-feeds.js'
import type { FoundDomain } from '../../../protocols/found-domains.js'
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

describe('the domains found for a proxy, as the host is told', () => {
  const record = (domain: string): FoundDomain => ({ domain, carrier: { kind: 'socks5', address: '127.0.0.1:9050' }, foundAt: 1, state: 'on' })

  /** The record the feed is handed once it opens, with the one listener it registers. */
  function opened (initial: readonly FoundDomain[]) {
    let list = initial
    let heard: (() => void) | undefined
    return {
      source: { list: () => list, onChange: (listener: () => void) => { heard = listener; return () => { heard = undefined } } },
      change: (next: readonly FoundDomain[]) => { list = next; heard?.() },
      listening: () => heard !== undefined
    }
  }

  it('are none before the record opens, then the record\'s in the config of a host that starts, and a message at each change of it', () => {
    const sent: ToHost[] = []
    const feeds = followAddressFeeds((message) => { sent.push(message) })
    expect(feeds.namePaths().found).toEqual([])
    const found = opened([record('.tunnelled')])
    const stop = feeds.followFound(found.source)
    expect(feeds.namePaths().found).toEqual(['tunnelled'])
    found.change([record('.tunnelled'), record('.alt')])
    expect(feeds.namePaths().found).toEqual(['tunnelled', 'alt'])
    expect(sent.filter((message) => message.type === 'name-paths').map((message) => (message as Extract<ToHost, { type: 'name-paths' }>).paths.found)).toEqual([['tunnelled', 'alt']])
    stop()
    expect(found.listening()).toBe(false)
    expect(feeds.namePaths().found).toEqual([])
  })

  it('has nothing to follow, and nothing to stop, when the browser has no record yet', () => {
    const feeds = followAddressFeeds(() => {})
    expect(feeds.followFound()()).toBeUndefined()
    expect(feeds.namePaths().found).toEqual([])
  })
})
