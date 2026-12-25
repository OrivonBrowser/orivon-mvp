import { describe, expect, it } from 'vitest'
import { IDLE_MS, SHORT_IDLE_MS, dueToSleep, idleMsFor, lifetimeStep, wakesAtLaunch } from '../lifetime.js'
import { SITE_TTL_MS, STALE_SERVE_MS } from '../../protocols/verifier-host/serve/site-limits.js'
import type { LifetimeEvent, LifetimeState } from '../lifetime.js'

const run = (start: LifetimeState, ...events: LifetimeEvent[]): LifetimeState => events.reduce(lifetimeStep, start)

describe('the life of a host', () => {
  it('goes from idle through starting to running when asked for and up', () => {
    expect(run('idle', 'ask')).toBe('starting')
    expect(run('idle', 'ask', 'up')).toBe('running')
  })

  it('goes to sleep and is idle again once the host has left', () => {
    expect(run('running', 'sleep')).toBe('sleeping')
    expect(run('running', 'sleep', 'exit')).toBe('idle')
  })

  it('is asked for again while it sleeps: the successor starts once the host has left', () => {
    expect(run('sleeping', 'ask')).toBe('starting')
  })

  it('starts again after a crash, which the supervisor does on its backoff', () => {
    expect(run('running', 'crash')).toBe('starting')
    expect(run('running', 'crash', 'up')).toBe('running')
  })

  it('is failed when the browser gives up on it, and asking again tries it', () => {
    expect(run('running', 'fail')).toBe('failed')
    expect(run('starting', 'fail')).toBe('failed')
    expect(run('failed', 'ask')).toBe('starting')
  })

  it('stays failed when its host leaves, and a clean call recovers it', () => {
    expect(run('failed', 'exit')).toBe('failed')
    expect(run('failed', 'sleep')).toBe('failed')
    expect(run('failed', 'recover')).toBe('running')
  })

  it('is idle, not running, when the strikes lapse and no host was up', () => {
    expect(run('failed', 'lapse')).toBe('idle')
    expect(run('running', 'lapse')).toBe('running')
    expect(run('idle', 'lapse')).toBe('idle')
  })

  it('leaves a host that is not failing as it is on a recovery', () => {
    expect(run('running', 'recover')).toBe('running')
    expect(run('idle', 'recover')).toBe('idle')
  })

  it('ends up idle when a host that was starting exits', () => {
    expect(run('starting', 'exit')).toBe('idle')
  })

  it('takes a document that is up as running whatever state it finds, unless the browser gave up on it', () => {
    expect(run('idle', 'up')).toBe('running')
    expect(run('sleeping', 'up')).toBe('running')
    expect(run('failed', 'up')).toBe('failed')
  })

  it('ignores an event that means nothing in the state it finds', () => {
    expect(run('idle', 'sleep')).toBe('idle')
    expect(run('idle', 'exit')).toBe('idle')
    expect(run('running', 'up')).toBe('running')
  })
})

describe('when a host sleeps', () => {
  it('sleeps an on-demand host after it has been idle for the idle time, and no sooner', () => {
    expect(IDLE_MS).toBe(10 * 60_000)
    expect(dueToSleep({ background: false, lastUsed: 0, now: IDLE_MS - 1 })).toBe(false)
    expect(dueToSleep({ background: false, lastUsed: 0, now: IDLE_MS })).toBe(true)
  })

  it('keeps a host that holds nothing a start would win back for one minute only', () => {
    expect(SHORT_IDLE_MS).toBe(60_000)
    for (const type of ['address-list', 'name-resolution', 'crypto', 'payment', 'network-node'] as const) expect(idleMsFor({ type })).toBe(SHORT_IDLE_MS)
    expect(idleMsFor({ type: 'address-list', capabilities: {} })).toBe(SHORT_IDLE_MS)
  })

  it('keeps every other host for ten minutes: what it declares costs time or the person to get back', () => {
    expect(idleMsFor({ type: 'network-node', capabilities: { net: { https: { connect: ['node.example:443'] } } } })).toBe(IDLE_MS)
    expect(idleMsFor({ type: 'account', capabilities: { devices: { hid: [] } } })).toBe(IDLE_MS)
    expect(idleMsFor({ type: 'tunnel' })).toBe(IDLE_MS)
    expect(idleMsFor({ type: 'network-node', runner: './run.html' })).toBe(IDLE_MS)
    expect(idleMsFor({ type: 'account', panel: './panel.html' })).toBe(IDLE_MS)
    expect(idleMsFor({ type: 'ai-agent', panel: './panel.html' })).toBe(IDLE_MS)
  })

  it('keeps a host that serves addresses for longer than a mount of its is read', () => {
    expect(idleMsFor({ type: 'protocol' })).toBeGreaterThan(SITE_TTL_MS + STALE_SERVE_MS)
    expect(idleMsFor({ type: 'protocol', capabilities: { net: { https: { connect: ['node.example:443'] } } } })).toBeGreaterThan(SITE_TTL_MS + STALE_SERVE_MS)
  })

  it('never sleeps a host that runs in the background', () => {
    expect(dueToSleep({ background: true, lastUsed: 0, now: IDLE_MS * 100 })).toBe(false)
  })

  it('takes the idle time from the caller when it is given one', () => {
    expect(dueToSleep({ background: false, lastUsed: 100, now: 1_600, idleMs: 1_500 })).toBe(true)
    expect(dueToSleep({ background: false, lastUsed: 100, now: 1_599, idleMs: 1_500 })).toBe(false)
  })
})

describe('what starts with the browser', () => {
  it('starts the integrations that run in the background, and no other', () => {
    const principals = [
      { principal: 'integration:https://a.eth#one', background: true },
      { principal: 'integration:https://b.eth#two', background: false },
      { principal: 'integration:https://c.eth#three', background: true }
    ]
    expect(wakesAtLaunch(principals)).toEqual(['integration:https://a.eth#one', 'integration:https://c.eth#three'])
  })
})
