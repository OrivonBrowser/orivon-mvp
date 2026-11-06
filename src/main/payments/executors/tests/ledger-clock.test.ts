// The ledger an executor makes for itself reads time on the monotonic clock the executor reads, which a step of the wall clock cannot move: a hold set in the
// executor's time would be seen as run out (or as never ending) by a ledger on any other, and a wall clock stepped forward would end every hold.
import { describe, expect, it, vi } from 'vitest'
import { createChannelExecutor } from '../facilitator-channel.js'
import { createDirectTransferExecutor } from '../direct-transfer.js'
import { createThorchainExecutor } from '../thorchain.js'
import { createUniswapExecutor } from '../uniswap.js'

const clocks = vi.hoisted(() => ({ made: [] as Array<(() => number) | undefined> }))

vi.mock('../nonce-ledger.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../nonce-ledger.js')>()
  return { ...real, createNonceLedger: (now?: () => number, after?: Parameters<typeof real.createNonceLedger>[1]) => { clocks.made.push(now); return real.createNonceLedger(now, after) } }
})

const NEVER = (): never => { throw new Error('no ports here') }
const now = (): number => 42
const monotonic = (): number => 7

describe('the ledger an executor makes when it is given none', () => {
  it.each([
    ['a direct transfer', () => createDirectTransferExecutor({ now, monotonic, testNetworks: () => false, receiptsProvable: () => true, portsFor: NEVER })],
    ['a swap on Uniswap', () => createUniswapExecutor({ now, monotonic, receiptsProvable: () => true, portsFor: NEVER })],
    ['a leg of an installed facilitator', () => createChannelExecutor({ now, monotonic, receiptsProvable: () => true, portsFor: NEVER, stepsOf: () => undefined, statusOf: async () => undefined }, 'facilitator')],
    ['a swap on THORChain', () => createThorchainExecutor({ now, monotonic, receiptsProvable: () => true, portsFor: NEVER })]
  ])('reads time on the monotonic clock of the executor of %s', (_name, make) => {
    clocks.made.length = 0
    make()
    expect(clocks.made).toHaveLength(1)
    expect(clocks.made[0]?.()).toBe(7)
  })
})
