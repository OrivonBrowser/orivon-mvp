import { afterEach, describe, expect, it } from 'vitest'
import { loadReadings, setLoadReader } from '../load-hook.js'

afterEach(() => { setLoadReader(() => []) })

describe('reading the loads before the verifier has filled the hook, or in a unit test', () => {
  it('finds none', () => {
    expect(loadReadings()).toEqual([])
  })
})

describe('reading the loads once the verifier has filled the hook', () => {
  it('gives what the reader says, as it is now', () => {
    let outcome: 'loaded' | 'failed' = 'failed'
    setLoadReader(() => [{ namespace: '.eth', outcome, ms: 900, steps: [{ stage: 'name', by: 'ENS', state: 'failed', ms: 900 }] }])
    expect(loadReadings()[0]?.outcome).toBe('failed')
    outcome = 'loaded'
    expect(loadReadings()[0]?.outcome).toBe('loaded')
  })

  it('never throws into the report that asked, which is still a report without it', () => {
    setLoadReader(() => { throw new Error('the store is gone') })
    expect(loadReadings()).toEqual([])
  })
})
