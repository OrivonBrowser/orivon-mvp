import { describe, expect, it } from 'vitest'
import { fileWords, firstFacilitators, offersPreferLightning, parseFeeLimit, ruleOf, ruleWords, toggledFacilitators, unreadWords } from '../payment-rules.js'
import type { PaymentRules } from '../payment-rules.js'
import type { IntegrationRow } from '../types.js'

const none: PaymentRules = { ethereum: [], 'bitcoin-onchain': [], lightning: [] }

function row (id: string, extra: Partial<IntegrationRow> = {}): IntegrationRow {
  return { id, key: 'payment', type: 'payment', name: id, builtIn: true, state: 'on', order: 0, isDefault: false, health: { status: 'working' }, privateWindows: false, ...extra }
}

describe('the rules of a payment type', () => {
  it('finds the rule of a kind in the list of one type, and none in another', () => {
    const rules: PaymentRules = { ...none, ethereum: [{ kind: 'never-custodial' }, { kind: 'max-fee', limit: '4.50', unit: 'USD' }] }
    expect(ruleOf(rules, 'ethereum', 'max-fee')).toEqual({ kind: 'max-fee', limit: '4.50', unit: 'USD' })
    expect(ruleOf(rules, 'ethereum', 'prefer-lightning')).toBeUndefined()
    expect(ruleOf(rules, 'lightning', 'never-custodial')).toBeUndefined()
  })

  it('offers Prefer Lightning to the funds that are not already on Lightning', () => {
    expect([offersPreferLightning('ethereum'), offersPreferLightning('bitcoin-onchain'), offersPreferLightning('lightning')]).toEqual([true, true, false])
  })

  it('says what a screen reader hears for a rule', () => {
    expect(ruleWords('Never use custodial routes', 'bitcoin-onchain', true)).toBe('Never use custodial routes is on for Bitcoin on-chain')
  })
})

describe('a fee limit as it is typed', () => {
  it.each(['5', '5.5', '2.50', ' 12 ', '0.01', '999999999.99'])('reads %j', (text) => {
    expect(parseFeeLimit(text)).toBe(text.trim())
  })

  it.each(['', ' ', '0', '0.00', '-1', '1.234', '1e3', '$5', '5 USD', '1,5', '.5', '5.', '1000000000', 'five'])('does not read %j', (text) => {
    expect(parseFeeLimit(text)).toBeNull()
  })
})

describe('the facilitators a rule names', () => {
  it('starts from the facilitators that are on, or from all of them when none is', () => {
    expect(firstFacilitators([row('a'), row('b', { state: 'off' }), row('c', { turnedOff: 'revoked' })])).toEqual(['a'])
    expect(firstFacilitators([row('a', { state: 'off' }), row('b', { state: 'off' })])).toEqual(['a', 'b'])
  })

  it('adds a facilitator that is pressed and removes one that is pressed again, and never ends with none', () => {
    expect(toggledFacilitators(['a'], 'b')).toEqual(['a', 'b'])
    expect(toggledFacilitators(['a', 'b'], 'a')).toEqual(['b'])
    expect(toggledFacilitators(['a'], 'a')).toBeNull()
  })
})

describe('the rules this version cannot read', () => {
  const unread = { whole: false, canSetAside: false, copied: false, aside: [] as string[], kept: { ethereum: 0, 'bitcoin-onchain': 0, lightning: 0 } }

  it('says nothing when every rule was read', () => {
    expect(unreadWords(undefined, 'ethereum')).toBeUndefined()
    expect(unreadWords(unread, 'ethereum')).toBeUndefined()
  })

  it('counts them for the type they stand in, and says every route of it is treated as breaking a rule and is paid only by setting that aside once', () => {
    const words = unreadWords({ ...unread, kept: { ...unread.kept, ethereum: 2 } }, 'ethereum') ?? ''
    expect(words).toContain('2 rules')
    expect(words).toContain('Ethereum payments')
    expect(words).toContain('pay without the rule once')
    expect(words).toMatch(/Turning a rule on or off here replaces an unread one of its kind.*Orivon asks you first/)
    expect(unreadWords({ ...unread, kept: { ...unread.kept, ethereum: 1 } }, 'ethereum')).toContain('1 rule ')
    expect(unreadWords({ ...unread, kept: { ...unread.kept, ethereum: 2 } }, 'lightning')).toBeUndefined()
  })

  it('says the file as a whole is in doubt, for every type, when it is', () => {
    for (const type of ['ethereum', 'bitcoin-onchain', 'lightning'] as const) expect(unreadWords({ ...unread, whole: true }, type)).toContain('whole')
  })
})

describe('the words about the file of rules itself', () => {
  const unread = { whole: true, canSetAside: false, copied: false, aside: [] as string[], kept: { ethereum: 0, 'bitcoin-onchain': 0, lightning: 0 } }

  it('say nothing when no file is in doubt and no copy is kept', () => {
    expect(fileWords(undefined)).toBeUndefined()
    expect(fileWords({ ...unread, whole: false })).toBeUndefined()
  })

  it('offer to set a file this version does not read aside, and say it stays where it is until then and that the rules in it stop applying after', () => {
    const words = fileWords({ ...unread, canSetAside: true, copied: true, aside: ['rules.json.unreadable-1'] }) ?? ''
    expect(words).toContain('not one this version reads')
    expect(words).toContain('stays where it is')
    expect(words).toContain('stop applying here')
  })

  it('offer to set a file aside that holds a member this version does not read and has no copy beside it, without saying a copy is there', () => {
    const words = fileWords({ ...unread, canSetAside: true }) ?? ''
    expect(words).toContain('holds something this version does not read')
    expect(words).toContain('stays where it is')
    expect(words).toContain('stop applying here')
    expect(words).not.toContain('with a copy beside it')
  })

  it('do not say a copy of the file is beside it when the copies kept are of other files', () => {
    const words = fileWords({ ...unread, canSetAside: true, aside: ['rules.json.unreadable-1'] }) ?? ''
    expect(words).toContain('holds something this version does not read')
    expect(words).not.toContain('with a copy beside it')
    expect(words).not.toContain('onto its copy')
  })

  it('name the latest copy that is kept and say no version reads it where it is, without promising any version does', () => {
    const words = fileWords({ ...unread, whole: false, aside: ['rules.json.unreadable-1', 'rules.json.unreadable-2'] }) ?? ''
    expect(words).toContain('2 copies')
    expect(words).toContain('rules.json.unreadable-2')
    expect(words).toContain('No version reads them where they are')
    expect(words).not.toMatch(/newer version/)
  })

  it('say a single copy in the singular', () => {
    expect(fileWords({ ...unread, whole: false, aside: ['rules.json.unreadable-1'] })).toContain('a copy')
  })
})
