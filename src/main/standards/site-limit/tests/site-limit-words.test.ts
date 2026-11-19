import { describe, expect, it } from 'vitest'
import { MAX_DAILY_BUDGET } from '../../../../broker/grants/code-grant-storage.js'
import type { SpentBudget } from '../../../../broker/use-contracts.js'
import { normaliseSpec } from '../../../shell/question/question-spec.js'
import { KEEP_LIMIT, LIMIT_ROW, RAISE_LIMIT, canRaise, floorOf, proposedLimit, siteLimitQuestion } from '../site-limit-words.js'

const METERED = { title: 'AI model', words: 'Use your AI model', unit: 'tokens' }
const own: SpentBudget = { kind: 'own', site: 'https://bisq.eth', code: 'LLM_0_1', group: 'respond', budget: 200_000, used: 200_050 }
const through: SpentBudget = { ...own, kind: 'through', budget: 50_000, used: 50_000 }
const ask = (spent: SpentBudget, over: { integration?: string, website?: boolean } = {}) =>
  siteLimitQuestion({ spent, metered: METERED, site: 'bisq.eth', website: false, ...over })

describe('the question a site\'s spent daily limit puts to the person', () => {
  it('names the site, the limit it used of the person\'s model, what that stops, and what the person can do', () => {
    const spec = ask(own)
    expect(spec.message).toBe('bisq.eth has used today\'s limit of 200,000 tokens of your AI model.')
    expect(spec.detail).toContain('It can do no more of this today unless you raise the limit.')
    expect(spec.detail).toContain('If you keep the limit, it is refused.')
    expect(spec.origin).toBe('bisq.eth')
    expect(spec.buttons).toEqual(['Keep the limit', 'Raise the limit'])
    expect(spec.link).toBe('Open this site in Settings')
  })

  it('answers Escape, a closed tab and a navigation with keeping the limit, and guards the raise against a stray click', () => {
    const spec = ask(own)
    expect(spec.cancelId).toBe(KEEP_LIMIT)
    expect(spec.guarded).toEqual([RAISE_LIMIT])
    expect(spec.kind, 'a question that changes what a site may hold is drawn with the toolbar in view').toBe('confirm')
  })

  it('carries one number box that starts at twice the limit and cannot go under what the site used, with the module\'s words for the group', () => {
    const [row] = ask(own).choices ?? []
    expect(row).toMatchObject({ id: LIMIT_ROW, message: 'Use your AI model', fixed: true })
    expect(row?.amount).toEqual({ value: 400_100, min: 200_051, max: MAX_DAILY_BUDGET, before: 'New limit', after: 'tokens a day' })
  })

  it('survives the cleaning every question goes through, the number box included', () => {
    const cleaned = normaliseSpec(ask(own))
    expect(cleaned.choices?.[0]?.amount?.value).toBe(400_100)
    expect(cleaned.link).toBe('Open this site in Settings')
    expect(cleaned.cancelId).toBe(KEEP_LIMIT)
  })

  it('says which integration a figure is held through, cut to fit, for a figure of that kind alone', () => {
    expect(ask(through, { integration: 'Summary desk' }).message).toBe('bisq.eth has used today\'s limit of 50,000 tokens of your AI model through Summary desk.')
    expect(ask(own, { integration: 'Summary desk' }).message).not.toContain('through')
    expect(ask(through, { integration: 'x'.repeat(100) }).message).toContain('….')
    expect(ask(through).message).toBe('bisq.eth has used today\'s limit of 50,000 tokens of your AI model.')
  })

  it('is drawn in the warning style for an ordinary website that holds a group a website is warned about, and needs a second press to raise', () => {
    const plain = ask(own)
    const website = ask(own, { website: true })
    expect(plain.warning).toBeUndefined()
    expect(plain.doublePress).toBeUndefined()
    expect(website.warning).toBe(true)
    expect(website.message).toMatch(/^This is an ordinary website, not a Web3site\. bisq\.eth has used/)
    expect(website.doublePress).toEqual([RAISE_LIMIT])
    expect(website.doublePressNote).toContain('Press Raise the limit twice')
    expect(website.detail).toContain('A Web3site\'s code is fixed by its address')
  })

  it('does not warn about a website that holds a group no website is warned about', () => {
    const spec = siteLimitQuestion({ spent: { ...own, code: 'TOKENS_0_1@tokens.eth', group: 'spend' }, metered: METERED, site: 'bisq.eth', website: true })
    expect(spec.warning).toBeUndefined()
    expect(spec.doublePress).toBeUndefined()
  })

  it('floors the new limit at what the site used even when it passed the limit by calls under way, and starts from twice that', () => {
    const over = { ...own, budget: 100, used: 130 }
    expect(floorOf(over)).toBe(130)
    expect(proposedLimit(over)).toBe(260)
    expect(floorOf({ ...own, budget: 500, used: 500 })).toBe(500)
  })

  it('cannot be raised once the limit is the largest there is, and never proposes more than it', () => {
    expect(canRaise(own)).toBe(true)
    expect(canRaise({ ...own, budget: MAX_DAILY_BUDGET, used: MAX_DAILY_BUDGET })).toBe(false)
    expect(proposedLimit({ ...own, budget: MAX_DAILY_BUDGET - 1, used: MAX_DAILY_BUDGET - 1 })).toBe(MAX_DAILY_BUDGET)
  })
})
