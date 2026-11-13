// What registers the verifier host's answer for the fronts: nothing is answered before the subsystem starts or after it ends, and once it has started a
// question reaches `askOutcome` of the verifier subsystem with the route and the signal the front gave.

import { afterEach, describe, expect, it, vi } from 'vitest'
import { askNameOutcome, setNameOutcomeAsker } from '../name-outcome-asker.js'
import { nameOutcomeSubsystem } from '../name-outcome-subsystem.js'

const { asked } = vi.hoisted(() => ({ asked: vi.fn(async (_host: string, _route: string | undefined, _signal?: AbortSignal) => ({ kind: 'content' as const })) }))
vi.mock('../verifier-subsystem.js', () => ({ askOutcome: asked }))

afterEach(() => { setNameOutcomeAsker(undefined); asked.mockClear() })

describe('the subsystem that connects the fronts to the verifier host', () => {
  it('leaves every question refused until it starts', async () => {
    await expect(askNameOutcome('shop.orv', undefined, new AbortController().signal)).rejects.toThrow()
    expect(asked).not.toHaveBeenCalled()
  })

  it('hands every question to the verifier subsystem once it has started, with the route and the signal asked with', async () => {
    await nameOutcomeSubsystem.afterReady?.({} as never)
    const signal = new AbortController().signal
    expect(await askNameOutcome('shop.orv', 'nym', signal)).toEqual({ kind: 'content' })
    expect(asked).toHaveBeenCalledOnce()
    expect(asked.mock.calls[0]?.[0]).toBe('shop.orv')
    expect(asked.mock.calls[0]?.[1]).toBe('nym')
    expect(asked.mock.calls[0]?.[2]?.aborted).toBe(false)
  })

  it('passes on the refusal of a host that is down or restarting, and answers nothing in its place', async () => {
    asked.mockRejectedValueOnce(new Error('the verifier host is not running'))
    await nameOutcomeSubsystem.afterReady?.({} as never)
    await expect(askNameOutcome('shop.orv', undefined, new AbortController().signal)).rejects.toThrow('not running')
  })

  it('refuses again once the browser quits', async () => {
    await nameOutcomeSubsystem.afterReady?.({} as never)
    await nameOutcomeSubsystem.beforeQuit?.()
    await expect(askNameOutcome('shop.orv', undefined, new AbortController().signal)).rejects.toThrow()
  })
})
