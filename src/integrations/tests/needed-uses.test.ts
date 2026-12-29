import { describe, expect, it } from 'vitest'
import { neededUses } from '../needed-uses.js'
import type { EntryUse } from '../registry-model.js'

const ETH_READ = 'ETH_NET_0_1_READONLY'
const ETH_WALLET = 'ETH_0_1'
const BTC_READ = 'BTC_NET_0_1_READONLY'
const BTC_WALLET = 'BTC_0_1'
const SERVICE = 'THORNODE_NET_0_1'

const ethereum: readonly EntryUse[] = [{ code: ETH_READ, family: 'ethereum' }, { code: ETH_WALLET, family: 'ethereum' }]
const bitcoin: readonly EntryUse[] = [{ code: BTC_READ, family: 'bitcoin' }, { code: BTC_WALLET, family: 'bitcoin' }]
const answeredBy = (...codes: string[]) => (code: string): boolean => codes.includes(code)

describe('what a row needs answered', () => {
  it('needs every use that is not optional and names the first one nothing answers', () => {
    const uses: readonly EntryUse[] = [{ code: ETH_READ }, { code: BTC_READ, optional: true }, { code: SERVICE }]
    expect(neededUses(uses, answeredBy(ETH_READ, SERVICE))).toEqual({ unmet: undefined, spared: new Set() })
    expect(neededUses(uses, answeredBy(SERVICE))).toEqual({ unmet: { code: ETH_READ }, spared: new Set() })
    expect(neededUses(uses, answeredBy(ETH_READ))).toEqual({ unmet: { code: SERVICE }, spared: new Set() })
  })

  it('is met by one family answered whole, and spares the uses of the other', () => {
    const uses = [...ethereum, ...bitcoin]
    expect(neededUses(uses, answeredBy(ETH_READ, ETH_WALLET))).toEqual({ unmet: undefined, spared: new Set([BTC_READ, BTC_WALLET]) })
    expect(neededUses(uses, answeredBy(BTC_READ, BTC_WALLET))).toEqual({ unmet: undefined, spared: new Set([ETH_READ, ETH_WALLET]) })
    expect(neededUses(uses, answeredBy(ETH_READ, ETH_WALLET, BTC_READ, BTC_WALLET))).toEqual({ unmet: undefined, spared: new Set() })
  })

  it('spares only what nothing answers, and a family answered in part is not whole', () => {
    const uses = [...ethereum, ...bitcoin]
    expect(neededUses(uses, answeredBy(ETH_READ, ETH_WALLET, BTC_READ))).toEqual({ unmet: undefined, spared: new Set([BTC_WALLET]) })
    expect(neededUses(uses, answeredBy(ETH_READ, BTC_WALLET))).toEqual({ unmet: { code: ETH_WALLET, family: 'ethereum' }, spared: new Set() })
  })

  it('needs setup when no family is whole, naming the first use nothing answers and sparing nothing', () => {
    const uses = [...ethereum, ...bitcoin]
    expect(neededUses(uses, answeredBy())).toEqual({ unmet: { code: ETH_READ, family: 'ethereum' }, spared: new Set() })
    expect(neededUses(uses, answeredBy(ETH_WALLET, BTC_READ))).toEqual({ unmet: { code: ETH_READ, family: 'ethereum' }, spared: new Set() })
  })

  it('still needs a use that belongs to no family, whichever family is whole', () => {
    const uses = [...ethereum, ...bitcoin, { code: SERVICE }]
    expect(neededUses(uses, answeredBy(ETH_READ, ETH_WALLET))).toEqual({ unmet: { code: SERVICE }, spared: new Set([BTC_READ, BTC_WALLET]) })
    expect(neededUses(uses, answeredBy(ETH_READ, ETH_WALLET, SERVICE))).toEqual({ unmet: undefined, spared: new Set([BTC_READ, BTC_WALLET]) })
  })

  it('treats one family alone as the plain rule, and a use of no family as needed with others in families', () => {
    expect(neededUses(ethereum, answeredBy(ETH_READ))).toEqual({ unmet: { code: ETH_WALLET, family: 'ethereum' }, spared: new Set() })
    expect(neededUses(ethereum, answeredBy(ETH_READ, ETH_WALLET))).toEqual({ unmet: undefined, spared: new Set() })
    expect(neededUses([], answeredBy())).toEqual({ unmet: undefined, spared: new Set() })
  })

  it('leaves out of a family the use that is optional', () => {
    const uses: readonly EntryUse[] = [{ code: ETH_READ, family: 'ethereum' }, { code: ETH_WALLET, family: 'ethereum', optional: true }, ...bitcoin]
    expect(neededUses(uses, answeredBy(ETH_READ))).toEqual({ unmet: undefined, spared: new Set([BTC_READ, BTC_WALLET]) })
  })

  it('asks about each code once', () => {
    const asked: string[] = []
    neededUses([...ethereum, ...bitcoin], (code) => { asked.push(code); return false })
    expect(asked.toSorted()).toEqual([BTC_READ, BTC_WALLET, ETH_READ, ETH_WALLET].toSorted())
  })
})
