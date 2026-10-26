import { describe, expect, it, vi } from 'vitest'
import { deleteSiteData } from '../delete-site-data.js'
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
