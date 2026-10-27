import { describe, expect, it, vi } from 'vitest'
import { LoadChoicesStore } from '../../verifier/load-choices.js'
import { confirmedGrantsStep, deleteSiteData, loadChoicesStep } from '../delete-site-data.js'
import type { DeleteStep } from '../delete-site-data.js'

const ORIGIN = 'https://site.example'

function recorder (): { steps: DeleteStep[], ran: string[], step: (name: string, run?: () => Promise<void> | void) => DeleteStep } {
  const ran: string[] = []
  return {
    steps: [],
    ran,
    step: (name, run) => ({ name, run: async (origin) => { ran.push(`${name}:${origin}`); await run?.() } })
  }
}

describe('deleteSiteData', () => {
  it('runs every step in order on the origin and reports success', async () => {
    const { ran, step } = recorder()
    const report = await deleteSiteData({ refusals: [], steps: [step('one'), step('two'), step('three')] }, ORIGIN)
    expect(report).toEqual({ ok: true, failed: [] })
    expect(ran).toEqual([`one:${ORIGIN}`, `two:${ORIGIN}`, `three:${ORIGIN}`])
  })

  it('names a failing step and still runs the others', async () => {
    const { ran, step } = recorder()
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const report = await deleteSiteData({ refusals: [], steps: [step('one'), step('two', () => { throw new Error('disk') }), step('three')] }, ORIGIN)
    error.mockRestore()
    expect(report).toEqual({ ok: false, failed: ['two'] })
    expect(ran).toEqual([`one:${ORIGIN}`, `two:${ORIGIN}`, `three:${ORIGIN}`])
  })

  it('names every failing step, a rejected promise included', async () => {
    const { step } = recorder()
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const report = await deleteSiteData({ refusals: [], steps: [step('one', async () => { throw new Error('a') }), step('two'), step('three', () => { throw new Error('b') })] }, ORIGIN)
    error.mockRestore()
    expect(report).toEqual({ ok: false, failed: ['one', 'three'] })
  })

  it('runs a step added to the list after the others, in its place', async () => {
    const { ran, step } = recorder()
    const base = [step('one'), step('two')]
    await deleteSiteData({ refusals: [], steps: [...base.slice(0, 1), step('added'), ...base.slice(1)] }, ORIGIN)
    expect(ran).toEqual([`one:${ORIGIN}`, `added:${ORIGIN}`, `two:${ORIGIN}`])
  })

  it('stops before any step when a refusal gives a reason, and says it', async () => {
    const { ran, step } = recorder()
    const report = await deleteSiteData({ refusals: [() => null, () => 'open'], steps: [step('one'), step('two')] }, ORIGIN)
    expect(report).toEqual({ ok: false, failed: [], refused: 'open' })
    expect(ran).toEqual([])
  })

  it('waits for a refusal that answers later, and an added refusal stops every step', async () => {
    const { ran, step } = recorder()
    const added = vi.fn(async () => await Promise.resolve('copying'))
    const report = await deleteSiteData({ refusals: [() => null, added], steps: [step('one')] }, ORIGIN)
    expect(report).toEqual({ ok: false, failed: [], refused: 'copying' })
    expect(added).toHaveBeenCalledWith(ORIGIN)
    expect(ran).toEqual([])
  })

  it('does not ask the later refusals once one has refused', async () => {
    const later = vi.fn(() => null)
    await deleteSiteData({ refusals: [() => 'open', later], steps: [] }, ORIGIN)
    expect(later).not.toHaveBeenCalled()
  })
})

describe('the step that forgets where a site loads from', () => {
  it("forgets the site's choice, and no other site's", async () => {
    const choices = new LoadChoicesStore(null)
    choices.setFrom(ORIGIN, 'swarm-node')
    choices.setCrossCheck(ORIGIN, true)
    choices.setFrom('https://other.example', 'https')
    const report = await deleteSiteData({ refusals: [], steps: [loadChoicesStep((origin) => { choices.forget(origin) })] }, ORIGIN)
    expect(report).toEqual({ ok: true, failed: [] })
    expect(choices.get(ORIGIN)).toEqual({ crossCheck: false })
    expect(choices.get('https://other.example').from).toBe('https')
  })

  it('is named in the report when it fails, and the steps after it still run', async () => {
    const { ran, step } = recorder()
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const report = await deleteSiteData({ refusals: [], steps: [loadChoicesStep(() => { throw new Error('read-only profile') }), step('after')] }, ORIGIN)
    error.mockRestore()
    expect(report).toEqual({ ok: false, failed: [loadChoicesStep(() => {}).name] })
    expect(ran).toEqual([`after:${ORIGIN}`])
  })

  it('is refused with the rest when the site is in use, and forgets nothing', async () => {
    const choices = new LoadChoicesStore(null)
    choices.setFrom(ORIGIN, 'swarm-node')
    const report = await deleteSiteData({ refusals: [() => 'a tab of this site is open'], steps: [loadChoicesStep((origin) => { choices.forget(origin) })] }, ORIGIN)
    expect(report.ok).toBe(false)
    expect(choices.get(ORIGIN).from).toBe('swarm-node')
  })
})

describe('the step that forgets the grants a site confirmed for loading from its server', () => {
  const KEY = 'https.connect:["*"]'
  const stepsFor = (choices: LoadChoicesStore): DeleteStep[] => [
    loadChoicesStep((origin) => { choices.forget(origin) }),
    confirmedGrantsStep((origin) => { choices.forgetConfirmedGrants(origin) })
  ]

  it('leaves the site no confirmed grant, and no other site loses one', async () => {
    const choices = new LoadChoicesStore(null)
    choices.setFrom(ORIGIN, 'swarm-node')
    choices.confirmGrants(ORIGIN, [KEY])
    choices.confirmGrants('https://other.example', [KEY])
    const report = await deleteSiteData({ refusals: [], steps: stepsFor(choices) }, ORIGIN)
    expect(report).toEqual({ ok: true, failed: [] })
    expect(choices.get(ORIGIN)).toEqual({ crossCheck: false })
    expect(choices.confirmedGrants(ORIGIN)).toEqual([])
    expect(choices.confirmedGrants('https://other.example')).toEqual([KEY])
  })

  it('forgets the grants of a site that chose no source', async () => {
    const choices = new LoadChoicesStore(null)
    choices.confirmGrants(ORIGIN, [KEY])
    await deleteSiteData({ refusals: [], steps: stepsFor(choices) }, ORIGIN)
    expect(choices.confirmedGrants(ORIGIN)).toEqual([])
  })

  it('is its own step, named apart from the choice of where the site loads from', () => {
    expect(confirmedGrantsStep(() => {}).name).not.toBe(loadChoicesStep(() => {}).name)
  })

  it('is named in the report when it fails, and the steps around it still run', async () => {
    const { ran, step } = recorder()
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const report = await deleteSiteData({ refusals: [], steps: [step('before'), confirmedGrantsStep(() => { throw new Error('read-only profile') }), step('after')] }, ORIGIN)
    error.mockRestore()
    expect(report).toEqual({ ok: false, failed: [confirmedGrantsStep(() => {}).name] })
    expect(ran).toEqual([`before:${ORIGIN}`, `after:${ORIGIN}`])
  })

  it('names the choice step alone when only that one fails, and still forgets the grants', async () => {
    const choices = new LoadChoicesStore(null)
    choices.confirmGrants(ORIGIN, [KEY])
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const report = await deleteSiteData({ refusals: [], steps: [loadChoicesStep(() => { throw new Error('read-only profile') }), confirmedGrantsStep((origin) => { choices.forgetConfirmedGrants(origin) })] }, ORIGIN)
    error.mockRestore()
    expect(report).toEqual({ ok: false, failed: [loadChoicesStep(() => {}).name] })
    expect(choices.confirmedGrants(ORIGIN)).toEqual([])
  })

  it('is refused with the rest when the site is in use, and forgets nothing', async () => {
    const choices = new LoadChoicesStore(null)
    choices.confirmGrants(ORIGIN, [KEY])
    const report = await deleteSiteData({ refusals: [() => 'a tab of this site is open'], steps: stepsFor(choices) }, ORIGIN)
    expect(report.ok).toBe(false)
    expect(choices.confirmedGrants(ORIGIN)).toEqual([KEY])
  })
})
