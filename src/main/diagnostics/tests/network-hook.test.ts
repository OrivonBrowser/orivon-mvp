import { afterEach, describe, expect, it } from 'vitest'
import { networkReadings, setNetworkReader } from '../network-hook.js'

afterEach(() => { setNetworkReader(() => []) })

describe('reading the nodes before the networks folder has filled the hook, or in a unit test', () => {
  it('finds none', () => {
    expect(networkReadings()).toEqual([])
  })
})

describe('reading the nodes once the networks folder has filled the hook', () => {
  it('gives what the reader says, as it is now', () => {
    let status = 'Asleep'
    setNetworkReader(() => [{ id: 'ipfs', status, tone: 'idle', on: true }])
    expect(networkReadings()).toEqual([{ id: 'ipfs', status: 'Asleep', tone: 'idle', on: true }])
    status = 'Not running'
    expect(networkReadings()[0]?.status).toBe('Not running')
  })

  it('never throws into the report that asked, which is still a report without it', () => {
    setNetworkReader(() => { throw new Error('the light client file is gone') })
    expect(networkReadings()).toEqual([])
  })
})
