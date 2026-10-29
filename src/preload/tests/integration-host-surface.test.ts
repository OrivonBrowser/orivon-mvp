import { describe, expect, it } from 'vitest'
import { createHostRuntime, declaredEntry, isDeclaredEntry } from '../integration-host-surface.js'
import type { ChannelEnd } from '../integration-host-surface.js'

const PREFIX = '--orivon-integration-entry='

function end (): ChannelEnd & { started: number, closed: number } {
  const port = { started: 0, closed: 0, start: () => { port.started += 1 }, close: () => { port.closed += 1 } }
  return port
}

describe('which document an integration host is declared to run', () => {
  it('reads the entry from the launch argument', () => {
    expect(declaredEntry(['electron', '--other', `${PREFIX}https://offer.example/host.html`], PREFIX)).toBe('https://offer.example/host.html')
    expect(declaredEntry(['electron'], PREFIX)).toBeUndefined()
  })

  it('accepts exactly the entry and nothing else', () => {
    const entry = 'https://offer.example/host.html'
    expect(isDeclaredEntry('https://offer.example/host.html', entry)).toBe(true)
    expect(isDeclaredEntry('https://offer.example/other.html', entry)).toBe(false)
    expect(isDeclaredEntry('https://offer.example/host.html?x=1', entry)).toBe(false)
    expect(isDeclaredEntry('https://offer.example/host.html#x', entry)).toBe(false)
    expect(isDeclaredEntry('https://evil.example/host.html', entry)).toBe(false)
    expect(isDeclaredEntry('about:blank', entry)).toBe(false)
  })

  it('accepts nothing when no entry was declared or the declaration is not an address', () => {
    expect(isDeclaredEntry('https://offer.example/host.html', undefined)).toBe(false)
    expect(isDeclaredEntry('https://offer.example/host.html', '')).toBe(false)
    expect(isDeclaredEntry('https://offer.example/host.html', 'not an address')).toBe(false)
  })
})

describe('what the host document is handed', () => {
  it('is version 0 and carries provide and use and nothing else', () => {
    const { surface } = createHostRuntime()
    expect(Object.keys(surface).sort()).toEqual(['provide', 'use', 'version'])
    expect(surface.version).toBe(0)
  })

  it('takes a code once, with the functions it was given', () => {
    const runtime = createHostRuntime()
    const getBalance = (): number => 1
    runtime.surface.provide('ETH_NET_0_1', { getBalance })
    expect([...runtime.provided().keys()]).toEqual(['ETH_NET_0_1'])
    expect(runtime.provided().get('ETH_NET_0_1')?.getBalance).toBe(getBalance)
    expect(Object.isFrozen(runtime.provided().get('ETH_NET_0_1'))).toBe(true)
  })

  it('refuses a second provide of a code, and a malformed one, as invalid', () => {
    const runtime = createHostRuntime()
    runtime.surface.provide('A_0_1', { f: () => 1 })
    const invalid = (run: () => void): unknown => { try { run() } catch (error) { return error } return undefined }
    expect(invalid(() => { runtime.surface.provide('A_0_1', { f: () => 2 }) })).toMatchObject({ name: 'OrivonError', code: 'invalid' })
    expect(invalid(() => { runtime.surface.provide(5, { f: () => 1 }) })).toMatchObject({ code: 'invalid' })
    expect(invalid(() => { runtime.surface.provide('', { f: () => 1 }) })).toMatchObject({ code: 'invalid' })
    expect(invalid(() => { runtime.surface.provide('B_0_1', null) })).toMatchObject({ code: 'invalid' })
    expect(invalid(() => { runtime.surface.provide('B_0_1', [() => 1]) })).toMatchObject({ code: 'invalid' })
    expect(invalid(() => { runtime.surface.provide('B_0_1', {}) })).toMatchObject({ code: 'invalid' })
    expect(invalid(() => { runtime.surface.provide('B_0_1', { f: 'not a function' }) })).toMatchObject({ code: 'invalid' })
    expect(runtime.provided().has('B_0_1')).toBe(false)
  })

  it('throws plain objects, never an Error, so a thrown code survives the bridge', () => {
    const runtime = createHostRuntime()
    let thrown: unknown
    try { runtime.surface.provide(1, {}) } catch (error) { thrown = error }
    expect(thrown instanceof Error).toBe(false)
    expect(thrown).toMatchObject({ code: 'invalid' })
  })

  it('answers use unavailable until the channel carries it', async () => {
    const { surface } = createHostRuntime()
    await expect(surface.use('ETH_NET_0_1')).rejects.toMatchObject({ name: 'OrivonError', code: 'unavailable' })
  })

  it('keeps the first end of the channel the browser hands over and closes any other unread', () => {
    const runtime = createHostRuntime()
    const first = end()
    const second = end()
    expect(runtime.accept(first)).toBe(true)
    expect(runtime.accept(second)).toBe(false)
    expect(first).toMatchObject({ started: 1, closed: 0 })
    expect(second).toMatchObject({ started: 0, closed: 1 })
  })
})
