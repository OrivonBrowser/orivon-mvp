import { afterEach, describe, expect, it, vi } from 'vitest'
import type { MockInstance } from 'vitest'
import { createGrantsChangeEmitter, forwardCodeGrantChanges } from '../grant-events.js'
import { CodeGrantLedger } from '../code-grant-ledger.js'
import { integrationPrincipal } from '../../policy/principal.js'
import { createBroker } from '../../index.js'
import { APP, baseDeps, manifestWith } from '../../tests/index.test-helpers.js'

describe('createGrantsChangeEmitter', () => {
  it('tells every listener which origin changed', () => {
    const emitter = createGrantsChangeEmitter()
    const seen: string[] = []
    emitter.onChange((origin) => { seen.push(origin) })
    emitter.emit('https://a.example')
    emitter.emit('https://b.example')
    expect(seen).toEqual(['https://a.example', 'https://b.example'])
  })

  it('stops telling a listener once it unsubscribes', () => {
    const emitter = createGrantsChangeEmitter()
    const seen: string[] = []
    const off = emitter.onChange((origin) => { seen.push(origin) })
    emitter.emit('https://a.example')
    off()
    emitter.emit('https://b.example')
    expect(seen).toEqual(['https://a.example'])
  })

  it('tells every listener, not just the first', () => {
    const emitter = createGrantsChangeEmitter()
    let first = 0
    let second = 0
    emitter.onChange(() => { first += 1 })
    emitter.onChange(() => { second += 1 })
    emitter.emit('https://a.example')
    expect(first).toBe(1)
    expect(second).toBe(1)
  })
})

describe('createGrantsChangeEmitter scope', () => {
  it('tells a listener the scope, capability when none was given', () => {
    const emitter = createGrantsChangeEmitter()
    const seen: Array<[string, string | undefined]> = []
    emitter.onChange((origin, scope) => { seen.push([origin, scope]) })
    emitter.emit('https://a.example')
    emitter.emit('https://a.example', 'code')
    expect(seen).toEqual([['https://a.example', 'capability'], ['https://a.example', 'code']])
  })
})

describe('forwardCodeGrantChanges', () => {
  it('emits a code change for the origin of a site principal and of an integration, never a principal string', () => {
    const emitter = createGrantsChangeEmitter()
    const seen: Array<[string, string | undefined]> = []
    emitter.onChange((origin, scope) => { seen.push([origin, scope]) })
    const codeGrants = new CodeGrantLedger({ now: () => 1 })
    forwardCodeGrantChanges(codeGrants, emitter)
    codeGrants.grant('https://bisq.eth', 'BTC_0_1', ['read'], { duration: 'remembered' })
    codeGrants.grant(integrationPrincipal('https://bisq.eth', 'wallet') ?? '', 'BTC_0_1', ['read'], { duration: 'remembered' })
    expect(seen).toEqual([['https://bisq.eth', 'code'], ['https://bisq.eth', 'code']])
  })
})

// A listener of a grants change is a surface of main (a marks watch that reads a tab, a Settings page that draws): one that throws must neither read as a failure of the
// grant it was told about nor keep the listeners after it from hearing the change.
describe('a listener of a grants change that throws', () => {
  afterEach(() => { vi.restoreAllMocks() })

  const ORIGIN = 'https://private-session.example'
  const quiet = (): MockInstance<typeof console.error> => vi.spyOn(console, 'error').mockImplementation(() => {})

  it('does not keep the next listener from hearing the change, and emit does not throw', () => {
    quiet()
    const emitter = createGrantsChangeEmitter()
    const heard: string[] = []
    emitter.onChange(() => { throw new Error(`Render frame was disposed for ${ORIGIN}`) })
    emitter.onChange((origin) => { heard.push(origin) })

    expect(() => { emitter.emit(ORIGIN) }).not.toThrow()

    expect(heard).toEqual([ORIGIN])
  })

  it('is logged as one fixed line that names no origin, principal or error text', () => {
    const log = quiet()
    const emitter = createGrantsChangeEmitter()
    emitter.onChange(() => { throw new Error(`Render frame was disposed for ${ORIGIN}`) })

    emitter.emit(integrationPrincipal(ORIGIN, 'node') ?? '')

    expect(log).toHaveBeenCalledTimes(1)
    const line = log.mock.calls.flat().map(String).join(' ')
    expect(line).toContain('a listener of a grants change threw (other)')
    for (const forbidden of [ORIGIN, 'private-session', 'integration:', 'Render frame']) expect(line).not.toContain(forbidden)
  })

  it('names the kind of the listener that threw, in a fixed word, so the line says which watch failed and never which site', () => {
    const log = quiet()
    const emitter = createGrantsChangeEmitter()
    emitter.onChange(() => { throw new Error(`Render frame was disposed for ${ORIGIN}`) }, 'marks')
    emitter.onChange(() => { throw new Error(`Render frame was disposed for ${ORIGIN}`) }, 'router')

    emitter.emit(ORIGIN)

    expect(log.mock.calls.flat().map(String)).toEqual([
      '[broker] a listener of a grants change threw (marks); the change was still told to the others',
      '[broker] a listener of a grants change threw (router); the change was still told to the others'
    ])
  })

  it('tells each listener once even when several throw', () => {
    quiet()
    const emitter = createGrantsChangeEmitter()
    const asked: number[] = []
    emitter.onChange(() => { asked.push(1); throw new Error('first') })
    emitter.onChange(() => { asked.push(2); throw new Error('second') })
    emitter.onChange(() => { asked.push(3) })

    emitter.emit(ORIGIN)

    expect(asked).toEqual([1, 2, 3])
  })

  it('leaves broker.grant resolved once its grant holds, and the listeners after the thrower told', async () => {
    const log = quiet()
    const broker = createBroker(baseDeps())
    const heard: string[] = []
    broker.registerApp(APP, manifestWith({ net: { tcp: { connect: ['93.184.216.34:443'] } } }))
    broker.onGrantsChanged(() => { throw new Error('Render frame was disposed before WebFrameMain could be accessed') })
    broker.onGrantsChanged((origin) => { heard.push(origin) })

    const grant = await broker.grant(APP, 'tcp.connect', ['93.184.216.34:443'])

    expect(grant.capability).toBe('tcp.connect')
    expect((await broker.app.grants(APP)).map((held) => held.capability)).toEqual(['tcp.connect'])
    expect(heard).toEqual([APP])
    expect(log.mock.calls.flat().map(String).join(' ')).not.toContain(APP)
  })
})
