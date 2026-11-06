import { afterEach, describe, expect, it } from 'vitest'
import { setSwarmNodeReader, swarmNodeReading } from '../swarm-node-hook.js'

afterEach(() => { setSwarmNodeReader(() => ({ chainConfigured: false, key: 'unused', chainCalls: {} })) })

describe('reading the Swarm node before the verifier folder has filled the hook, or in a unit test', () => {
  it('finds no chain, no key in use and no calls', () => {
    expect(swarmNodeReading()).toEqual({ chainConfigured: false, key: 'unused', chainCalls: {} })
  })
})

describe('reading the Swarm node once the verifier folder has filled the hook', () => {
  it('gives what the reader says, as it is now', () => {
    let key: 'kept' | 'session' = 'session'
    setSwarmNodeReader(() => ({ chainConfigured: true, key, chainCalls: {} }))
    expect(swarmNodeReading().key).toBe('session')
    key = 'kept'
    expect(swarmNodeReading()).toEqual({ chainConfigured: true, key: 'kept', chainCalls: {} })
  })

  it('never throws into the report that asked, which is still a report without it', () => {
    setSwarmNodeReader(() => { throw new Error('the seal is gone') })
    expect(swarmNodeReading()).toEqual({ chainConfigured: false, key: 'unused', chainCalls: {} })
  })
})
