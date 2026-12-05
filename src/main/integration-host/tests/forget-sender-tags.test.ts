// A site's tag is a keyed hash made with a salt that sits beside the tags in the ledger: a Clear retires every stamp, so it also replaces the salt, and a tag written before the clear names nothing after it.
import { describe, expect, it } from 'vitest'
import type { Principal } from '../../../broker/policy/principal.js'
import { createForgetSender } from '../forget-sender.js'
import type { ForgetLedger, LedgerState } from '../forget-sender.js'

const IPFS = 'integration:orivon.ipfs' as Principal
const stamp = (at: number): string => at.toString(36).padStart(43, '0')

/** A ledger that holds the last whole state it was given, and none from before. */
function holding (): { ledger: ForgetLedger, last: () => LedgerState } {
  let state: LedgerState = { handed: {}, owed: {} }
  return { ledger: { load: () => ({ handed: {}, owed: {} }), save: (next) => { state = next } }, last: () => state }
}

describe('the tag of a site in the ledger', () => {
  it('differs before and after a Clear, with the salt it is made with', () => {
    const { ledger, last } = holding()
    const sender = createForgetSender(ledger)
    sender.handed(IPFS, stamp(1), { keeping: true, site: 'page.example' })
    const before = last()
    const tagBefore = before.sites?.[IPFS]?.[stamp(1)]
    expect(tagBefore).toMatch(/^[A-Za-z0-9_-]{22}$/)
    sender.retiredAll()
    // Nothing is held, so no tag and no salt is in the file.
    expect(last().sites).toBeUndefined()
    expect(last().salt).toBeUndefined()
    sender.handed(IPFS, stamp(2), { keeping: true, site: 'page.example' })
    const after = last()
    expect(after.sites?.[IPFS]?.[stamp(2)]).toMatch(/^[A-Za-z0-9_-]{22}$/)
    expect(after.sites?.[IPFS]?.[stamp(2)]).not.toBe(tagBefore)
    expect(after.salt).toMatch(/^[0-9a-f]{32}$/)
    expect(after.salt).not.toBe(before.salt)
  })

  it('is the same for the same site while no Clear comes between', () => {
    const { ledger, last } = holding()
    const sender = createForgetSender(ledger)
    sender.handed(IPFS, stamp(1), { keeping: true, site: 'page.example' })
    sender.handed(IPFS, stamp(2), { keeping: true, site: 'page.example' })
    const tags = last().sites?.[IPFS] ?? {}
    expect(tags[stamp(1)]).toBeDefined()
    expect(tags[stamp(1)]).toBe(tags[stamp(2)])
  })

  it('is kept with its salt for a keep named after the stamps\' salt was replaced, which the clear does not retire, so the site\'s keeps still count together', () => {
    const { ledger, last } = holding()
    const sender = createForgetSender(ledger)
    sender.handed(IPFS, stamp(1), { keeping: true, site: 'page.example' })
    const salt = last().salt
    sender.markClear()
    sender.saltReplaced()
    sender.handed(IPFS, stamp(2), { keeping: true, site: 'page.example' })
    const tag = last().sites?.[IPFS]?.[stamp(2)]
    sender.retiredAll()
    expect(last().kept?.[IPFS]).toEqual([stamp(2)])
    expect(last().salt).toBe(salt)
    expect(last().sites?.[IPFS]?.[stamp(2)]).toBe(tag)
    sender.handed(IPFS, stamp(3), { keeping: true, site: 'page.example' })
    expect(last().sites?.[IPFS]?.[stamp(3)]).toBe(tag)
  })

  it('is replaced only after the mark of the clear is written, so a quit between them still owes every host the clear', () => {
    const events: string[] = []
    let state: LedgerState = { handed: {}, owed: {} }
    const ledger: ForgetLedger = {
      load: () => ({ handed: {}, owed: {} }),
      save: (next) => { state = next; events.push(`save ${state.salt === undefined ? 'no-salt' : 'salt'}${state.clearMarked === undefined ? '' : ' marked'}`) },
      markClear: () => { events.push('mark') }
    }
    const sender = createForgetSender(ledger)
    sender.handed(IPFS, stamp(1), { keeping: true, site: 'page.example' })
    events.length = 0
    sender.retiredAll()
    expect(events[0]).toBe('mark')
    expect(events.slice(1).every((event) => event.startsWith('save'))).toBe(true)
    expect(state.clearMarked).toBeUndefined()
  })
})
