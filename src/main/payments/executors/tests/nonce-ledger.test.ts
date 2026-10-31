import { describe, expect, it } from 'vitest'
import { createNonceLedger } from '../nonce-ledger.js'

const later = async (ms: number): Promise<void> => { await new Promise((resolve) => setTimeout(resolve, ms)) }

describe('the nonce ledger', () => {
  it('runs the work of one key one at a time, in the order it was asked', async () => {
    const ledger = createNonceLedger()
    const log: string[] = []
    const run = async (name: string, ms: number) => await ledger.exclusive('1:0xa', async (floor) => {
      log.push(`start ${name} ${String(floor)}`)
      await later(ms)
      ledger.take('1:0xa', floor)
      log.push(`end ${name}`)
      return floor
    })
    expect(await Promise.all([run('a', 20), run('b', 1), run('c', 1)])).toEqual([0, 1, 2])
    expect(log).toEqual(['start a 0', 'end a', 'start b 1', 'end b', 'start c 2', 'end c'])
  })

  it('lets two keys run side by side', async () => {
    const ledger = createNonceLedger()
    let inside = 0
    let most = 0
    const run = async (key: string) => await ledger.exclusive(key, async () => { inside += 1; most = Math.max(most, inside); await later(5); inside -= 1 })
    await Promise.all([run('1:0xa'), run('1:0xb'), run('11155111:0xa')])
    expect(most).toBe(3)
  })

  it('does not hold a key behind work that threw, and does not take a nonce for it', async () => {
    const ledger = createNonceLedger()
    await expect(ledger.exclusive('k', async () => { throw new Error('declined') })).rejects.toThrow('declined')
    expect(await ledger.exclusive('k', async (floor) => floor)).toBe(0)
  })

  it('keeps the highest nonce taken and forgets the oldest key when it is full', async () => {
    const ledger = createNonceLedger()
    ledger.take('k', 9)
    ledger.take('k', 3)
    expect(await ledger.exclusive('k', async (floor) => floor)).toBe(10)
    for (let at = 0; at < 300; at += 1) ledger.take(`other-${String(at)}`, 1)
    expect(await ledger.exclusive('k', async (floor) => floor)).toBe(0)
  })

  it('gives a nonce back only while it is the last one taken', async () => {
    const ledger = createNonceLedger()
    ledger.take('k', 5)
    ledger.take('k', 6)
    ledger.release('k', 5)
    expect(await ledger.exclusive('k', async (floor) => floor)).toBe(7)
    ledger.release('k', 6)
    expect(await ledger.exclusive('k', async (floor) => floor)).toBe(6)
  })
})
