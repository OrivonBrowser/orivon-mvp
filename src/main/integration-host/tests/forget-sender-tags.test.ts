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
})
