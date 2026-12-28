// When an on-demand host sleeps: after the idle time its own spec carries, and never while it is answering a call.
import { describe, expect, it } from 'vitest'
import { IDLE_MS, SHORT_IDLE_MS } from '../../../integrations/lifetime.js'
import { IDLE, principalOf, rig, settle } from './lifetime-rig.js'
import type { Rig } from './lifetime-rig.js'

const after = async (made: Rig, ms: number): Promise<void> => {
  made.time.at += ms
  made.fire()
  await settle()
}

const started = async (options: Parameters<typeof rig>[0] = {}): Promise<Rig> => {
  const made = rig({ installed: ['quick', 'slow'], idleOf: { quick: SHORT_IDLE_MS }, noIdleMs: true, ...options })
  await made.manager.start(principalOf('quick'))
  await made.manager.start(principalOf('slow'))
  return made
}

describe('how long a host is kept', () => {
  it('sleeps a host with nothing to win back after one minute and the others after ten', async () => {
    const made = await started()
    await after(made, SHORT_IDLE_MS - 1)
    expect(made.pool.slept).toEqual([])
    await after(made, 1)
    expect(made.pool.slept).toEqual([principalOf('quick')])
    await after(made, IDLE_MS - SHORT_IDLE_MS)
    expect(made.pool.slept).toEqual([principalOf('quick'), principalOf('slow')])
  })

  it('takes the idle time it is given over every spec\'s own', async () => {
    const made = await started({ noIdleMs: false })
    await after(made, IDLE)
    expect(made.pool.slept).toEqual([principalOf('quick'), principalOf('slow')])
  })
})

describe('a host that is answering', () => {
  it('is not put to sleep however long the call takes, and is kept a whole idle time from the answer', async () => {
    const made = await started()
    const answered = made.calls.hold(principalOf('quick'))
    await after(made, SHORT_IDLE_MS)
    await after(made, SHORT_IDLE_MS * 30)
    expect(made.pool.slept).not.toContain(principalOf('quick'))
    answered()
    await after(made, SHORT_IDLE_MS - 1)
    expect(made.pool.slept).not.toContain(principalOf('quick'))
    await after(made, 1)
    expect(made.pool.slept).toContain(principalOf('quick'))
  })

  it('counts from the end of a call that ended just before the timer fired', async () => {
    const made = await started()
    const answered = made.calls.hold(principalOf('quick'))
    made.time.at += SHORT_IDLE_MS - 1
    answered()
    await after(made, 1)
    expect(made.pool.slept).not.toContain(principalOf('quick'))
  })

  it('is told apart by route: a call an instance answers does not keep the own host', async () => {
    const made = await started()
    made.calls.hold(principalOf('quick'), 'nym')
    await after(made, SHORT_IDLE_MS)
    expect(made.pool.slept).toContain(principalOf('quick'))
  })
})
