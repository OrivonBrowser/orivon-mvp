import { describe, expect, it } from 'vitest'
import { asked, SITE, setup, swapper } from './ask-payment-rig.js'
import type { Opened, PreparedRef } from './ask-payment-rig.js'

/** The custodial facilitator leads the person's order and is cheaper, so only the number of rules a route breaks can put the other first. */
const custodialFirst = (prepared: PreparedRef) => [
  swapper({ id: 'dex-b', custodial: true, fee: 100_000_000_000_000n }, prepared),
  swapper({ id: 'dex-a', custodial: false, fee: 400_000_000_000_000n }, prepared)
]

describe('the rules a payment sheet sets aside once', () => {
  it('are the rules of the route that breaks the fewest: a rule it cannot read, not the custodial rule beside it', async () => {
    const made = setup({ rules: { ethereum: [{ kind: 'never-custodial' }, { kind: 'unread' }] }, only: custodialFirst })
    const { result } = await asked(made)
    const control = (made.opens[0] as Opened).payment
    const before = made.bodyOf()
    expect(before.routes.map((row) => row.broken)).toEqual([expect.stringContaining('a rule this version cannot read'), expect.stringContaining('never custodial')])
    expect(before.routes[1]?.broken).toContain('a rule this version cannot read')
    expect(control.waive()).toBe(true)
    expect(made.logs).toEqual([`[pay] ${SITE} is paid with a rule set aside once: unread`])
    const after = control.frame().body
    expect(after.setAside).toBe('a rule this version cannot read')
    const custodial = after.routes.find((row) => row.broken !== undefined)
    expect(custodial?.broken).toContain('never custodial')
    expect(control.select(custodial?.id as string)).toBe(false)
    expect(control.payable(custodial?.id as string)).toBe(false)
    expect(control.payable(after.selected as string)).toBe(true)
    expect(after.routes.find((row) => row.id === after.selected)?.broken).toBeUndefined()
    made.opens[0]?.answer('reject')
    await result
  })

  it('lists the routes that break fewer rules first', async () => {
    const made = setup({ rules: { ethereum: [{ kind: 'never-custodial' }, { kind: 'unread' }] }, only: custodialFirst })
    const { result } = await asked(made)
    const rows = made.bodyOf().routes
    expect(rows[0]?.broken).not.toContain('never custodial')
    expect(rows[1]?.broken).toContain('never custodial')
    made.opens[0]?.answer('reject')
    await result
  })

  it('are named on the sheet, as the person set them', async () => {
    const made = setup({ rules: { ethereum: [{ kind: 'never-custodial' }] } })
    const { result } = await asked(made)
    const control = (made.opens[0] as Opened).payment
    expect(control.frame().body.setAside).toBeUndefined()
    expect(control.waive()).toBe(true)
    expect(control.frame().body.setAside).toBe('never custodial')
    made.opens[0]?.answer('reject')
    await result
  })
})
