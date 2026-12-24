import { describe, expect, it, vi } from 'vitest'
import type { SetupHost } from '../first-visit.js'
import { grantsOf, harness, run, settled } from './first-visit.test-helpers.js'

type Confirm = NonNullable<Awaited<ReturnType<NonNullable<SetupHost['uncheckedPage']>>>>

describe('the grants of a first question put on a page nothing checked', () => {
  it('are confirmed once they are made and before the tab is sent into the app, for what was switched on alone', async () => {
    const h = harness()
    const confirm = vi.fn<Confirm>(async () => { h.events.push(`confirm:${(await grantsOf(h)).join()}`) })
    h.host.uncheckedPage = async () => { h.events.push('page-read'); return confirm }
    await settled(await run(h))
    expect(confirm).toHaveBeenCalledExactlyOnceWith({ capabilities: ['fs'], codes: [] })
    const order = ['page-read', 'serve-live', 'confirm:fs', 'enter'].map((event) => h.events.indexOf(event))
    expect(order, h.events.join(' ')).toEqual([...order].sort((a, b) => a - b))
    expect(order).not.toContain(-1)
  })

  it('are left to be asked about again when the page was not one of those, and the app is let in the same', async () => {
    const h = harness()
    h.host.uncheckedPage = async () => undefined
    expect((await run(h)).outcome).toBe('entered')
    expect(await grantsOf(h)).toEqual(['fs'])
  })

  it('never keep the app out when the page cannot be read or the confirmation fails', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    for (const page of [async () => { throw new Error('no host') }, async () => async () => { throw new Error('no disk') }] as Array<NonNullable<SetupHost['uncheckedPage']>>) {
      const h = harness()
      h.host.uncheckedPage = page
      expect((await run(h)).outcome).toBe('entered')
      expect(await grantsOf(h)).toEqual(['fs'])
    }
    expect(error).toHaveBeenCalledTimes(2)
    error.mockRestore()
  })

  it('are none after a refusal or a dismissal: how the page was served is not even read', async () => {
    for (const answer of [false, 'dismissed'] as const) {
      const h = harness({ answer })
      const page = vi.fn(async () => undefined)
      h.host.uncheckedPage = page
      await run(h)
      expect(page).not.toHaveBeenCalled()
    }
  })
})
