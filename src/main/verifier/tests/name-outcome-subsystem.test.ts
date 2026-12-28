// What registers the verifier host's answer for the fronts: nothing is answered before the subsystem starts or after it ends, and once it has started a
// question reaches `askOutcome` of the verifier subsystem with the route and the signal the front gave. A name a front carries outside the verifier is kept as
// shown by its own URL for as long as the subsystem runs.

import { afterEach, describe, expect, it, vi } from 'vitest'
import { askNameOutcome, setNameOutcomeAsker } from '../name-outcome-asker.js'
import { NAME_ROUTER } from '../../../protocols/name-router.js'
import { nameOutcomeSubsystem } from '../name-outcome-subsystem.js'

const { asked, recorded } = vi.hoisted(() => ({
  asked: vi.fn(async (_host: string, _route: string | undefined, _signal?: AbortSignal) => ({ kind: 'content' as const })),
  recorded: vi.fn((_name: string, _scheme: string) => false)
}))
vi.mock('../verifier-subsystem.js', () => ({ askOutcome: asked, verifierStore: () => ({ recordNameScheme: recorded }) }))

afterEach(async () => { await nameOutcomeSubsystem.beforeQuit?.(); setNameOutcomeAsker(undefined); asked.mockClear(); recorded.mockClear() })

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

  it('keeps a name a front carried to an address or the engine as shown by its own URL, and nothing for one the verifier served, while it runs', async () => {
    await nameOutcomeSubsystem.afterReady?.({} as never)
    NAME_ROUTER.record('addr.eth', 'address', undefined)
    NAME_ROUTER.record('engine.eth', 'engine', undefined)
    NAME_ROUTER.record('page.eth', 'content', undefined)
    expect(recorded.mock.calls).toEqual([['addr.eth', 'https'], ['engine.eth', 'https']])
    await nameOutcomeSubsystem.beforeQuit?.()
    NAME_ROUTER.record('late.eth', 'address', undefined)
    expect(recorded).toHaveBeenCalledTimes(2)
  })
})
