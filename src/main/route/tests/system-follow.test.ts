// What a session that follows the system is set to: every session is set once, the system's own config included, a config
// supplied later is set once per session, a session that may not be touched is left alone (read inside its turn), and a failed
// set is tried again.

import { afterEach, describe, expect, it, vi } from 'vitest'
import { countKinds, createSystemFollow } from '../system-follow.js'
import type { SystemProxyConfig } from '../system-follow.js'

const MIRRORED: SystemProxyConfig = { mode: 'fixed_servers', proxyRules: 'http=proxy.test:3128', proxyBypassRules: '*.eth' }
const OTHER: SystemProxyConfig = { mode: 'fixed_servers', proxyRules: 'http=proxy.test:8080', proxyBypassRules: '*.eth' }

interface Fake { readonly name: string }
const fake = (name: string): Fake => ({ name })

function setup (options: { kept?: (session: Fake) => boolean, failing?: Set<Fake> } = {}) {
  let config: SystemProxyConfig | undefined
  const sets: string[] = []
  const kept = new Set<Fake>()
  const follow = createSystemFollow<Fake>({
    config: () => config ?? { mode: 'system' },
    set: async (session, next) => {
      if (options.failing?.has(session) === true) throw new Error('no')
      sets.push(`${session.name}:${next.mode ?? ''}:${next.proxyRules ?? ''}`)
    },
    kept: (session) => kept.has(session) || options.kept?.(session) === true,
    inTurn: async (_session, work) => { await work() }
  })
  return { follow, sets, kept, change: (next: SystemProxyConfig | undefined): void => { config = next } }
}

const flush = async (): Promise<void> => { await new Promise<void>((resolve) => { setTimeout(resolve, 0) }) }

afterEach(() => { vi.restoreAllMocks() })

describe('the system\'s own config', () => {
  it('is set once to a session that was made, however often the sessions are asked about: a new session is not assumed to be on it', async () => {
    const { follow, sets } = setup()
    const one = fake('one')
    const two = fake('two')
    follow.adopted(one)
    await flush()
    expect(sets).toEqual(['one:system:'])
    await follow.changed([one, two])
    await follow.changed([one, two])
    expect(sets).toEqual(['one:system:', 'two:system:'])
  })

  it('is not set to a session that is kept in the turn it was made', async () => {
    const { follow, sets, kept } = setup()
    const front = fake('front')
    kept.add(front)
    follow.adopted(front)
    await flush()
    expect(sets).toEqual([])
  })

  it('is set again to a session whose first set failed, and not again after', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const failing = new Set<Fake>()
    const { follow, sets } = setup({ failing })
    const one = fake('one')
    failing.add(one)
    follow.adopted(one)
    await flush()
    expect(sets).toEqual([])
    failing.delete(one)
    expect(await follow.changed([one])).toBe(true)
    expect(await follow.changed([one])).toBe(true)
    expect(sets).toEqual(['one:system:'])
  })

  it('is what a session leaving a front is put on', async () => {
    const { follow, sets } = setup()
    await follow.put(fake('one'))
    expect(sets).toEqual(['one:system:'])
  })
})

describe('a config supplied after the sessions were made', () => {
  it('is set once per session, and again only when it changes', async () => {
    const { follow, sets, change } = setup()
    const one = fake('one')
    const two = fake('two')
    change(MIRRORED)
    await follow.changed([one, two])
    await follow.changed([one, two])
    expect(sets).toEqual(['one:fixed_servers:http=proxy.test:3128', 'two:fixed_servers:http=proxy.test:3128'])
    change(OTHER)
    await follow.changed([one])
    expect(sets.at(-1)).toBe('one:fixed_servers:http=proxy.test:8080')
    expect(sets).toHaveLength(3)
  })

  it('goes back to the system\'s own config when the config does', async () => {
    const { follow, sets, change } = setup()
    const one = fake('one')
    change(MIRRORED)
    await follow.changed([one])
    change(undefined)
    await follow.changed([one])
    expect(sets.at(-1)).toBe('one:system:')
  })

  it('is set to a session made after it, one microtask on', async () => {
    const { follow, sets, change } = setup()
    change(MIRRORED)
    follow.adopted(fake('late'))
    expect(sets, 'not in the turn it was made in').toEqual([])
    await flush()
    expect(sets).toEqual(['late:fixed_servers:http=proxy.test:3128'])
  })

  it('is not set to a session that was marked as setting a proxy of its own in the turn it was made', async () => {
    const own = new Set<Fake>()
    const { follow, sets, change } = setup({ kept: (session) => own.has(session) })
    change(MIRRORED)
    const web = fake('web-context')
    follow.adopted(web)
    own.add(web)
    await flush()
    await follow.changed([web])
    expect(sets).toEqual([])
  })

  it('is not set to a session that is kept, and is set once it is not', async () => {
    const { follow, sets, change, kept } = setup()
    const front = fake('front')
    kept.add(front)
    change(MIRRORED)
    await follow.changed([front])
    expect(sets).toEqual([])
    kept.delete(front)
    await follow.changed([front])
    expect(sets).toEqual(['front:fixed_servers:http=proxy.test:3128'])
  })

  it('is set to a session that took it and then left it, by the call that put it back', async () => {
    const { follow, sets, change } = setup()
    const one = fake('one')
    change(MIRRORED)
    await follow.changed([one])
    change(OTHER)
    await follow.put(one)
    await follow.changed([one])
    expect(sets).toEqual(['one:fixed_servers:http=proxy.test:3128', 'one:fixed_servers:http=proxy.test:8080'])
  })
})

describe('a mirrored session', () => {
  it('is set at once, even to the system\'s own config, and at every change whether or not it is among the sessions given', async () => {
    const { follow, sets, change } = setup()
    const mirror = fake('mirror')
    await follow.mirror(mirror)
    expect(sets).toEqual(['mirror:system:'])
    change(MIRRORED)
    await follow.changed([])
    expect(sets.at(-1)).toBe('mirror:fixed_servers:http=proxy.test:3128')
  })

  it('is set although it sets a proxy of its own', async () => {
    const own = new Set<Fake>()
    const { follow, sets, change } = setup({ kept: (session) => own.has(session) })
    const mirror = fake('mirror')
    own.add(mirror)
    await follow.mirror(mirror)
    change(MIRRORED)
    await follow.changed([mirror])
    expect(sets).toEqual(['mirror:system:', 'mirror:fixed_servers:http=proxy.test:3128'])
  })

  it('is tried again at the next change when its first set failed', async () => {
    const failing = new Set<Fake>()
    const { follow, sets } = setup({ failing })
    const mirror = fake('mirror')
    failing.add(mirror)
    await expect(follow.mirror(mirror)).rejects.toThrow('no')
    failing.delete(mirror)
    await follow.changed([])
    expect(sets).toEqual(['mirror:system:'])
  })
})

describe('a set that fails', () => {
  it('is logged, leaves the other sessions set, and is tried again by the next change', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const failing = new Set<Fake>()
    const { follow, sets, change } = setup({ failing })
    const bad = fake('bad')
    const good = fake('good')
    failing.add(bad)
    change(MIRRORED)
    expect(await follow.changed([bad, good])).toBe(false)
    expect(sets).toEqual(['good:fixed_servers:http=proxy.test:3128'])
    expect(error).toHaveBeenCalledTimes(1)
    failing.delete(bad)
    expect(await follow.changed([bad, good])).toBe(true)
    expect(sets).toEqual(['good:fixed_servers:http=proxy.test:3128', 'bad:fixed_servers:http=proxy.test:3128'])
  })
})

describe('which sessions are on the composed script', () => {
  const SCRIPT: SystemProxyConfig = { mode: 'pac_script', pacScript: 'data:application/x-ns-proxy-autoconfig;base64,AAAA' }
  const WRAPPED: SystemProxyConfig = { mode: 'pac_script', pacScript: 'data:application/x-ns-proxy-autoconfig;base64,BBBB' }

  function setupComposed () {
    let config: SystemProxyConfig = { mode: 'system' }
    let composed: SystemProxyConfig | undefined
    const follow = createSystemFollow<Fake>({
      config: () => config,
      composed: () => composed,
      set: async () => {},
      kept: () => false,
      inTurn: async (_session, work) => { await work() }
    })
    return { follow, change: (next: SystemProxyConfig, isComposed: boolean): void => { config = next; composed = isComposed ? next : undefined } }
  }

  it('is a session last set to the very config the mirror calls composed', async () => {
    const { follow, change } = setupComposed()
    const one = fake('one')
    await follow.changed([one])
    expect(follow.composedOn(one)).toBe(false)
    expect(follow.kindOf(one)).toBe('system')
    change(SCRIPT, true)
    expect(follow.composedOn(one)).toBe(false)
    await follow.changed([one])
    expect(follow.composedOn(one)).toBe(true)
    expect(follow.kindOf(one)).toBe('composed')
  })

  it('is not one set to another script, or to the composed one before it was replaced, or one that was not set', async () => {
    const { follow, change } = setupComposed()
    const one = fake('one')
    const two = fake('two')
    change(SCRIPT, true)
    await follow.changed([one])
    change(WRAPPED, false)
    expect(follow.composedOn(one)).toBe(false)
    await follow.changed([one])
    expect(follow.kindOf(one)).toBe('script')
    expect(follow.composedOn(two)).toBe(false)
    expect(follow.kindOf(two)).toBe('unset')
  })

  it('is told apart from a copy of the rules and from the system\'s own config in the report', async () => {
    const { follow, change } = setupComposed()
    const [a, b, c, d] = [fake('a'), fake('b'), fake('c'), fake('d')] as [Fake, Fake, Fake, Fake]
    await follow.changed([a])
    change(MIRRORED, false)
    await follow.changed([b])
    change(SCRIPT, true)
    await follow.changed([c])
    expect([a, b, c, d].map(follow.kindOf)).toEqual(['system', 'copy', 'composed', 'unset'])
    expect(countKinds([a, b, c, d].map(follow.kindOf))).toEqual({ composed: 1, script: 0, copy: 1, bridge: 0, system: 1, unset: 1 })
  })

  it('is on the bridge for a session last set to a config the mirror made for it, even after the bridge moved to another port', async () => {
    const first: SystemProxyConfig = { mode: 'fixed_servers', proxyRules: 'http://127.0.0.1:41000', proxyBypassRules: '<-loopback>' }
    const second: SystemProxyConfig = { mode: 'fixed_servers', proxyRules: 'http://127.0.0.1:41001', proxyBypassRules: '<-loopback>' }
    let config: SystemProxyConfig = first
    const follow = createSystemFollow<Fake>({ config: () => config, isBridge: (candidate) => candidate === first || candidate === second, set: async () => {}, kept: () => false, inTurn: async (_session, work) => { await work() } })
    const [a, b, c] = [fake('a'), fake('b'), fake('c')] as [Fake, Fake, Fake]
    await follow.changed([a])
    config = second
    await follow.changed([b])
    config = MIRRORED
    await follow.changed([c])
    expect([a, b, c].map(follow.kindOf)).toEqual(['bridge', 'bridge', 'copy'])
    expect(countKinds([a, b, c].map(follow.kindOf)).bridge).toBe(2)
  })

  it('sends the config to each session through `around`, which sees the config and runs the change: the bridge\'s sign-in is given by it, once the session is set', async () => {
    const bridge: SystemProxyConfig = { mode: 'fixed_servers', proxyRules: 'http://127.0.0.1:41000', proxyBypassRules: '<-loopback>' }
    const order: string[] = []
    let config: SystemProxyConfig = bridge
    const follow = createSystemFollow<Fake>({
      config: () => config,
      isBridge: (candidate) => candidate === bridge,
      set: async (session) => { order.push(`set ${session.name}`) },
      around: async (session, given, change) => {
        order.push(`around ${session.name} ${given === bridge ? 'bridge' : 'other'}`)
        await change()
        if (given === bridge) order.push(`prime ${session.name}`)
      },
      kept: () => false,
      inTurn: async (_session, work) => { await work() }
    })
    await follow.changed([fake('a')])
    config = MIRRORED
    await follow.changed([fake('b')])
    expect(order).toEqual(['around a bridge', 'set a', 'prime a', 'around b other', 'set b'])
  })

  it('records what a session took as soon as the change ended, before whatever `around` does after it', async () => {
    const bridge: SystemProxyConfig = { mode: 'fixed_servers', proxyRules: 'http://127.0.0.1:41000', proxyBypassRules: '<-loopback>' }
    const seen: string[] = []
    let release: () => void = () => {}
    const slow = new Promise<void>((resolve) => { release = resolve })
    const session = fake('a')
    const follow = createSystemFollow<Fake>({
      config: () => bridge,
      isBridge: (candidate) => candidate === bridge,
      set: async () => {},
      around: async (_session, _config, change) => { await change(); seen.push(follow.kindOf(session)); await slow },
      kept: () => false,
      inTurn: async (_session, work) => { await work() }
    })
    const done = follow.changed([session])
    await Promise.resolve()
    await new Promise<void>((resolve) => { setImmediate(resolve) })
    expect(seen).toEqual(['bridge'])
    release()
    await done
  })

  it('does not record a config the change failed to set, and rejects as the change does', async () => {
    const bridge: SystemProxyConfig = { mode: 'fixed_servers', proxyRules: 'http://127.0.0.1:41000', proxyBypassRules: '<-loopback>' }
    const session = fake('a')
    const follow = createSystemFollow<Fake>({
      config: () => bridge,
      isBridge: () => true,
      set: async () => { throw new Error('the call failed') },
      around: async (_session, _config, change) => { await change() },
      kept: () => false,
      inTurn: async (_session, work) => { await work() }
    })
    expect(await follow.changed([session])).toBe(false)
    expect(follow.kindOf(session)).toBe('unset')
  })

  it('does not set a session again to the composed script it already has, without comparing the script\'s text', async () => {
    const sets: string[] = []
    let config: SystemProxyConfig = SCRIPT
    const follow = createSystemFollow<Fake>({ config: () => config, set: async (session) => { sets.push(session.name) }, kept: () => false, inTurn: async (_session, work) => { await work() } })
    const one = fake('one')
    await follow.changed([one])
    await follow.changed([one])
    expect(sets).toEqual(['one'])
    config = { ...SCRIPT }
    await follow.changed([one])
    expect(sets).toEqual(['one'])
  })
})
