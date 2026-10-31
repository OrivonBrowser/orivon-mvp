import { describe, expect, it } from 'vitest'
import { createGrantsChangeEmitter, forwardCodeGrantChanges } from '../grant-events.js'
import { CodeGrantLedger } from '../code-grant-ledger.js'
import { integrationPrincipal } from '../../policy/principal.js'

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
