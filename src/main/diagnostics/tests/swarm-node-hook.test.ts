import { afterEach, describe, expect, it } from 'vitest'
import { setSwarmNodeReader, swarmNodeReading } from '../swarm-node-hook.js'

afterEach(() => { setSwarmNodeReader(() => ({ chainConfigured: false, key: 'unused', plainLeft: false, chainCalls: {}, broadcasts: { allowed: 0, refused: {} }, storage: { purchases: {}, batch: 'none' } })) })

describe('reading the Swarm node before the verifier folder has filled the hook, or in a unit test', () => {
  it('finds no chain, no key in use and no calls', () => {
    expect(swarmNodeReading()).toEqual({ chainConfigured: false, key: 'unused', plainLeft: false, chainCalls: {}, broadcasts: { allowed: 0, refused: {} }, storage: { purchases: {}, batch: 'none' } })
  })
})

describe('reading the Swarm node once the verifier folder has filled the hook', () => {
  it('gives what the reader says, as it is now', () => {
    let key: 'kept' | 'session' = 'session'
    setSwarmNodeReader(() => ({ chainConfigured: true, key, plainLeft: key === 'session', chainCalls: {}, broadcasts: { allowed: 0, refused: {} }, storage: { purchases: {}, batch: 'none' } }))
    expect(swarmNodeReading()).toMatchObject({ key: 'session', plainLeft: true })
    key = 'kept'
    expect(swarmNodeReading()).toEqual({ chainConfigured: true, key: 'kept', plainLeft: false, chainCalls: {}, broadcasts: { allowed: 0, refused: {} }, storage: { purchases: {}, batch: 'none' } })
  })

  it('never throws into the report that asked, which is still a report without it', () => {
    setSwarmNodeReader(() => { throw new Error('the seal is gone') })
    expect(swarmNodeReading()).toEqual({ chainConfigured: false, key: 'unused', plainLeft: false, chainCalls: {}, broadcasts: { allowed: 0, refused: {} }, storage: { purchases: {}, batch: 'none' } })
  })
})
