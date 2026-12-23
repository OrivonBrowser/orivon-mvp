import { IDBFactory } from 'fake-indexeddb'
import { describe, expect, it } from 'vitest'
import { NO_CODE_COUNTS, idbCountStorage, openCodeCounter, readCounts } from '../counts.js'

describe('the counts of calls of codes and plans', () => {
  it('start at nothing for every code the agent has tools for', () => {
    expect(Object.keys(NO_CODE_COUNTS.calls)).toEqual(['WEB_FETCH_0_1', 'NAMES_0_2', 'IPFS_0_2', 'SWARM_0_4'])
    expect(NO_CODE_COUNTS.calls['IPFS_0_2']).toEqual({ ok: 0, invalid: 0, denied: 0, failed: 0, declined: 0 })
    expect(NO_CODE_COUNTS.plans).toEqual({ allowed: 0, declined: 0, failed: 0 })
  })

  it('count a call by its code and how it ended, and a plan by how it ended', async () => {
    const counter = await openCodeCounter(idbCountStorage(new IDBFactory()))
    counter.call('IPFS_0_2', 'ok')
    counter.call('IPFS_0_2', 'ok')
    counter.call('IPFS_0_2', 'denied')
    counter.call('IPFS_0_2', 'declined')
    counter.call('IPFS_0_2', 'declined')
    counter.call('WEB_FETCH_0_1', 'invalid')
    counter.plan('declined')
    expect(counter.usage().calls['IPFS_0_2']).toEqual({ ok: 2, invalid: 0, denied: 1, failed: 0, declined: 2 })
    expect(counter.usage().calls['WEB_FETCH_0_1']).toMatchObject({ invalid: 1 })
    expect(counter.usage().plans).toEqual({ allowed: 0, declined: 1, failed: 0 })
  })

  it('leave out a code the agent has no tool for', async () => {
    const counter = await openCodeCounter(idbCountStorage(new IDBFactory()))
    counter.call('ETH_NET_0_1', 'ok')
    expect(Object.keys(counter.usage().calls)).not.toContain('ETH_NET_0_1')
  })

  it('are kept across a restart', async () => {
    const factory = new IDBFactory()
    const first = await openCodeCounter(idbCountStorage(factory))
    first.call('NAMES_0_2', 'failed')
    first.plan('allowed')
    await first.kept()
    const second = await openCodeCounter(idbCountStorage(factory))
    expect(second.usage().calls['NAMES_0_2']).toMatchObject({ failed: 1 })
    expect(second.usage().plans.allowed).toBe(1)
  })

  it('tell a listener after each count', async () => {
    const counter = await openCodeCounter(idbCountStorage(new IDBFactory()))
    let told = 0
    const stop = counter.onChange(() => { told++ })
    counter.call('IPFS_0_2', 'ok')
    stop()
    counter.call('IPFS_0_2', 'ok')
    expect(told).toBe(1)
  })

  it('read only whole numbers of known codes and outcomes from what was stored', () => {
    const read = readCounts({ calls: { IPFS_0_2: { ok: 3, denied: -1, failed: 1.5, invalid: 'x', declined: 4, extra: 9 }, MADE_UP_0_1: { ok: 1 } }, plans: { allowed: 2, other: 5 } })
    expect(read.calls['IPFS_0_2']).toEqual({ ok: 3, invalid: 0, denied: 0, failed: 0, declined: 4 })
    expect(Object.keys(read.calls)).not.toContain('MADE_UP_0_1')
    expect(read.plans).toEqual({ allowed: 2, declined: 0, failed: 0 })
    expect(readCounts('garbage')).toEqual(NO_CODE_COUNTS)
  })
})
