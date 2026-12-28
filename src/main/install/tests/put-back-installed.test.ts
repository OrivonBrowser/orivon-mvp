import { describe, expect, it, vi } from 'vitest'
import type { Principal } from '../../../broker/policy/principal.js'
import { acquire, principalOf, setup, specOf } from '../../integration-host/tests/host-pool-rig.js'
import { putBackInstalled } from '../put-back-installed.js'

describe('a host asked for while the installed integrations are put back', () => {
  it('is never started for an integration a rule of this version stops, and starts for any other once it is back', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { pool, forks } = setup()
    const refused = new Set<Principal>()
    // Its code has no definition here, which the recheck at a start stops for the run.
    const row = { id: 'stopped', principal: principalOf('stopped'), builtIn: false, declaration: { type: 'network-node', id: 'stopped', name: 'Stopped', codes: ['GONE_0_1@gone.example'] } }
    const registerApp = vi.fn(async () => {})
    let release: () => void = () => {}
    const before = new Promise<void>((resolve) => { release = resolve })
    const putting = before.then(async () => {
      await putBackInstalled({
        integrations: { privateSession: false, entries: () => [row], grants: { list: () => [], get: () => ({ uses: [] }) } } as never,
        bundles: { settle: async () => {}, readFile: async () => undefined },
        standards: { view: { lookup: () => null }, registry: { onChange: () => () => {}, whenFree: (run: () => void) => { run() } } } as never,
        broker: { registerApp, use: {} } as never,
        hosts: () => ({ refuseStarts: (principal) => { refused.add(principal) }, end: async () => {} }),
        say: () => {}
      })
    })
    pool.holdStarts(putting, 'the installed integrations to be put back')

    const stopped = pool.acquire(principalOf('stopped'), () => refused.has(principalOf('stopped')) ? null : specOf('stopped'))
    const other = acquire(pool, 'other')
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(forks.fork).not.toHaveBeenCalled()
    release()

    expect(await stopped).toMatchObject({ ok: false, reason: 'unknown' })
    expect((await other).ok).toBe(true)
    expect(forks.fork).toHaveBeenCalledTimes(1)
    expect(registerApp).not.toHaveBeenCalled()
    vi.restoreAllMocks()
  })
})
