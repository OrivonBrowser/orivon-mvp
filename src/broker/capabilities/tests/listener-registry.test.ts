import { describe, expect, it, vi } from 'vitest'
import { createListenerRegistry } from '../listener-registry.js'

const APP = 'https://app.example'

describe('the IP version and scope a port is held on', () => {
  it('counts an IPv6-only listener among the ports held, and not among those a page loads from', () => {
    const registry = createListenerRegistry()
    const changed = vi.fn()
    registry.onChange(changed)
    const forget = registry.add(APP, 9000, undefined, { family: 'ipv6', scope: 'network' })
    expect(registry.portsOf(() => true)).toEqual(new Set([9000]))
    expect(registry.holds(APP, 9000)).toBe(false)
    expect(registry.ownIpv4(APP, 9000)).toBeUndefined()
    forget()
    expect(registry.portsOf(() => true)).toEqual(new Set())
    expect(changed).toHaveBeenCalledTimes(2)
  })

  it('answers the scope of an origin\'s own IPv4 holding, the narrower first, and nothing for another\'s', () => {
    const registry = createListenerRegistry()
    registry.add(APP, 5000, undefined, { family: 'both', scope: 'network' })
    expect(registry.ownIpv4(APP, 5000)).toBe('network')
    const local = registry.add(APP, 5000, undefined, { family: 'ipv4', scope: 'local' })
    expect(registry.ownIpv4(APP, 5000)).toBe('local')
    local()
    expect(registry.ownIpv4(APP, 5000)).toBe('network')
    expect(registry.ownIpv4('https://other.example', 5000)).toBeUndefined()
  })

  it('tells that a page has nothing to load from once the IPv4 listener goes, though the IPv6 one stays, and says nothing when that one goes', () => {
    const registry = createListenerRegistry()
    const heard = vi.fn()
    registry.onLastForgotten(heard)
    const four = registry.add(APP, 9000)
    const six = registry.add(APP, 9000, undefined, { family: 'ipv6', scope: 'local' })
    four()
    expect(heard).toHaveBeenCalledExactlyOnceWith(APP, 9000)
    expect(registry.portsOf(() => true)).toEqual(new Set([9000]))
    six()
    expect(heard).toHaveBeenCalledTimes(1)
  })
})

describe('createListenerRegistry', () => {
  it('holds a port from add until its forget, per origin', () => {
    const registry = createListenerRegistry()
    const forget = registry.add(APP, 9000)
    expect(registry.holds(APP, 9000)).toBe(true)
    expect(registry.holds('https://other.example', 9000)).toBe(false)
    forget()
    expect(registry.holds(APP, 9000)).toBe(false)
  })

  it('lists the ports of the origins asked for while they are held, and no other', () => {
    const registry = createListenerRegistry()
    const node = 'integration:https://node.example#node'
    const other = 'integration:https://node.example#other'
    const forget = registry.add(node, 9001)
    registry.add(other, 9002)
    registry.add(APP, 9003)
    const integrations = (origin: string): boolean => origin.startsWith('integration:')
    expect(registry.portsOf(integrations)).toEqual(new Set([9001, 9002]))
    expect(registry.portsOf((origin) => origin === APP)).toEqual(new Set([9003]))
    forget()
    expect(registry.portsOf(integrations)).toEqual(new Set([9002]))
    expect(registry.portsOf(() => false)).toEqual(new Set())
  })

  it('tells a subscriber the origin and port when the last listener on it is forgotten', () => {
    const registry = createListenerRegistry()
    const heard = vi.fn()
    registry.onLastForgotten(heard)
    registry.add(APP, 9000)()
    expect(heard).toHaveBeenCalledExactlyOnceWith(APP, 9000)
  })

  it('tells nobody while another listener still holds the same port, and tells once it too is gone', () => {
    const registry = createListenerRegistry()
    const heard = vi.fn()
    registry.onLastForgotten(heard)
    const first = registry.add(APP, 9000)
    const second = registry.add(APP, 9000)
    first()
    expect(heard).not.toHaveBeenCalled()
    second()
    expect(heard).toHaveBeenCalledExactlyOnceWith(APP, 9000)
  })

  it('tells once for a forget called twice', () => {
    const registry = createListenerRegistry()
    const heard = vi.fn()
    registry.onLastForgotten(heard)
    const forget = registry.add(APP, 9000)
    forget()
    forget()
    expect(heard).toHaveBeenCalledTimes(1)
  })

  it('tells about the port that closed, not the ones still held', () => {
    const registry = createListenerRegistry()
    const heard = vi.fn()
    registry.onLastForgotten(heard)
    registry.add(APP, 9001)
    registry.add(APP, 9000)()
    expect(heard).toHaveBeenCalledExactlyOnceWith(APP, 9000)
    expect(registry.holds(APP, 9001)).toBe(true)
  })

  it('stops telling a subscriber that unsubscribed, and a subscriber that throws does not stop the forget or the others', () => {
    const registry = createListenerRegistry()
    const gone = vi.fn()
    const kept = vi.fn()
    registry.onLastForgotten(gone)()
    registry.onLastForgotten(() => { throw new Error('boom') })
    registry.onLastForgotten(kept)
    registry.add(APP, 9000)()
    expect(gone).not.toHaveBeenCalled()
    expect(kept).toHaveBeenCalledTimes(1)
    expect(registry.holds(APP, 9000)).toBe(false)
  })
})

describe('createListenerRegistry: TLS listeners for orivon://report', () => {
  const facts = { subject: 'CN=app.example', validTo: 'Dec  1 00:00:00 2027 GMT', handshakesFailed: 2, lastErrorCode: 'ERR_SSL_HTTP_REQUEST' }

  it('lists each TLS listener of an origin with its port, scope and live facts', () => {
    const registry = createListenerRegistry()
    let current: { handshakesFailed: number } = { handshakesFailed: 0 }
    registry.addSecure(APP, { port: 8443, scope: 'network', facts: () => current })
    registry.addSecure(APP, { port: 9443, scope: 'local', facts: () => facts })
    registry.addSecure('https://other.example', { port: 1, scope: 'local', facts: () => facts })

    current = { handshakesFailed: 5 }

    expect(registry.secureOf(APP)).toEqual([
      { port: 8443, scope: 'network', handshakesFailed: 5 },
      { port: 9443, scope: 'local', ...facts }
    ])
    expect(registry.secureOf('https://nobody.example')).toEqual([])
  })

  it('forgets a listener when its forget runs, and a second call changes nothing', () => {
    const registry = createListenerRegistry()
    const forget = registry.addSecure(APP, { port: 8443, scope: 'local', facts: () => facts })
    forget()
    forget()

    expect(registry.secureOf(APP)).toEqual([])
  })

  it('answers for an origin spelled with its default port, like the ports it holds', () => {
    const registry = createListenerRegistry()
    registry.addSecure('https://app.example', { port: 8443, scope: 'local', facts: () => facts })

    expect(registry.secureOf('https://app.example:443')).toHaveLength(1)
  })

  it('never throws, whatever the origin string', () => {
    expect(createListenerRegistry().secureOf('not an origin')).toEqual([])
  })

  it('ends the listeners recorded with an end that the question holds, each once, and skips one that is forgotten or that throws', () => {
    const registry = createListenerRegistry()
    const first = vi.fn()
    const second = vi.fn()
    const throwing = vi.fn(() => { throw new Error('cannot end') })
    const forgotten = vi.fn()
    registry.add(APP, 9000, first)
    registry.add('https://other.example', 9000, second)
    registry.add(APP, 9001, vi.fn())
    registry.add(APP, 9000, throwing)
    registry.add(APP, 9000, forgotten)()
    registry.add(APP, 9000)
    expect(registry.endWhere((origin, port) => port === 9000 && origin === APP)).toBe(2)
    expect(first).toHaveBeenCalledTimes(1)
    expect(throwing).toHaveBeenCalledTimes(1)
    expect(second).not.toHaveBeenCalled()
    expect(forgotten).not.toHaveBeenCalled()
  })

  it('tells its subscribers when a port starts being held and when the last holder lets it go, and no sooner', () => {
    const registry = createListenerRegistry()
    const changed = vi.fn()
    const stop = registry.onChange(changed)
    const first = registry.add(APP, 9100)
    expect(changed).toHaveBeenCalledTimes(1)
    const second = registry.add(APP, 9100)
    expect(changed).toHaveBeenCalledTimes(1)
    first()
    expect(changed).toHaveBeenCalledTimes(1)
    second()
    expect(changed).toHaveBeenCalledTimes(2)
    stop()
    registry.add(APP, 9101)
    expect(changed).toHaveBeenCalledTimes(2)
  })

  it('goes on telling the others when one subscriber throws', () => {
    const registry = createListenerRegistry()
    const heard = vi.fn()
    registry.onChange(() => { throw new Error('a bad listener') })
    registry.onChange(heard)
    registry.add(APP, 9102)
    expect(heard).toHaveBeenCalledTimes(1)
  })
})
