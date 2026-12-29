// The root a client left running is started again from: the one it began with while that is young enough, else a newer one.
import { describe, expect, it } from 'vitest'
import mainnetShipped from '../mainnet-checkpoint.json'
import { MAINNET_GENESIS_SECONDS, MAX_CHECKPOINT_AGE_SECONDS, SECONDS_PER_SLOT } from '../checkpoint.js'
import { checkpointsOf, storedCheckpoints } from '../checkpoints.js'
import type { Checkpoints } from '../checkpoints.js'
import { NoRecentCheckpoint } from '../light-client/helios-errors.js'

const SHIPPED = mainnetShipped as { root: string, timestamp: number }
const FETCHED = `0x${'c'.repeat(64)}`
const NOTED = `0x${'d'.repeat(64)}`
const HOUR = 3600

/** Mainnet's checkpoints on a clock the test moves, with beacon servers that agree on `FETCHED` ten minutes before it, or that all fail. */
function running (answers = true): { checkpoints: Checkpoints, clock: { seconds: number }, asked: string[] } {
  const values = new Map<string, string>()
  const clock = { seconds: SHIPPED.timestamp + HOUR }
  const asked: string[] = []
  const fetch = async (url: string): Promise<Response> => {
    asked.push(url)
    if (!answers) return new Response('{}', { status: 500 })
    const slot = Math.floor((clock.seconds - 600 - MAINNET_GENESIS_SECONDS) / SECONDS_PER_SLOT)
    const first = String(slot - slot % 32)
    const body = url.endsWith('/root')
      ? { data: { root: FETCHED } }
      : url.includes('/bootstrap/')
        ? { data: { header: { beacon: { slot: first } } } }
        : { execution_optimistic: false, finalized: true, data: { root: FETCHED, canonical: true, header: { message: { slot: first } } } }
    return new Response(JSON.stringify(body), { status: 200 })
  }
  const store = storedCheckpoints({ getItem: (key) => values.get(key) ?? null, setItem: (key, value) => { values.set(key, value) } })
  return { checkpoints: checkpointsOf({ network: 'mainnet', fetch, store, now: () => clock.seconds * 1000 }), clock, asked }
}

describe('the root of a retry', () => {
  it('stays the one the client began with while that is young enough, and asks nobody', async () => {
    const { checkpoints, clock, asked } = running()
    expect(await checkpoints.start()).toBe(SHIPPED.root)
    clock.seconds = SHIPPED.timestamp + MAX_CHECKPOINT_AGE_SECONDS - HOUR
    expect(await checkpoints.retry()).toBeUndefined()
    expect(asked).toEqual([])
  })

  it('is fetched once the one it began with is past its age', async () => {
    const { checkpoints, clock } = running()
    await checkpoints.start()
    clock.seconds = SHIPPED.timestamp + MAX_CHECKPOINT_AGE_SECONDS + HOUR
    expect(await checkpoints.retry()).toBe(FETCHED)
    expect(await checkpoints.retry()).toBe(FETCHED)
  })

  it('is the newer one the running client reported, when that is young enough', async () => {
    const { checkpoints, clock, asked } = running()
    await checkpoints.start()
    clock.seconds = SHIPPED.timestamp + MAX_CHECKPOINT_AGE_SECONDS + HOUR
    checkpoints.note(NOTED, clock.seconds - HOUR)
    expect(await checkpoints.retry()).toBe(NOTED)
    expect(asked).toEqual([])
  })
  it.each([['', false], [', also when the consensus server had no bootstrap for it', true]])('is none at all when the one it began with is past its age and no newer one can be had%s', async (_, refused) => {
    const { checkpoints, clock } = running(false)
    await checkpoints.start()
    clock.seconds = SHIPPED.timestamp + MAX_CHECKPOINT_AGE_SECONDS + HOUR
    if (refused) checkpoints.bootstrapMissing()
    await expect(checkpoints.retry()).rejects.toThrow(NoRecentCheckpoint)
  })
})
