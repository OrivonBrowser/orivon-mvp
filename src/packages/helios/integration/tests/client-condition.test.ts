import { describe, expect, it } from 'vitest'
import type { LightClientState } from '../light-client/protocol.js'
import { olderHeadReason } from '../light-client/helios-errors.js'
import { CLIENT_CONDITION, createClientCondition } from '../client-condition.js'

const failed = (reason: string): LightClientState => ({ state: 'failed', reason, retryAt: Date.now() + 5_000 })
const synced: LightClientState = { state: 'synced', block: 1, at: 0 }

function rig () {
  const said: Array<string | undefined> = []
  const clientOf = createClientCondition((words) => { said.push(words) })
  return { said, clientOf }
}

describe('what the page says of its light clients', () => {
  it('names one matter for all of them, so the page holds one of the integration\'s four ids for its clients', () => {
    expect(CLIENT_CONDITION).toMatch(/^[a-z][a-z0-9-]{0,31}$/)
  })

  it('says nothing while no client has failed, however it starts and syncs', () => {
    const { said, clientOf } = rig()
    const ethereum = clientOf('mainnet')
    for (const state of [{ state: 'starting' }, { state: 'syncing', since: 1 }, synced, { state: 'off' }] as LightClientState[]) ethereum(state)
    expect(said).toEqual([])
  })

  it('says why a client failed, once, however often it fails the same way, and says nothing is wrong when it has synced', () => {
    const { said, clientOf } = rig()
    const ethereum = clientOf('mainnet')
    ethereum({ state: 'starting' })
    ethereum(failed('no server answered'))
    // Each try of the client begins with `syncing` and may fail the same way: the row keeps failing between them.
    ethereum({ state: 'syncing', since: 1 })
    ethereum(failed('no server answered'))
    ethereum(failed('no server answered'))
    expect(said).toEqual(['it could not start: no server answered'])
    ethereum(synced)
    expect(said).toEqual(['it could not start: no server answered', undefined])
  })

  it('says the new reason when a client fails in another way, and clears when it is given back', () => {
    const { said, clientOf } = rig()
    const ethereum = clientOf('mainnet')
    ethereum(failed('the clock is behind'))
    ethereum(failed('no server answered'))
    ethereum({ state: 'off' })
    expect(said).toEqual(['it could not start: the clock is behind', 'it could not start: no server answered', undefined])
  })

  it('says how old the block names are read from is, in words a row shows whole, a failure first, and nothing once the first server is back or the client syncs again', () => {
    const { said, clientOf } = rig()
    const ethereum = clientOf('mainnet')
    const sepolia = clientOf('sepolia')
    const older = (olderHeadMinutes: number): LightClientState => ({ state: 'synced', block: 1, at: 0, olderHeadMinutes })
    ethereum(older(15))
    expect(said).toEqual(['it reads names from a block 15 minutes old: the first beacon server fails'])
    expect(said[0]!.length).toBeLessThanOrEqual(80)
    sepolia(failed('no checkpoint'))
    expect(said[1]).toBe('its Sepolia client could not start: no checkpoint')
    sepolia(synced)
    expect(said[2]).toBe(said[0])
    ethereum({ state: 'syncing', since: 1 })
    expect(said[3]).toBeUndefined()
    ethereum(older(1))
    expect(said[4]).toBe('it reads names from a block 1 minute old: the first beacon server fails')
    ethereum(synced)
    expect(said[5]).toBeUndefined()
  })

  it('shows the whole reason of a block past the limit', () => {
    const { said, clientOf } = rig()
    clientOf('mainnet')(failed(olderHeadReason(1000)))
    expect(said).toEqual(["it could not start: the servers' newest block is 1000 minutes old, more than 15"])
    expect(said[0]!.length).toBeLessThanOrEqual(80)
  })

  it('says a test network\'s failure by its name, and Ethereum\'s first when both failed, and is clear only when neither is wrong', () => {
    const { said, clientOf } = rig()
    const ethereum = clientOf('mainnet')
    const sepolia = clientOf('sepolia')
    sepolia(failed('no checkpoint'))
    expect(said).toEqual(['its Sepolia client could not start: no checkpoint'])
    ethereum(failed('no server answered'))
    expect(said[1]).toBe('it could not start: no server answered')
    ethereum(synced)
    expect(said[2]).toBe('its Sepolia client could not start: no checkpoint')
    sepolia(synced)
    expect(said).toHaveLength(4)
    expect(said[3]).toBeUndefined()
  })
})
